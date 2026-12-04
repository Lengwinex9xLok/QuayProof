import type { Role } from './evidence';

export interface SignedEvent {
  name: string;
  index: string;
  message: Record<string, string | boolean>;
  signatures: { role: Role; recovered: string; signature: string }[];
  digest: string;
  sequence: string;
  transactionHash: string;
  blockHash: string;
  blockTimestamp: string;
  logIndex?: string;
  retry: boolean;
}
export interface JobProof {
  jobId: string;
  monthlyBonusCents: string;
  totalPayableCents: string;
  lockSequence: string;
  lockedEvidence: string;
  evidenceAtLock: boolean;
  allQualified: boolean;
  contractRead: { monthlyBonusCents: string; totalPayableCents: string };
  amountsMatchContract: boolean;
  arrivals: {
    evidenceId: string; fleet: string; version: string; registeredSequence: string;
    registeredAt: string; arrivedAt: string; registeredBeforeLock: boolean; referencedAtLock: boolean;
  }[];
  requests: {
    requestId: string; firstCompleteAt: string; validReceiptAt: string; elapsedSeconds: string;
    within15Minutes: boolean; accepted: boolean; evidenceQualified: boolean;
  }[];
}
export interface EvidenceReport {
  verified: true;
  chainId: number;
  contract: string;
  settlementBlock: string;
  settlementBlockHash: string;
  transactionsVerified: number;
  registeredEventsVerified: string;
  signaturesVerified: number;
  jobs: JobProof[];
  signedEvents: SignedEvent[];
  limitation: string;
}
