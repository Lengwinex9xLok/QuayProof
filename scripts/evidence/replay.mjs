// Independent no-outage rule model. Callers authenticate calldata/signatures/logs first.
// It has no scenario, physical-arrival or expected-payment input.
import { zeroHash } from 'viem';
import { demand, GATE_LOCKED, INITIAL_REQUEST } from './schema.mjs';

export class Replay {
  jobs = new Map();
  requests = new Map();
  evidence = new Map();
  events = new Set();
  sequence = 0n;

  request(jobId, requestId) { return this.requests.get(`${jobId}:${requestId}`); }
  putRequest(jobId, requestId, requestHash, toFleet, version = 0n) {
    const record = { requestHash, toFleet, version, firstCompleteAt: 0n, responseHash: zeroHash,
      responseSequence: 0n, validReceiptAt: 0n, accepted: false, evidenceQualified: false };
    this.requests.set(`${jobId}:${requestId}`, record);
    return record;
  }
  payment(job) {
    const bonus = job.settled && job.allQualified ? 3n : 0n;
    return { monthlyBonusCents: bonus, totalPayableCents: job.settled ? 12n + bonus : 0n };
  }

  apply({ name, message: x, digest, sequence, timestamp }) {
    const check = (ok, detail) => demand(ok, `rules.${name}.${x.jobId}`, detail);
    let j = this.jobs.get(x.jobId);
    let r = this.request(x.jobId, x.requestId);
    // The two retry paths return without another Registered event.
    if ((name === 'requestReassignment' && r) || (name === 'respond' && r?.responseHash !== undefined && r.responseHash !== zeroHash)) {
      check((name === 'respond' ? r.responseHash : r.requestHash) === digest, 'conflicting retry');
      return { retry: true };
    }
    check(sequence === this.sequence + 1n, 'registration sequence must be complete and strictly consecutive');
    check(x.eventId !== zeroHash && !this.events.has(x.eventId), 'zero or replayed event ID');
    if (name !== 'createJob') check(j?.exists && !j.settled, 'job is absent or settled');
    switch (name) {
      case 'createJob': {
        check(!j && [x.jobId, x.releaseOrderId, x.containerId, x.initialFleet, x.gateId].every(v => v !== zeroHash), 'invalid job fields');
        j = { exists: true, settled: false, allQualified: true, releaseOrderId: x.releaseOrderId,
          containerId: x.containerId, gateId: x.gateId, authorizedFleet: zeroHash, version: 0n,
          pendingRequest: INITIAL_REQUEST, outstandingReceipts: 1n, lockId: zeroHash,
          lockedEvidence: zeroHash, lockSequence: 0n, evidenceAtLock: false };
        this.jobs.set(x.jobId, j);
        this.putRequest(x.jobId, INITIAL_REQUEST, digest, x.initialFleet);
        break;
      }
      case 'requestReassignment':
        check(x.requestId !== zeroHash && x.requestId !== INITIAL_REQUEST && x.version === j.version && j.version !== 0n
          && x.fromFleet === j.authorizedFleet && x.toFleet !== zeroHash && x.toFleet !== x.fromFleet
          && j.pendingRequest === zeroHash, 'invalid reassignment or pending request');
        this.putRequest(x.jobId, x.requestId, digest, x.toFleet, x.version);
        j.pendingRequest = x.requestId;
        j.outstandingReceipts++;
        break;
      case 'recordDelivery':
        check(r && r.requestHash === x.requestHash && r.firstCompleteAt === 0n, 'missing request, wrong hash or repeated delivery');
        check(x.receivedAt > 0n && x.receivedAt <= timestamp, 'invalid platform delivery time');
        r.firstCompleteAt = x.receivedAt;
        break;
      case 'registerArrival':
        check(x.releaseOrderId === j.releaseOrderId && x.containerId === j.containerId && x.gateId === j.gateId
          && x.fleet === j.authorizedFleet && x.version === j.version && j.version !== 0n
          && x.recordHash !== zeroHash && x.arrivedAt > 0n && x.arrivedAt <= timestamp, 'arrival context or time mismatch');
        this.evidence.set(digest, { jobId: x.jobId, fleet: x.fleet, version: x.version,
          registeredSequence: sequence, registeredAt: timestamp, arrivedAt: x.arrivedAt, recordHash: x.recordHash });
        break;
      case 'lockJob': {
        check(x.lockId !== zeroHash && j.lockId === zeroHash && x.fleet === j.authorizedFleet
          && x.version === j.version && j.version !== 0n, 'invalid lock context');
        const e = this.evidence.get(x.evidenceId);
        if (x.evidenceId !== zeroHash) check(e && e.jobId === x.jobId && e.fleet === x.fleet
          && e.version === x.version && e.registeredSequence < sequence, 'referenced evidence was not registered with matching context before lock');
        j.lockId = x.lockId;
        j.lockedEvidence = x.evidenceId;
        j.lockSequence = sequence;
        j.evidenceAtLock = x.evidenceId !== zeroHash && e.registeredSequence < sequence;
        break;
      }
      case 'respond':
        check(r && r.requestHash === x.requestHash && r.firstCompleteAt !== 0n
          && j.pendingRequest === x.requestId && r.version === j.version, 'response request context mismatch');
        if (x.accepted) {
          check(j.lockId === zeroHash && x.lockId === zeroHash && x.reason === zeroHash, 'acceptance after lock or with rejection fields');
          j.authorizedFleet = r.toFleet;
          j.version++;
          r.evidenceQualified = true;
        } else {
          check(j.lockId !== zeroHash && x.lockId === j.lockId && x.reason === GATE_LOCKED, 'rejection must reference the existing gate lock');
          r.evidenceQualified = j.evidenceAtLock;
        }
        r.responseSequence = sequence;
        r.responseHash = digest;
        r.accepted = x.accepted;
        j.pendingRequest = zeroHash;
        break;
      case 'recordReceipt':
        check(r && r.responseHash !== zeroHash && r.responseHash === x.responseHash && r.validReceiptAt === 0n, 'missing response, wrong hash or repeated receipt');
        check(x.receivedAt >= r.firstCompleteAt && x.receivedAt <= timestamp, 'invalid platform receipt time');
        r.validReceiptAt = x.receivedAt;
        j.outstandingReceipts--;
        j.allQualified = j.allQualified && r.evidenceQualified && x.receivedAt - r.firstCompleteAt <= 900n;
        break;
      case 'cancel':
        check(x.fleet === j.authorizedFleet && x.version === j.version && j.version !== 0n
          && j.pendingRequest === zeroHash && j.outstandingReceipts === 0n, 'cancellation before valid receipts or wrong authorization');
        j.settled = true;
        break;
      default: check(false, 'unsupported operation');
    }
    this.sequence = sequence;
    this.events.add(x.eventId);
    return { retry: false, ...(name === 'cancel' ? this.payment(j) : {}) };
  }

  report(jobId) {
    const j = this.jobs.get(jobId);
    demand(j, `jobs.${jobId}`, 'job history is missing', 'missing');
    return { jobId, ...this.payment(j), lockSequence: j.lockSequence, lockedEvidence: j.lockedEvidence,
      evidenceAtLock: j.evidenceAtLock, allQualified: j.allQualified,
      arrivals: [...this.evidence.entries()].filter(([, e]) => e.jobId === jobId).map(([evidenceId, e]) => ({ evidenceId, ...e,
        registeredBeforeLock: e.registeredSequence < j.lockSequence, referencedAtLock: evidenceId === j.lockedEvidence })),
      requests: [...this.requests.entries()].filter(([key]) => key.startsWith(`${jobId}:`)).map(([key, r]) => ({
        requestId: key.split(':')[1], firstCompleteAt: r.firstCompleteAt, validReceiptAt: r.validReceiptAt,
        elapsedSeconds: r.validReceiptAt - r.firstCompleteAt, within15Minutes: r.validReceiptAt - r.firstCompleteAt <= 900n,
        accepted: r.accepted, evidenceQualified: r.evidenceQualified,
      })) };
  }
}
