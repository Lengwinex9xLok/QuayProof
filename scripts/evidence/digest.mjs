// Node-only provenance helper; the shared verifier has no filesystem dependency.
import { createHash } from 'node:crypto';
export const sha256 = value => createHash('sha256').update(value).digest('hex');
