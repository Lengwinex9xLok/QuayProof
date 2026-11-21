import {
  createPublicClient,
  fallback,
  http,
  parseAbi,
  parseEventLogs,
  type Hex,
} from 'viem';
import { baseSepolia } from 'viem/chains';
import { run, deployment, roleKeys } from '../../evidence';

export const dynamic = 'force-dynamic';
export const maxDuration = 25;
const abi = parseAbi([
  'function monthlyBonusCents(bytes32) view returns (uint256)',
  'function totalPayableCents(bytes32) view returns (uint256)',
  'function shippingAgent() view returns (address)',
  'function forwarder() view returns (address)',
  'function gate() view returns (address)',
  'function terminal() view returns (address)',
  'function platform() view returns (address)',
  'event Registered(uint256 indexed sequenceNumber,bytes32 indexed jobId,bytes32 indexed digest,bytes32 action,address signer,address relayer)',
  'event CancellationCoSigned(bytes32 indexed jobId,bytes32 indexed digest,address shippingSigner,address terminalSigner)',
  'event Settled(bytes32 indexed jobId,uint256 monthlyBonusCents,uint256 totalPayableCents)',
]);
const address = run.contract as Hex;
const blockNumber = BigInt(run.verifiedAtBlock);
const client = createPublicClient({
  chain: baseSepolia,
  batch: { multicall: true },
  transport: fallback(
    ['https://sepolia.base.org', 'https://base-sepolia-rpc.publicnode.com'].map(
      (url) =>
        http(url, {
          timeout: 5000,
          retryCount: 0,
          fetchOptions: {
            headers: { 'User-Agent': 'QuayProof-Evidence/1.0' },
            cache: 'no-store',
          },
        }),
    ),
    { retryCount: 0 },
  ),
});
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export async function GET() {
  try {
    const txs = Object.values(run.transactions);
    const [chain, receipts, values, addresses] = await Promise.all([
      client.getChainId(),
      Promise.all(
        txs.map((tx) => client.getTransactionReceipt({ hash: tx.hash as Hex })),
      ),
      Promise.all(
        run.cases.map(async (c) =>
          Promise.all(
            (['monthlyBonusCents', 'totalPayableCents'] as const).map(
              (functionName) =>
                client.readContract({
                  address,
                  abi,
                  functionName,
                  args: [c.id as Hex],
                  blockNumber,
                }),
            ),
          ),
        ),
      ),
      Promise.all(
        roleKeys.map((functionName) =>
          client.readContract({ address, abi, functionName, blockNumber }),
        ),
      ),
    ]);
    const logs = receipts[1].logs.filter((l) => same(l.address, address));
    const closures = parseEventLogs({
      abi,
      logs,
      eventName: 'CancellationCoSigned',
    });
    const settlements = parseEventLogs({ abi, logs, eventName: 'Settled' });
    const verified =
      chain === 84532 &&
      receipts.every((r, i) => {
        if (r.status !== 'success' || r.blockNumber !== BigInt(txs[i].block)) return false;
        const registered = parseEventLogs({ abi, logs: r.logs.filter(l => same(l.address,address)), eventName: 'Registered' });
        return registered.length === txs[i].events.length && registered.every((log, j) => {
          const e = txs[i].events[j];
          return log.logIndex === e.logIndex && log.args.sequenceNumber === BigInt(e.sequence)
            && same(log.args.jobId,e.jobId) && same(log.args.digest,e.digest)
            && same(log.args.action,e.action) && same(log.args.signer,e.signer) && same(log.args.relayer,e.relayer);
        });
      }) &&
      roleKeys.every((r, i) =>
        same(addresses[i], deployment.verifiedRoleAddresses[r]),
      ) &&
      run.cases.every((c, i) => {
        const closure = closures.find((l) => same(l.args.jobId, c.id));
        const settlement = settlements.find((l) => same(l.args.jobId, c.id));
        return (
          closure &&
          settlement &&
          same(
            closure.args.shippingSigner,
            deployment.verifiedRoleAddresses.shippingAgent,
          ) &&
          same(
            closure.args.terminalSigner,
            deployment.verifiedRoleAddresses.terminal,
          ) &&
          values[i][0] === BigInt(c.bonusCents) &&
          values[i][1] === BigInt(c.totalPayableCents) &&
          settlement.args.monthlyBonusCents === values[i][0] &&
          settlement.args.totalPayableCents === values[i][1]
        );
      });
    return Response.json(
      { verified, block: run.verifiedAtBlock },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch {
    return Response.json(
      { error: 'Public RPC unavailable' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
