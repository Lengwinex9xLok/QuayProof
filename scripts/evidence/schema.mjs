import abiSnapshot from './abi.json' with { type: 'json' };
import checkpointSnapshot from './checkpoint.json' with { type: 'json' };
import { keccak256, parseAbi, stringToHex } from 'viem';

export const abi = abiSnapshot;
export const checkpoint = checkpointSnapshot;
export const batchAbi = parseAbi([
  'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
]);
export const roles = ['shippingAgent', 'forwarder', 'terminal', 'gate', 'platform'];
export const methods = Object.fromEntries([
  ['createJob', ['shippingAgent']], ['requestReassignment', ['forwarder']],
  ['recordDelivery', ['platform']], ['registerArrival', ['gate']],
  ['lockJob', ['terminal']], ['respond', ['terminal']],
  ['recordReceipt', ['platform']], ['cancel', ['shippingAgent', 'terminal']],
].map(([name, signers]) => {
  const tuple = abi.find(a => a.type === 'function' && a.name === name).inputs[0];
  const primaryType = tuple.internalType.split('.').at(-1);
  const fields = tuple.components.map(({ name, type }) => ({ name, type }));
  const action = keccak256(stringToHex(`${primaryType}(${fields.map(f => `${f.type} ${f.name}`).join(',')})`));
  return [name, { signers, primaryType, types: { [primaryType]: fields }, action }];
}));
export const hashText = value => keccak256(stringToHex(value));
export const INITIAL_REQUEST = hashText('INITIAL_ASSIGNMENT');
export const GATE_LOCKED = hashText('GATE_LOCKED');
export const domain = { name: 'QuayProof', version: '1', chainId: checkpoint.chainId, verifyingContract: checkpoint.contract };
export const json = value => JSON.stringify(value, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2) + '\n';
export const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

export class EvidenceError extends Error {
  constructor(kind, check, detail) {
    super(`${check}: ${detail}`);
    this.kind = kind;
    this.check = check;
    this.exitCode = { usage: 1, mismatch: 2, missing: 3, rpc: 4 }[kind];
  }
}
export function demand(condition, check, detail = 'does not match', kind = 'mismatch') {
  if (!condition) throw new EvidenceError(kind, check, detail);
}
export function present(value, check) {
  demand(value !== undefined && value !== null, check, 'required material is missing', 'missing');
  return value;
}
export function attempt(check, fn) {
  try { return fn(); } catch (error) {
    if (error instanceof EvidenceError) throw error;
    throw new EvidenceError('mismatch', check, 'malformed or unsupported encoded data');
  }
}
export function readKey(name, args = []) { return `${name}:${args.map(x => String(x).toLowerCase()).join(':')}`; }
