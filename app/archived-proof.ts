import bundle from '../test/fixtures/base-sepolia.evidence.json';
import { verifyBundle } from '../scripts/evidence/verify.mjs';
import { json } from '../scripts/evidence/schema.mjs';
import type { EvidenceReport } from './proof-types';

// Bundled public data only. Fail the build rather than publish an invalid reference.
export const archivedBundle = bundle;
let cached: Promise<EvidenceReport> | undefined;
export function archivedReport(): Promise<EvidenceReport> {
  return cached ??= verifyBundle(bundle).then(report => JSON.parse(json(report)) as EvidenceReport);
}
