import {
  decodeEventLog, decodeFunctionData, decodeFunctionResult, hashTypedData,
  keccak256, recoverTransactionAddress, recoverTypedDataAddress, serializeTransaction,
} from 'viem';
import { abi, attempt, batchAbi, checkpoint, demand, domain, EvidenceError, methods,
  present, readKey, roles, same, INITIAL_REQUEST, GATE_LOCKED } from './schema.mjs';
import { Replay } from './replay.mjs';

const canonical = value => {
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return value.toLowerCase();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
};
const equal = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
const quantity = (value, check) => attempt(check, () => BigInt(present(value, check)));
const array = (value, check) => {
  present(value, check);
  demand(Array.isArray(value), check, 'expected an array');
  return value;
};

export function decodeCalls(tx) {
  const batch = attempt('calldata.aggregate3', () => decodeFunctionData({ abi: batchAbi, data: present(tx.input, 'transaction.input') }));
  demand(same(tx.to, checkpoint.batcher) && batch.functionName === 'aggregate3', 'transaction.target', 'expected the pinned Multicall3 aggregate3 transaction');
  demand(batch.args[0].length <= 100, 'calldata.count', 'batch exceeds this verifier\'s supported evidence scope');
  return batch.args[0].map((call, index) => {
    demand(same(call.target, checkpoint.contract) && call.allowFailure === false, `calldata.${index}.target`, 'only successful, mandatory calls to the pinned contract are supported');
    const decoded = attempt(`calldata.${index}`, () => decodeFunctionData({ abi, data: call.callData }));
    const spec = methods[decoded.functionName];
    demand(spec, `calldata.${index}.method`, 'unsupported contract method');
    return { name: decoded.functionName, message: decoded.args[0], signatures: decoded.args.slice(1), index };
  });
}

export async function authenticate(op, expectedRoles = checkpoint.roles) {
  const spec = methods[op.name];
  const typed = { domain, types: spec.types, primaryType: spec.primaryType, message: op.message };
  const digest = hashTypedData(typed);
  demand(op.signatures.length === spec.signers.length, `signature.${op.index}.count`, 'wrong signature count');
  const signatures = [];
  for (let i = 0; i < spec.signers.length; i++) {
    const role = spec.signers[i], signature = op.signatures[i];
    const check = `signature.${op.index}.${role}`;
    demand(/^0x[0-9a-f]{130}$/i.test(signature), check, 'expected a 65-byte signature');
    const s = BigInt(`0x${signature.slice(66, 130)}`), v = Number.parseInt(signature.slice(130), 16);
    demand(s > 0n && s <= 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n
      && (v === 27 || v === 28), check, 'noncanonical ECDSA signature');
    let recovered;
    try { recovered = await recoverTypedDataAddress({ ...typed, signature }); }
    catch { throw new EvidenceError('mismatch', check, 'ECDSA recovery failed'); }
    demand(same(recovered, expectedRoles[role]), check, `recovered signer differs from the historical ${role} role`);
    signatures.push({ role, recovered, signature });
  }
  return { ...op, digest, action: spec.action, signatures };
}

async function verifyTransactionHash(tx, expectedHash) {
  const check = `transaction.${expectedHash}`;
  const type = { '0x0': 'legacy', '0x1': 'eip2930', '0x2': 'eip1559' }[tx.type];
  demand(type, `${check}.type`, 'only legacy/EIP-2930/EIP-1559 transactions are supported');
  const n = key => quantity(tx[key], `${check}.${key}`);
  const nonce = Number(n('nonce')), chainId = Number(n('chainId'));
  demand(Number.isSafeInteger(nonce) && chainId === checkpoint.chainId, `${check}.chainId`, 'wrong chain or unsafe nonce');
  const serializable = { type, chainId, nonce, to: tx.to, data: tx.input, gas: n('gas'), value: n('value') };
  if (type !== 'legacy') serializable.accessList = present(tx.accessList, `${check}.accessList`);
  if (type === 'eip1559') {
    serializable.maxFeePerGas = n('maxFeePerGas');
    serializable.maxPriorityFeePerGas = n('maxPriorityFeePerGas');
  } else serializable.gasPrice = n('gasPrice');
  const serializedTransaction = attempt(`${check}.encoding`, () => serializeTransaction(serializable,
    { r: present(tx.r, `${check}.r`), s: present(tx.s, `${check}.s`), v: n('v') }));
  demand(same(keccak256(serializedTransaction), expectedHash), `${check}.hash`, 'signed transaction bytes do not hash to the pinned transaction ID');
  let sender;
  try { sender = await recoverTransactionAddress({ serializedTransaction }); }
  catch { throw new EvidenceError('mismatch', `${check}.sender`, 'transaction signature recovery failed'); }
  demand(same(sender, tx.from), `${check}.sender`, 'RPC sender differs from recovered sender');
  demand(n('value') === 0n, `${check}.value`, 'unexpected ETH transfer');
}

export function readPlan(operations) {
  const plan = new Map();
  const add = (functionName, args = []) => plan.set(readKey(functionName, args), { functionName, args });
  for (const role of roles) add(role);
  for (const name of ['BASE_FEE_CENTS', 'MONTHLY_BONUS_CENTS', 'RESPONSE_WINDOW', 'INITIAL_REQUEST', 'GATE_LOCKED', 'sequence']) add(name);
  for (const jobId of checkpoint.jobIds) {
    for (const name of ['getJob', 'monthlyBonusCents', 'totalPayableCents']) add(name, [jobId]);
    add('getRequest', [jobId, INITIAL_REQUEST]);
  }
  for (const op of operations) {
    if (op.name === 'requestReassignment') add('getRequest', [op.message.jobId, op.message.requestId]);
    if (op.name === 'registerArrival') {
      const spec = methods[op.name];
      const digest = hashTypedData({ domain, types: spec.types, primaryType: spec.primaryType, message: op.message });
      add('getEvidence', [digest]);
    }
  }
  return [...plan.values()];
}

export async function verifyBundle(bundle) {
  try { return await verify(bundle); }
  catch (error) {
    if (error instanceof EvidenceError) throw error;
    throw new EvidenceError('mismatch', 'bundle.structure', 'malformed evidence structure or unsupported encoded value');
  }
}

async function verify(bundle) {
  present(bundle, 'bundle');
  demand(bundle.version === 1, 'bundle.version', 'unsupported evidence package version');
  demand(quantity(bundle.chainId, 'chainId') === BigInt(checkpoint.chainId), 'chainId', 'expected Base Sepolia 84532');
  demand(same(bundle.contract, checkpoint.contract), 'contract', 'wrong verifying contract');
  const blocks = array(bundle.blocks, 'blocks');
  demand(blocks.length === checkpoint.blocks.length, 'blocks', 'wrong block set size', blocks.length < checkpoint.blocks.length ? 'missing' : 'mismatch');
  for (const pin of checkpoint.blocks) {
    const block = present(blocks.find(b => quantity(b.number, 'block.number') === BigInt(pin.number)), `block.${pin.number}`);
    demand(same(block.hash, pin.hash), `block.${pin.number}.hash`, 'block hash differs from the trusted checkpoint');
    demand(quantity(block.timestamp, 'block.timestamp') === BigInt(pin.timestamp), `block.${pin.number}.timestamp`, 'block timestamp differs from checkpoint');
  }
  const finalBlock = checkpoint.blocks.at(-1);
  demand(same(bundle.readBlockHash, finalBlock.hash), 'reads.blockHash', 'historical reads must use the fixed settlement block hash');
  const code = present(bundle.runtimeCode, 'runtimeCode');
  demand(attempt('runtimeCode', () => keccak256(code)) === checkpoint.runtimeCodeHash, 'runtimeCode.hash', 'deployed bytecode differs from the pinned runtime hash');

  const reads = new Map();
  for (const entry of array(bundle.reads, 'reads')) {
    const key = readKey(present(entry.functionName, 'read.functionName'), array(entry.args, 'read.args'));
    demand(!reads.has(key), `reads.${key}`, 'duplicate historical read');
    const value = attempt(`reads.${key}.encoding`, () => decodeFunctionResult({ abi, functionName: entry.functionName, data: present(entry.data, `reads.${key}.data`) }));
    reads.set(key, value);
  }
  const get = (name, args = []) => present(reads.get(readKey(name, args)), `reads.${readKey(name, args)}`);
  const historicalRoles = Object.fromEntries(roles.map(role => {
    const value = get(role);
    demand(same(value, checkpoint.roles[role]), `roles.${role}`, 'historical role address differs from checkpoint');
    return [role, value];
  }));

  const transactions = array(bundle.transactions, 'transactions');
  demand(transactions.length === checkpoint.transactions.length, 'transactions', 'wrong transaction set size', transactions.length < checkpoint.transactions.length ? 'missing' : 'mismatch');
  const replay = new Replay(), authenticated = [], allContractLogs = [];
  for (let i = 0; i < checkpoint.transactions.length; i++) {
    const pin = checkpoint.transactions[i], pair = present(transactions[i], `transactions.${i}`);
    const tx = present(pair.transaction, `transactions.${i}.transaction`);
    const receipt = present(pair.receipt, `transactions.${i}.receipt`);
    const block = checkpoint.blocks.find(b => b.number === pin.blockNumber);
    demand(same(tx.hash, pin.hash) && same(receipt.transactionHash, pin.hash), `transaction.${i}.id`, 'wrong transaction ID or receipt');
    for (const [label, item] of [['transaction', tx], ['receipt', receipt]]) {
      demand(same(item.blockHash, block.hash) && quantity(item.blockNumber, `${label}.blockNumber`) === BigInt(pin.blockNumber), `${label}.${i}.block`, 'wrong block hash or number');
    }
    demand(same(receipt.to, tx.to) && same(receipt.from, tx.from), `receipt.${i}.parties`, 'receipt parties differ from signed transaction');
    demand(quantity(receipt.status, `receipt.${i}.status`) === 1n, `receipt.${i}.status`, 'transaction reverted');
    const txIndex = quantity(tx.transactionIndex, `transaction.${i}.index`);
    demand(quantity(receipt.transactionIndex, `receipt.${i}.index`) === txIndex, `receipt.${i}.index`, 'transaction index mismatch');
    const rawBlock = blocks.find(b => same(b.hash, block.hash));
    demand(same(array(rawBlock.transactions, 'block.transactions')[Number(txIndex)], pin.hash), `block.${block.number}.transactions`, 'transaction not listed at its block index');
    const logs = array(receipt.logs, `receipt.${i}.logs`).filter(l => same(l.address, checkpoint.contract));
    let priorLog = -1n;
    const decodedLogs = logs.map(log => {
      const logIndex = quantity(log.logIndex, 'log.logIndex');
      demand(logIndex > priorLog && log.removed === false && same(log.transactionHash, pin.hash)
        && same(log.blockHash, block.hash) && quantity(log.blockNumber, 'log.blockNumber') === BigInt(block.number)
        && quantity(log.transactionIndex, 'log.transactionIndex') === txIndex, `receipt.${i}.log.${logIndex}`, 'inconsistent log metadata or order');
      priorLog = logIndex;
      const decoded = attempt(`receipt.${i}.log.${logIndex}.encoding`, () => decodeEventLog({ abi, data: log.data, topics: log.topics, strict: true }));
      return { ...decoded, logIndex };
    });
    allContractLogs.push(...logs);
    const operations = decodeCalls(tx);
    const verifiedOps = [];
    for (const op of operations) verifiedOps.push(await authenticate({ ...op, index: `${i}.${op.index}` }, historicalRoles));
    // This additionally binds all decoded calldata and signatures to the known public transaction.
    await verifyTransactionHash(tx, pin.hash);
    let cursor = 0;
    const nextLog = name => {
      const log = present(decodedLogs[cursor++], `receipt.${i}.${name}`);
      demand(log.eventName === name, `receipt.${i}.event.${cursor - 1}`, `expected ${name}, got ${log.eventName}`);
      return log;
    };
    for (const op of verifiedOps) {
      // Determine registered/no-event retry semantics without accepting missing normal events.
      const r = replay.request(op.message.jobId, op.message.requestId);
      const retry = op.name === 'requestReassignment' && r || op.name === 'respond' && r && r.responseHash !== `0x${'0'.repeat(64)}`;
      let registration;
      if (!retry) {
        registration = nextLog('Registered');
        const args = registration.args;
        demand(same(args.jobId, op.message.jobId) && same(args.digest, op.digest) && same(args.action, op.action)
          && same(args.signer, op.signatures[0].recovered) && same(args.relayer, checkpoint.batcher),
        `registration.${i}.${op.index}`, 'calldata/signature does not match Registered event');
      }
      const sequence = registration?.args.sequenceNumber ?? replay.sequence;
      const result = replay.apply({ ...op, sequence, timestamp: BigInt(block.timestamp) });
      if (op.name === 'cancel') {
        const closure = nextLog('CancellationCoSigned').args;
        demand(same(closure.jobId, op.message.jobId) && same(closure.digest, op.digest)
          && same(closure.shippingSigner, op.signatures[0].recovered) && same(closure.terminalSigner, op.signatures[1].recovered),
        `cancellation.${op.message.jobId}`, 'co-signatures differ from cancellation event');
        const settlement = nextLog('Settled').args;
        demand(same(settlement.jobId, op.message.jobId) && settlement.monthlyBonusCents === result.monthlyBonusCents
          && settlement.totalPayableCents === result.totalPayableCents, `settlement.${op.message.jobId}`, 'settlement event differs from independently calculated cents');
      }
      authenticated.push({ ...op, sequence, transactionHash: pin.hash, blockHash: block.hash,
        blockTimestamp: BigInt(block.timestamp), logIndex: registration?.logIndex, retry: result.retry });
    }
    demand(cursor === decodedLogs.length, `receipt.${i}.events`, 'unmatched or additional contract events');
  }
  const logIdentity = log => ({ address: log.address, topics: log.topics, data: log.data,
    blockHash: log.blockHash, transactionHash: log.transactionHash, removed: log.removed,
    ...Object.fromEntries(['blockNumber', 'transactionIndex', 'logIndex'].map(k => [k, quantity(log[k], `rangeLog.${k}`)])) });
  demand(equal(array(bundle.rangeLogs, 'rangeLogs').map(logIdentity), allContractLogs.map(logIdentity)), 'history.rangeLogs', 'contract logs in the full block range differ from the supplied receipts');
  demand(equal([...replay.jobs.keys()].sort(), [...checkpoint.jobIds].sort()), 'history.jobs', 'job set differs from checkpoint');
  const plan = readPlan(authenticated);
  for (const { functionName: name, args } of plan) {
    let expected;
    if (roles.includes(name)) expected = checkpoint.roles[name];
    else if (name === 'BASE_FEE_CENTS') expected = 12n;
    else if (name === 'MONTHLY_BONUS_CENTS') expected = 3n;
    else if (name === 'RESPONSE_WINDOW') expected = 900n;
    else if (name === 'INITIAL_REQUEST') expected = INITIAL_REQUEST;
    else if (name === 'GATE_LOCKED') expected = GATE_LOCKED;
    else if (name === 'sequence') expected = replay.sequence;
    else if (name === 'getJob') expected = replay.jobs.get(args[0]);
    else if (name === 'getRequest') expected = replay.request(...args);
    else if (name === 'getEvidence') expected = replay.evidence.get(args[0]);
    else expected = replay.payment(replay.jobs.get(args[0]))[name];
    demand(equal(get(name, args), expected), `reads.${readKey(name, args)}`, 'historical contract read differs from the independent rule model');
  }
  demand(reads.size === plan.length, 'reads.coverage', 'unexpected historical reads');
  return { verified: true, chainId: checkpoint.chainId, contract: checkpoint.contract,
    settlementBlock: finalBlock.number, settlementBlockHash: finalBlock.hash,
    transactionsVerified: transactions.length, registeredEventsVerified: replay.sequence,
    signaturesVerified: authenticated.reduce((n, op) => n + op.signatures.length, 0),
    jobs: checkpoint.jobIds.map(id => ({ ...replay.report(id),
      contractRead: { monthlyBonusCents: get('monthlyBonusCents', [id]), totalPayableCents: get('totalPayableCents', [id]) },
      amountsMatchContract: true })), signedEvents: authenticated,
    limitation: 'Verifies signed assertions, registration order and payable accounting; physical arrival is not verified. Offline mode checks package consistency, not current chain canonicality or consensus proofs.' };
}
