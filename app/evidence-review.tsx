'use client';

import { useState } from 'react';
import type { EvidenceReport, JobProof, SignedEvent } from './proof-types';
import { roles } from './evidence';
import { recomputeInBrowser, recomputeFailureMessage } from './recompute.mjs';

const explorer = 'https://sepolia.basescan.org';
const zeroHash = '0x' + '0'.repeat(64);
const utc = (seconds: string) => new Date(Number(seconds) * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC');
const eventNames: Record<string, string> = {
  createJob: 'Job opened', requestReassignment: 'Reassignment requested', recordDelivery: 'Complete request received',
  registerArrival: 'Arrival assertion registered', lockJob: 'Terminal lock', respond: 'Terminal response',
  recordReceipt: 'Valid response received', cancel: 'Joint cancellation',
};

function Fact({ label, value }: { label: string; value: string }) {
  return <div className="proof-fact"><dt>{label}</dt><dd><code>{value}</code></dd></div>;
}
function EventProof({ event }: { event: SignedEvent }) {
  const title = event.name === 'respond' ? event.message.accepted ? 'Assignment accepted' : 'Reassignment rejected' : eventNames[event.name];
  return (
    <details className="event-proof">
      <summary><span className="registration-number">#{event.sequence}</span><span>{title}</span><span className="event-role">{event.signatures.map(s => roles[s.role].label).join(' + ')}</span><span className="event-toggle" aria-hidden /></summary>
      <div className="event-proof-body">
        <p className="proof-caption">EIP-712 signature recovered and matched to the historical role. Registration order comes from successful contract events.</p>
        <dl className="proof-facts">
          <Fact label="Message digest" value={event.digest} />
          <Fact label="Registered at block time" value={utc(event.blockTimestamp)} />
          <Fact label="Block hash" value={event.blockHash} />
          <Fact label="Receipt log index" value={event.logIndex ?? 'Retry; no new registration'} />
        </dl>
        <a className="proof-explorer" href={`${explorer}/tx/${event.transactionHash}#eventlog`} target="_blank" rel="noreferrer">View transaction receipt ↗</a>
        {event.signatures.map(signature => (
          <div className="signature-proof" key={signature.role}>
            <h5>{roles[signature.role].label} <span className="proof-pass">Signature valid</span></h5>
            <dl className="proof-facts">
              <Fact label="Recovered signer / historical role" value={signature.recovered} />
              <Fact label="Signature bytes" value={signature.signature} />
            </dl>
          </div>
        ))}
        <details className="message-fields">
          <summary>Decoded signed fields</summary>
          <dl className="proof-facts">{Object.entries(event.message).map(([key, value]) => <Fact key={key} label={key} value={String(value)} />)}</dl>
        </details>
      </div>
    </details>
  );
}

function JobEvidence({ job, index, events }: { job: JobProof; index: number; events: SignedEvent[] }) {
  const lock = events.find(e => e.name === 'lockJob');
  const cancellation = events.find(e => e.name === 'cancel');
  const base = BigInt(job.totalPayableCents) - BigInt(job.monthlyBonusCents);
  const bonusReason = job.allQualified ? 'Every request met the time window and its evidence requirement.'
    : job.requests.some(r => !r.within15Minutes) ? 'At least one platform-attested response exceeded 900 seconds.'
      : 'A refused request had no qualifying evidence in its lock snapshot.';
  return (
    <details className="job-proof" id={`proof-case-${index + 1}`}>
      <summary>
        <span className="proof-job-title"><span className="case-number">CASE 0{index + 1}</span><span>Job …{job.jobId.slice(-8)}</span></span>
        <span className="proof-job-amount">{job.monthlyBonusCents} bonus / {job.totalPayableCents} payable <small>euro cents</small></span>
        <span className="proof-pass">Amounts match</span><span className="plus" aria-hidden />
      </summary>
      <div className="job-proof-body">
        <dl className="proof-facts"><Fact label="Job ID" value={job.jobId} /></dl>
        <div className="proof-columns">
          <section className="proof-panel" aria-labelledby={`lock-heading-${index}`}>
            <h4 id={`lock-heading-${index}`}>Lock-time evidence</h4>
            <p className={job.evidenceAtLock ? 'proof-pass-text' : 'proof-caution'}>
              {job.evidenceAtLock ? 'Referenced evidence was registered before this lock.' : 'No arrival was referenced by this lock. Later registration does not change it.'}
            </p>
            <dl className="proof-facts">
              <Fact label="Lock registration sequence" value={'#' + job.lockSequence} />
              <Fact label="Terminal-signed evidenceId" value={String(lock?.message.evidenceId ?? zeroHash)} />
              <Fact label="Frozen lockedEvidence" value={job.lockedEvidence} />
              <Fact label="Evidence qualified at lock" value={job.evidenceAtLock ? 'Yes' : 'No'} />
              <Fact label="Locked authorization version" value={String(lock?.message.version ?? '')} />
              <Fact label="Locked fleet" value={String(lock?.message.fleet ?? '')} />
            </dl>
            {job.arrivals.map(arrival => (
              <div className="arrival-proof" key={arrival.evidenceId}>
                <b>Arrival registration #{arrival.registeredSequence} · {arrival.registeredBeforeLock ? 'before' : 'after'} lock #{job.lockSequence}</b>
                <p>{arrival.referencedAtLock ? 'Referenced by the terminal lock.' : 'Not referenced by the terminal lock.'}</p>
                <dl className="proof-facts">
                  <Fact label="Arrival evidence ID" value={arrival.evidenceId} />
                  <Fact label="Gate-claimed arrival time" value={utc(arrival.arrivedAt)} />
                  <Fact label="Actual registration block time" value={utc(arrival.registeredAt)} />
                </dl>
              </div>
            ))}
          </section>
          <section className="proof-panel" aria-labelledby={`amount-heading-${index}`}>
            <h4 id={`amount-heading-${index}`}>Amount basis</h4>
            <p>Joint cancellation: {cancellation?.signatures.length ?? 0} valid role signatures. Base fee: {base.toString()} euro cents.</p>
            <div className="proof-table-scroll">
              <table className="proof-table"><caption>Independent rule replay compared with historical contract reads, in euro cents</caption>
                <thead><tr><th scope="col">Amount</th><th scope="col">Rule replay</th><th scope="col">Contract read</th></tr></thead>
                <tbody>
                  <tr><th scope="row">Monthly bonus</th><td>{job.monthlyBonusCents}</td><td>{job.contractRead.monthlyBonusCents}</td></tr>
                  <tr><th scope="row">Total payable</th><td>{job.totalPayableCents}</td><td>{job.contractRead.totalPayableCents}</td></tr>
                </tbody>
              </table>
            </div>
            <p className="payment-formula">{base.toString()} + {job.monthlyBonusCents} = {job.totalPayableCents} euro cents</p>
            <p>{bonusReason}</p>
            <h5>Platform-attested response times</h5>
            <p className="proof-caption">The 900-second window uses complete-request and valid-response receipt times. Claimed arrival and transaction times do not start this clock.</p>
            {job.requests.map((request, requestIndex) => (
              <div className="request-proof" key={request.requestId}>
                <b>{requestIndex === 0 ? 'Initial assignment' : `Reassignment ${requestIndex}`} · {request.elapsedSeconds} / 900 seconds</b>
                <span className={request.within15Minutes ? 'proof-pass-text' : 'proof-caution'}> {request.within15Minutes ? 'Within window' : 'Outside window'}</span>
                <dl className="proof-facts">
                  <Fact label="First complete request received" value={utc(request.firstCompleteAt)} />
                  <Fact label="Valid response received" value={utc(request.validReceiptAt)} />
                  <Fact label="Response evidence qualifies" value={request.evidenceQualified ? 'Yes' : 'No'} />
                </dl>
              </div>
            ))}
          </section>
        </div>
        <section className="registrations" aria-labelledby={`events-heading-${index}`}>
          <h4 id={`events-heading-${index}`}>Signatures & registration order</h4>
          <p className="proof-caption">Expand a registration for the recovered role address, signature bytes, signed fields and receipt location. Sequence numbers are global across all three jobs.</p>
          {events.map(event => <EventProof key={event.index} event={event} />)}
        </section>
      </div>
    </details>
  );
}

export default function EvidenceReview({ initialReport }: { initialReport: EvidenceReport }) {
  const [report, setReport] = useState(initialReport);
  const [status, setStatus] = useState<'archived' | 'pending' | 'verified' | 'error'>('archived');
  const [message, setMessage] = useState('Archived reference · checked during page generation. Browser recomputation has not run yet.');
  async function recompute() {
    setStatus('pending');
    setMessage('Downloading the public evidence package and recovering signatures in this browser…');
    try {
      const next = await recomputeInBrowser();
      setReport(next as EvidenceReport);
      setStatus('verified');
      setMessage(`Browser recomputation passed: ${next.signaturesVerified} signatures, ${next.registeredEventsVerified} registrations and all three amounts match. This checks archived material, not fresh RPC data.`);
    } catch (error) {
      const failure = error as { kind?: string; check?: string };
      setReport(initialReport);
      setStatus('error');
      setMessage(recomputeFailureMessage(failure));
    }
  }
  return (
    <section id="evidence-review" className="evidence-review" aria-labelledby="evidence-heading">
      <div className="sectionhead">
        <div><p className="kicker">REPRODUCIBLE EVIDENCE</p><h2 id="evidence-heading">Evidence review</h2></div>
        <a className="proof-download" href="/api/evidence/package" download="quayproof-base-sepolia-evidence.json">Download evidence package ↓</a>
      </div>
      <p className="intro">Follow each signature through registration, the terminal’s frozen lock reference and the payable calculation. All amounts below are integer euro cents.</p>
      <div className={`recompute-status ${status}`}>
        <button type="button" disabled={status === 'pending'} onClick={recompute}>{status === 'pending' ? 'Recomputing…' : 'Recompute in this browser'}</button>
        <output aria-live="polite" aria-atomic="true">{message}</output>
      </div>
      <p className="evidence-boundary">Browser recomputation checks the archived package against bundled checkpoints, without a live chain query. For external chain confirmation, use the CLI with your own RPC or the receipt links. A valid signature confirms who signed an assertion; it does not verify physical arrival.</p>
      <details className="proof-anchor"><summary>Verification scope & block anchor</summary>
        <dl className="proof-facts">
          <Fact label="Network" value={`Base Sepolia · ${report.chainId}`} />
          <Fact label="Verifying contract" value={report.contract} />
          <Fact label="EIP-712 domain" value="QuayProof / version 1" />
          <Fact label="Historical settlement block" value={report.settlementBlock} />
          <Fact label="Pinned block hash" value={report.settlementBlockHash} />
          {[...new Set(report.signedEvents.map(event => event.transactionHash))].map((hash, index) => <Fact key={hash} label={`Transaction ${index + 1} hash`} value={hash} />)}
        </dl>
        <p className="proof-caption">The shared CLI/browser core checks signed transaction hashes, role signatures, matching receipt logs, registration order, lock references, platform SLA times and historical state/amounts. Offline material relies on the recorded RPC observations and the bundled checkpoint; it is not a consensus proof.</p>
        <p className="proof-caption">For a fresh read-only RPC comparison, use Verify on Base in Transaction receipts below. That server-side check is separate from browser recomputation.</p>
      </details>
      <div className="job-proofs">{report.jobs.map((job, index) => <JobEvidence key={job.jobId} job={job} index={index} events={report.signedEvents.filter(e => e.message.jobId === job.jobId)} />)}</div>
    </section>
  );
}
