import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import solc from 'solc';
import { decodeFunctionData, decodeFunctionResult, encodeFunctionData, encodeFunctionResult, hashTypedData, zeroHash } from 'viem';
import { abi, batchAbi, checkpoint, domain, EvidenceError, hashText, json, methods, readKey } from '../scripts/evidence/schema.mjs';
import { sha256 } from '../scripts/evidence/digest.mjs';
import { decodeCalls, verifyBundle } from '../scripts/evidence/verify.mjs';
import { Replay } from '../scripts/evidence/replay.mjs';
import { runCli } from '../scripts/verify-evidence.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixturePath = join(root, 'test/fixtures/base-sepolia.evidence.json');
const fixture = JSON.parse(await readFile(fixturePath, 'utf8'));
const tempRoot = resolve(root, 'tmp');
await mkdir(tempRoot, { recursive: true });
const temp = await mkdtemp(join(tempRoot, 'evidence-test-'));
after(async () => {
  assert.ok(resolve(temp).startsWith(tempRoot + sep));
  await rm(temp, { recursive: true, force: true });
});
const clone = () => structuredClone(fixture);
const failure = (kind, check) => error => {
  assert.ok(error instanceof EvidenceError, String(error));
  assert.equal(error.kind, kind);
  assert.match(error.check, check);
  return true;
};
const badBundle = async (mutate, kind, check) => {
  const bundle = clone();
  mutate(bundle);
  await assert.rejects(verifyBundle(bundle), failure(kind, check));
};
function mutateCall(bundle, txIndex, callIndex, mutate) {
  const tx = bundle.transactions[txIndex].transaction;
  const batch = decodeFunctionData({ abi: batchAbi, data: tx.input });
  const call = batch.args[0][callIndex];
  const decoded = decodeFunctionData({ abi, data: call.callData });
  mutate(decoded.args, call);
  call.callData = encodeFunctionData({ abi, functionName: decoded.functionName, args: decoded.args });
  tx.input = encodeFunctionData({ abi: batchAbi, functionName: 'aggregate3', args: batch.args });
}
function alterRead(bundle, name, jobId, mutate) {
  const entry = bundle.reads.find(r => r.functionName === name && (!jobId || r.args[0] === jobId));
  const value = decodeFunctionResult({ abi, functionName: name, data: entry.data });
  entry.data = encodeFunctionResult({ abi, functionName: name, result: mutate(value) });
}

test('real archived calldata: 36 EIP-712 signatures, both cancellation signatures, 33 registrations, three independent payments', async () => {
  const report = await verifyBundle(fixture);
  assert.equal(report.signaturesVerified, 36);
  assert.equal(report.registeredEventsVerified, 33n);
  assert.deepEqual(report.jobs.map(j => [j.monthlyBonusCents, j.totalPayableCents]), [[3n, 15n], [0n, 12n], [3n, 15n]]);
  assert.ok(report.jobs.every(j => j.amountsMatchContract && j.monthlyBonusCents === j.contractRead.monthlyBonusCents
    && j.totalPayableCents === j.contractRead.totalPayableCents));
  assert.deepEqual(report.jobs.map(j => [j.arrivals[0].registeredSequence, j.lockSequence]), [[7n, 8n], [31n, 17n], [26n, 27n]]);
  const late = report.jobs[1];
  assert.equal(late.lockedEvidence, zeroHash);
  assert.equal(late.evidenceAtLock, false);
  assert.ok(late.arrivals[0].arrivedAt < late.arrivals[0].registeredAt);
  assert.equal(late.arrivals[0].registeredBeforeLock, false);
  assert.ok(report.jobs.every(j => j.requests.every(r => r.within15Minutes)));
  assert.equal(report.signedEvents.filter(e => e.name === 'cancel').length, 3);
  assert.ok(report.signedEvents.filter(e => e.name === 'cancel').every(e => e.signatures.length === 2));
  assert.match(report.limitation, /physical arrival is not verified/);
});

test('ABI snapshot matches a fresh compilation of the Solidity source', async () => {
  const content = await readFile(join(root, 'contracts/QuayProof.sol'), 'utf8');
  const result = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'QuayProof.sol': { content } },
    settings: { outputSelection: { '*': { '*': ['abi'] } } } })));
  assert.equal(result.errors?.filter(e => e.severity === 'error').length ?? 0, 0);
  // Foundry groups functions/events/errors differently from solc-js. ABI order
  // has no meaning, while every entry and tuple field still has to match.
  const sorted = entries => [...entries].sort((a, b) => `${a.type}:${a.name ?? ''}`.localeCompare(`${b.type}:${b.name ?? ''}`));
  assert.deepEqual(sorted(abi), sorted(result.contracts['QuayProof.sol'].QuayProof.abi));
});

test('scene labels and expected bonuses cannot influence the independent rule model', async () => {
  const bundle = clone();
  bundle.scenario = 'everyone really arrived';
  bundle.expectedBonus = [0, 999, 0];
  const report = await verifyBundle(bundle);
  assert.deepEqual(report.jobs.map(j => j.monthlyBonusCents), [3n, 0n, 3n]);
});

test('a one-byte gate-signature change fails signer recovery', async () => {
  await badBundle(b => mutateCall(b, 0, 6, args => { args[1] = '0x00' + args[1].slice(4); }), 'mismatch', /^signature/);
});
test('a changed signed authorization version fails', async () => {
  await badBundle(b => mutateCall(b, 0, 7, args => { args[0].version++; }), 'mismatch', /^signature/);
});
test('a changed lock evidenceId fails even though its replacement would allow operational locking', async () => {
  await badBundle(b => mutateCall(b, 0, 7, args => { args[0].evidenceId = zeroHash; }), 'mismatch', /^signature/);
});
test('cancellation must independently recover the terminal co-signature', async () => {
  await badBundle(b => mutateCall(b, 1, 0, args => { args[2] = args[1]; }), 'mismatch', /terminal/);
});
test('noncanonical v and high-s signatures are rejected', async () => {
  await badBundle(b => mutateCall(b, 0, 6, args => { args[1] = args[1].slice(0, -2) + '00'; }), 'mismatch', /^signature/);
  await badBundle(b => mutateCall(b, 0, 6, args => { args[1] = args[1].slice(0, 66) + 'ff'.repeat(32) + args[1].slice(130); }), 'mismatch', /^signature/);
});
test('wrong chain and verifying contract cannot be silently accepted', async () => {
  await badBundle(b => { b.chainId = '0x1'; }, 'mismatch', /^chainId$/);
  await badBundle(b => { b.contract = checkpoint.roles.gate; }, 'mismatch', /^contract$/);
});
test('malformed archive structures are data errors, not uncaught exceptions or usage errors', async () => {
  await badBundle(b => { b.blocks[0] = null; }, 'mismatch', /^bundle.structure$/);
  await badBundle(b => { b.rangeLogs[0] = null; }, 'mismatch', /^bundle.structure$/);
  await badBundle(b => { b.reads[0] = null; }, 'mismatch', /^bundle.structure$/);
});
test('wrong checkpoint block hash and read block hash fail', async () => {
  await badBundle(b => { b.blocks[1].hash = zeroHash; }, 'mismatch', /block.*hash/);
  await badBundle(b => { b.readBlockHash = b.blocks[0].hash; }, 'mismatch', /^reads.blockHash$/);
});
test('timestamp and deployed bytecode are pinned independently of archive claims', async () => {
  await badBundle(b => { b.blocks[0].timestamp = '0x1'; }, 'mismatch', /timestamp/);
  await badBundle(b => { b.runtimeCode = '0x00'; }, 'mismatch', /^runtimeCode.hash$/);
});
test('transaction serialization detects tampered envelope fields', async () => {
  await badBundle(b => { b.transactions[0].transaction.nonce = '0x1234'; }, 'mismatch', /transaction.*hash/);
});
test('transaction sender is recovered from the signed envelope', async () => {
  await badBundle(b => {
    b.transactions[0].transaction.from = checkpoint.roles.gate;
    b.transactions[0].receipt.from = checkpoint.roles.gate;
  }, 'mismatch', /sender/);
});
test('forged historical role, archive payable and job snapshot each fail specifically', async () => {
  await badBundle(b => alterRead(b, 'gate', null, () => checkpoint.roles.terminal), 'mismatch', /^roles.gate$/);
  await badBundle(b => alterRead(b, 'monthlyBonusCents', checkpoint.jobIds[1], () => 3n), 'mismatch', /^reads.monthlyBonusCents/);
  await badBundle(b => alterRead(b, 'getJob', checkpoint.jobIds[1], j => ({ ...j, evidenceAtLock: true })), 'mismatch', /^reads.getJob/);
});
test('missing transaction/receipt/read material uses the missing-evidence category', async () => {
  await badBundle(b => { b.transactions.pop(); }, 'missing', /^transactions$/);
  await badBundle(b => { b.transactions[0].receipt = null; }, 'missing', /receipt/);
  await badBundle(b => { b.reads = b.reads.filter(r => !(r.functionName === 'getEvidence')); }, 'missing', /^reads.getEvidence/);
});
test('failed receipts, removed logs, swapped order and altered log digest fail', async () => {
  await badBundle(b => { b.transactions[0].receipt.status = '0x0'; }, 'mismatch', /status/);
  await badBundle(b => { b.transactions[0].receipt.logs.find(l => l.address.toLowerCase() === checkpoint.contract).removed = true; }, 'mismatch', /log/);
  await badBundle(b => { b.transactions.reverse(); }, 'mismatch', /id/);
  await badBundle(b => { b.transactions[0].receipt.logs.find(l => l.address.toLowerCase() === checkpoint.contract).topics[3] = zeroHash; }, 'mismatch', /^registration/);
});
test('separately queried range logs detect missing or extra history', async () => {
  await badBundle(b => { b.rangeLogs.pop(); }, 'mismatch', /^history.rangeLogs$/);
});
test('optional provider-specific log metadata does not change evidence identity', async () => {
  const bundle = clone();
  bundle.rangeLogs.forEach(log => { log.blockTimestamp = '0x1'; });
  assert.equal((await verifyBundle(bundle)).verified, true);
});

const baseOperations = fixture.transactions.flatMap(pair => decodeCalls(pair.transaction).map(op => ({ ...op,
  timestamp: BigInt(checkpoint.blocks.find(b => BigInt(b.number) === BigInt(pair.transaction.blockNumber)).timestamp) })));
function replayModel(transform = () => {}) {
  const ops = structuredClone(baseOperations);
  transform(ops);
  const replay = new Replay();
  ops.forEach((op, i) => {
    const spec = methods[op.name];
    const digest = hashTypedData({ domain, types: spec.types, primaryType: spec.primaryType, message: op.message });
    replay.apply({ ...op, digest, sequence: BigInt(i + 1) });
  });
  return replay;
}
test('rule model: exactly 900 seconds qualifies; 901 seconds on any request removes the whole-job bonus', () => {
  for (const requestNumber of [0, 1]) {
    const replayAt = elapsed => replayModel(ops => {
      const deliveries = ops.filter(o => o.name === 'recordDelivery' && o.message.jobId === checkpoint.jobIds[0]);
      const delivery = deliveries[requestNumber];
      ops.find(o => o.name === 'recordReceipt' && o.message.jobId === checkpoint.jobIds[0]
        && o.message.requestId === delivery.message.requestId).message.receivedAt = delivery.message.receivedAt + elapsed;
    });
    assert.equal(replayAt(900n).report(checkpoint.jobIds[0]).monthlyBonusCents, 3n);
    assert.equal(replayAt(901n).report(checkpoint.jobIds[0]).monthlyBonusCents, 0n);
  }
});
test('rule model: delaying transaction registration does not change the signed platform SLA', () => {
  const replay = replayModel(ops => ops.forEach(o => { o.timestamp += 86400n; }));
  assert.deepEqual(checkpoint.jobIds.map(id => replay.report(id).monthlyBonusCents), [3n, 0n, 3n]);
});
test('rule model: zero-evidence lock stays unqualified even when a prior receipt exists', () => {
  const replay = replayModel(ops => { ops.find(o => o.name === 'lockJob').message.evidenceId = zeroHash; });
  assert.equal(replay.report(checkpoint.jobIds[0]).arrivals[0].registeredBeforeLock, true);
  assert.equal(replay.report(checkpoint.jobIds[0]).monthlyBonusCents, 0n);
});
test('rule model: a lock cannot reference evidence that has not registered yet', () => {
  assert.throws(() => replayModel(ops => { ops.find(o => o.name === 'lockJob').message.evidenceId = hashText('unregistered'); }), failure('mismatch', /^rules.lockJob/));
});
test('rule model: explicitly referenced receipt survives a newer matching receipt before lock', () => {
  const replay = replayModel(ops => {
    const earlier = structuredClone(ops[6]);
    earlier.message.eventId = hashText('second valid arrival');
    ops.splice(7, 0, earlier);
  });
  const result = replay.report(checkpoint.jobIds[0]);
  assert.equal(result.arrivals.length, 2);
  assert.equal(result.lockedEvidence, result.arrivals[0].evidenceId);
  assert.notEqual(result.lockedEvidence, result.arrivals[1].evidenceId);
  assert.equal(result.monthlyBonusCents, 3n);
});
test('rule model: cancellation requires all platform receipts', () => {
  assert.throws(() => replayModel(ops => {
    ops.splice(ops.findIndex(o => o.name === 'recordReceipt' && o.message.jobId === checkpoint.jobIds[0]), 1);
  }), failure('mismatch', /^rules.cancel/));
});

async function captureCli(args) {
  let stdout = '', stderr = '';
  const exitCode = await runCli(args, { stdout: s => { stdout += s; }, stderr: s => { stderr += s; } });
  return { exitCode, stdout, stderr };
}
async function processCli(args) {
  const child = spawn(process.execPath, ['scripts/verify-evidence.mjs', ...args], { cwd: root, windowsHide: true });
  let stdout = '', stderr = '';
  child.stdout.on('data', x => { stdout += x; });
  child.stderr.on('data', x => { stderr += x; });
  const [exitCode] = await once(child, 'close');
  return { exitCode, stdout, stderr };
}
test('actual CLI process: offline verification exports a detailed auditable report without an RPC', async () => {
  const output = join(temp, 'report.json');
  const result = await processCli(['--bundle', fixturePath, '--report', output, '--json']);
  assert.equal(result.exitCode, 0, result.stderr);
  const report = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(report.mode, 'offline');
  assert.equal(report.signaturesVerified, 36);
  assert.equal(report.signedEvents.length, 33);
  assert.deepEqual(report.jobs.map(j => [j.monthlyBonusCents, j.totalPayableCents]), [['3', '15'], ['0', '12'], ['3', '15']]);
  assert.deepEqual(JSON.parse(result.stdout), report);
});
test('CLI reports exact usage, mismatch and missing-evidence exit codes', async () => {
  const tampered = clone();
  tampered.blocks[1].hash = zeroHash;
  const path = join(temp, 'tampered.json');
  await writeFile(path, json(tampered));
  for (const [args, expected] of [
    [[], 1], [['--unknown'], 1], [['--bundle', fixturePath, '--rpc', 'https://invalid.example'], 1],
    [['--bundle', fixturePath, '--report', fixturePath], 1], [['--bundle', fixturePath, '--timeout-ms', '1'], 1],
    [['--bundle', path], 2], [['--bundle', join(temp, 'missing.json')], 3],
  ]) {
    const result = await processCli(args);
    assert.equal(result.exitCode, expected, result.stderr);
    assert.equal(JSON.parse(result.stderr).exitCode, expected);
    assert.equal(result.stdout, '');
  }
});

async function withRpc(handler, run) {
  const seen = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const data of req) body += data;
    const payload = JSON.parse(body);
    const respond = async item => {
      seen.push(item.method);
      const result = await handler(item.method, item.params);
      return { jsonrpc: '2.0', id: item.id, ...result };
    };
    const replies = Array.isArray(payload) ? await Promise.all(payload.map(respond)) : await respond(payload);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(replies));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try { return await run(`http://127.0.0.1:${server.address().port}`, seen); }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
function rpcFixture(method, params) {
  let result;
  if (method === 'eth_chainId') result = fixture.chainId;
  else if (method === 'eth_getBlockByNumber') result = fixture.blocks.find(b => BigInt(b.number) === BigInt(params[0]));
  else if (method === 'eth_getTransactionByHash') result = fixture.transactions.find(p => p.transaction.hash === params[0])?.transaction;
  else if (method === 'eth_getTransactionReceipt') result = fixture.transactions.find(p => p.receipt.transactionHash === params[0])?.receipt;
  else if (method === 'eth_getLogs') {
    assert.ok(BigInt(params[0].toBlock) - BigInt(params[0].fromBlock) < 200n);
    result = fixture.rangeLogs.filter(l => BigInt(l.blockNumber) >= BigInt(params[0].fromBlock) && BigInt(l.blockNumber) <= BigInt(params[0].toBlock));
  } else if (method === 'eth_getCode' || method === 'eth_call') {
    assert.deepEqual(params[1], { blockHash: checkpoint.blocks.at(-1).hash, requireCanonical: true });
    if (method === 'eth_getCode') result = fixture.runtimeCode;
    else {
      const { functionName, args = [] } = decodeFunctionData({ abi, data: params[0].data });
      result = fixture.reads.find(r => readKey(r.functionName, r.args) === readKey(functionName, args)).data;
    }
  } else assert.fail(`unexpected or non-read-only method ${method}`);
  return { result: result ?? null };
}
test('online collection and export against a deterministic RPC uses only read methods and exact block hashes', async () => {
  await withRpc(rpcFixture, async (url, seen) => {
    const path = join(temp, 'export.json');
    const result = await captureCli(['--rpc', url, '--export', path]);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.match(result.stdout, /VERIFIED \(online\)/);
    const archive = JSON.parse(await readFile(path, 'utf8'));
    assert.equal((await verifyBundle(archive)).signaturesVerified, 36);
    assert.ok(seen.every(m => ['eth_chainId', 'eth_getBlockByNumber', 'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getLogs', 'eth_getCode', 'eth_call'].includes(m)));
    assert.equal(archive.provenance.sourceSha256['contracts/QuayProof.sol'], sha256(await readFile(join(root, 'contracts/QuayProof.sol'))));
  });
});
test('RPC failure and unsupported hash reads exit 4, redact provider messages and do not write a successful export', async () => {
  await withRpc((method, params) => method === 'eth_call'
    ? { error: { code: -32000, message: 'UPSTREAM_SECRET_SHOULD_NOT_LEAK' } } : rpcFixture(method, params), async url => {
    const output = join(temp, 'must-not-exist.json');
    const result = await processCli(['--rpc', url, '--export', output]);
    assert.equal(result.exitCode, 4);
    assert.equal(JSON.parse(result.stderr).kind, 'rpc');
    assert.match(result.stderr, /eth_call/);
    assert.doesNotMatch(result.stderr, /UPSTREAM_SECRET|127\.0\.0\.1/);
    await assert.rejects(readFile(output), { code: 'ENOENT' });
  });
});
test('RPC timeout is a provider failure, not a data mismatch', async () => {
  await withRpc(async () => { await new Promise(r => setTimeout(r, 250)); return { result: fixture.chainId }; }, async url => {
    const result = await captureCli(['--rpc', url, '--timeout-ms', '100']);
    assert.equal(result.exitCode, 4, result.stderr);
  });
});
test('wrong-chain RPC is a data mismatch; an absent historical receipt is missing evidence', async () => {
  await withRpc((method, params) => method === 'eth_chainId' ? { result: '0x1' } : rpcFixture(method, params), async url => {
    assert.equal((await captureCli(['--rpc', url])).exitCode, 2);
  });
  await withRpc((method, params) => method === 'eth_getTransactionReceipt' ? { result: null } : rpcFixture(method, params), async url => {
    assert.equal((await captureCli(['--rpc', url])).exitCode, 3);
  });
});
