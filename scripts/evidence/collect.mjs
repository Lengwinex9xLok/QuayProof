import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createPublicClient, encodeFunctionData, http, numberToHex } from 'viem';
import { abi, attempt, checkpoint, demand, EvidenceError, present } from './schema.mjs';
import { sha256 } from './digest.mjs';
import { decodeCalls, readPlan } from './verify.mjs';

// This allow-list cannot sign, send transactions, or access a wallet.
const allowed = new Set(['eth_chainId', 'eth_getBlockByNumber', 'eth_getTransactionByHash',
  'eth_getTransactionReceipt', 'eth_getLogs', 'eth_getCode', 'eth_call']);
export async function collectBundle(url, { timeout = 15000 } = {}) {
  let endpoint;
  try { endpoint = new URL(url); } catch { throw new EvidenceError('usage', 'rpc.url', 'expected an HTTP(S) RPC URL'); }
  demand(['http:', 'https:'].includes(endpoint.protocol), 'rpc.url', 'expected an HTTP(S) RPC URL', 'usage');
  const client = createPublicClient({ transport: http(endpoint.href, { timeout, retryCount: 0,
    batch: { batchSize: 10, wait: 10 }, fetchOptions: { headers: { 'User-Agent': 'QuayProof-Evidence-CLI/1.0' } } }) });
  async function request(method, params = [], context = method) {
    demand(allowed.has(method), 'rpc.method', 'read-only RPC allow-list violation');
    try { return await client.request({ method, params }); }
    catch {
      // Do not print provider errors: they can contain URL credentials and request bodies.
      throw new EvidenceError('rpc', `rpc.${context}`, 'request failed, timed out, or historical block-hash reads are unsupported');
    }
  }
  const chainId = await request('eth_chainId');
  demand(attempt('chainId', () => BigInt(present(chainId, 'chainId'))) === BigInt(checkpoint.chainId), 'chainId', 'RPC is not Base Sepolia 84532');
  const [blocks, transactions] = await Promise.all([
    Promise.all(checkpoint.blocks.map(b => request('eth_getBlockByNumber', [numberToHex(BigInt(b.number)), false]))),
    Promise.all(checkpoint.transactions.map(async tx => {
      const [transaction, receipt] = await Promise.all([
        request('eth_getTransactionByHash', [tx.hash]), request('eth_getTransactionReceipt', [tx.hash]),
      ]);
      return { transaction: present(transaction, `transaction.${tx.hash}`), receipt: present(receipt, `receipt.${tx.hash}`) };
    })),
  ]);
  blocks.forEach((b, i) => {
    present(b, `block.${checkpoint.blocks[i].number}`);
    demand(b.hash?.toLowerCase() === checkpoint.blocks[i].hash, `block.${checkpoint.blocks[i].number}.hash`, 'RPC block differs from pinned checkpoint');
  });
  const readBlockHash = checkpoint.blocks.at(-1).hash;
  // EIP-1898: never silently replace these reads with latest or a block number.
  const blockReference = { blockHash: readBlockHash, requireCanonical: true };
  const operations = transactions.flatMap(pair => decodeCalls(pair.transaction));
  // Base's public endpoint limits eth_getLogs to 200 blocks. Keep each range
  // below that limit instead of changing provider or dropping history checks.
  const ranges = [];
  const last = BigInt(checkpoint.blocks.at(-1).number);
  for (let first = BigInt(checkpoint.blocks[0].number); first <= last; first += 100n) {
    ranges.push({ address: checkpoint.contract, fromBlock: numberToHex(first),
      toBlock: numberToHex(first + 99n < last ? first + 99n : last) });
  }
  const [runtimeCode, rangeLogs, reads] = await Promise.all([
    request('eth_getCode', [checkpoint.contract, blockReference]),
    Promise.all(ranges.map(range => request('eth_getLogs', [range]))).then(parts => parts.flat()),
    Promise.all(readPlan(operations).map(async entry => ({ ...entry,
      data: await request('eth_call', [{ to: checkpoint.contract, data: encodeFunctionData({ abi, ...entry }) }, blockReference], `eth_call.${entry.functionName}`),
    }))),
  ]);
  // Also check canonical block hashes after the snapshot requests have completed.
  await Promise.all(checkpoint.blocks.map(async block => {
    const current = await request('eth_getBlockByNumber', [numberToHex(BigInt(block.number)), false]);
    demand(current?.hash?.toLowerCase() === block.hash, `block.${block.number}.canonical`, 'canonical block changed during collection');
  }));
  let gitCommit = null;
  try { gitCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: fileURLToPath(new URL('../../', import.meta.url)), encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* source archives may lack .git */ }
  const files = ['contracts/QuayProof.sol', 'scripts/verify-evidence.mjs', ...['abi.json', 'checkpoint.json', 'schema.mjs', 'replay.mjs', 'verify.mjs', 'collect.mjs', 'digest.mjs'].map(n => `scripts/evidence/${n}`)];
  const sourceSha256 = Object.fromEntries(await Promise.all(files.map(async name => [name, sha256(await readFile(new URL(`../../${name}`, import.meta.url)))])));
  return { version: 1, chainId, contract: checkpoint.contract, readBlockHash,
    blocks: blocks.map(({ number, hash, timestamp, transactions }) => ({ number, hash, timestamp, transactions })),
    transactions, runtimeCode, rangeLogs, reads,
    provenance: { capturedAt: new Date().toISOString(), gitCommit, sourceSha256,
      note: 'gitCommit is a base revision; source hashes describe actual local files. Provenance is descriptive, not a signed source attestation. RPC credentials are not recorded.' } };
}
