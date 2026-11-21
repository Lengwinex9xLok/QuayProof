import { keccak256, stringToHex } from 'viem';
import run from '../deployments/base-sepolia.three-cases.json';
import deployment from '../deployments/base-sepolia.deployed.json';

export { run, deployment };
export const explorer = 'https://sepolia.basescan.org';
export const source = 'https://github.com/Lengwinex9xLok/QuayProof';
export const short = (s: string) => s.slice(0, 8) + '…' + s.slice(-6);
export const euros = (cents: string | number) =>
  '€' + (Number(cents) / 100).toFixed(2);
export const roles = {
  shippingAgent: {
    label: 'Shipping agent',
    job: 'Opens the job and co-signs cancellation.',
  },
  forwarder: {
    label: 'Forwarder',
    job: 'Requests the change from fleet A to B.',
  },
  gate: {
    label: 'Simulated gate',
    job: 'Signs the claim that fleet A arrived.',
  },
  terminal: {
    label: 'Terminal',
    job: 'Locks the job, replies to R1 and co-signs cancellation.',
  },
  platform: {
    label: 'Platform',
    job: 'Attests when the request and reply were received.',
  },
};
export type Role = keyof typeof roles;
export const roleKeys = Object.keys(roles) as Role[];
const types = {
  open: 'JobSpec(bytes32 jobId,bytes32 releaseOrderId,bytes32 containerId,bytes32 initialFleet,bytes32 gateId,bytes32 eventId)',
  reassign:
    'Reassignment(bytes32 jobId,bytes32 requestId,bytes32 fromFleet,bytes32 toFleet,uint256 version,bytes32 eventId)',
  delivery:
    'Delivery(bytes32 jobId,bytes32 requestId,bytes32 requestHash,uint256 receivedAt,bytes32 eventId)',
  arrival:
    'Arrival(bytes32 jobId,bytes32 releaseOrderId,bytes32 containerId,bytes32 fleet,bytes32 gateId,uint256 version,bytes32 eventId,bytes32 recordHash,uint256 arrivedAt)',
  lock: 'LockSpec(bytes32 jobId,bytes32 lockId,bytes32 fleet,uint256 version,bytes32 evidenceId,bytes32 eventId)',
  response:
    'Response(bytes32 jobId,bytes32 requestId,bytes32 requestHash,bool accepted,bytes32 lockId,bytes32 reason,bytes32 eventId)',
  receipt:
    'Receipt(bytes32 jobId,bytes32 requestId,bytes32 responseHash,uint256 receivedAt,bytes32 eventId)',
  cancel:
    'Cancellation(bytes32 jobId,bytes32 fleet,uint256 version,bytes32 eventId)',
};
export const labels = {
  open: 'Job opened',
  reassign: 'Reassignment requested',
  delivery: 'Request received',
  arrival: 'Arrival registered',
  lock: 'Job locked',
  response: 'Terminal reply',
  receipt: 'Reply received',
  cancel: 'Joint cancellation',
};
type Action = keyof typeof types;
const actions = new Map(
  Object.entries(types).map(([name, schema]) => [
    keccak256(stringToHex(schema)) as string,
    name as Action,
  ]),
);
const txs = Object.values(run.transactions);
export const transactions = txs;
export type Case = (typeof run.cases)[number];
export function caseEvents(c: Case) {
  return txs
    .flatMap((tx) =>
      tx.events
        .filter((e) => e.jobId === c.id)
        .map((e) => {
          const action = actions.get(e.action);
          const role = roleKeys.find(
            (r) =>
              deployment.verifiedRoleAddresses[r].toLowerCase() ===
              e.signer.toLowerCase(),
          );
          if (!action || !role)
            throw Error('Unrecognized signed event in settlement receipt');
          const signers: Role[] =
            action === 'cancel' ? [role, 'terminal'] : [role];
          const title =
            action === 'response'
              ? Number(e.sequence) > Number(c.lockSequence)
                ? 'R1 rejected'
                : 'Fleet A authorized'
              : labels[action];
          return {
            ...e,
            action,
            title,
            signers,
            url: tx.explorer + '#eventlog',
            block: tx.block,
          };
        }),
    )
    .sort((a, b) => Number(a.sequence) - Number(b.sequence));
}
export const narratives: Record<
  string,
  { name: string; field: string; why: string; state: string }
> = {
  arrival: {
    name: 'A arrives at the gate',
    field: 'Fleet A arrives. The gate signs an accurate arrival record.',
    why: 'The terminal referenced a matching gate signature when it locked the job.',
    state: 'Evidence before lock',
  },
  backfill: {
    name: 'The record arrives late',
    field:
      'The terminal locks first. The gate later signs a record claiming an earlier arrival.',
    why: 'The lock contained no gate evidence. A later valid signature leaves that snapshot unchanged.',
    state: 'Evidence after lock',
  },
  'false-claim': {
    name: 'A never arrives',
    field: 'Fleet A is absent. The gate signs an arrival claim anyway.',
    why: 'The signature and order pass the same checks as case 1. Physical arrival is outside the contract’s view.',
    state: 'Evidence before lock',
  },
};
