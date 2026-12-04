import type { ReactNode } from 'react';
import Verify from './verify';
import EvidenceReview from './evidence-review';
import { archivedReport } from './archived-proof';
import type { JobProof } from './proof-types';
import {
  caseEvents,
  deployment,
  euros,
  explorer,
  narratives,
  roleKeys,
  roles,
  run,
  short,
  source,
  transactions,
  type Case,
} from './evidence';

const displayBlock = (block: string) => Number(block).toLocaleString('en-US');
function External({
  href,
  children,
  className,
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <a href={href} className={className} target="_blank" rel="noreferrer">
      {children}
      <span aria-hidden className="arrow">
        ↗
      </span>
    </a>
  );
}
function Mark() {
  return (
    <span className="mark" aria-hidden>
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}
function CaseCard({ job, index, proof }: { job: Case; index: number; proof: JobProof }) {
  const story = narratives[job.scenario],
    events = caseEvents(job);
  const timeline = events.filter(
    (e) =>
      e.action === 'arrival' ||
      e.action === 'lock' ||
      e.title === 'R1 rejected',
  );
  return (
    <article
      className={'case ' + job.scenario}
      aria-labelledby={'case-' + index}
    >
      <div className="case-head">
        <span className="case-number">CASE 0{index + 1}</span>
        <span className="timing">
          <i />
          {story.state}
        </span>
      </div>
      <h3 id={'case-' + index}>{story.name}</h3>
      <p className="field">{story.field}</p>
      <div className="award">
        <div>
          <span>Terminal bonus</span>
          <strong>{euros(proof.contractRead.monthlyBonusCents)}</strong>
        </div>
        <div className="payable">
          <span>Total payable</span>
          <b>{euros(proof.contractRead.totalPayableCents)}</b>
        </div>
      </div>
      <ol className="sequence" aria-label="Key events in on-chain order">
        {timeline.map((e) => (
          <li key={e.sequence}>
            <span className="seq">#{e.sequence}</span>
            <div>
              <b>{e.title}</b>
              <small>{roles[e.signers[0]].label}</small>
            </div>
          </li>
        ))}
      </ol>
      <p className="reason">{story.why}</p>
      <details className="case-details">
        <summary>
          Inspect signed events <span className="plus" aria-hidden />
        </summary>
        <div className="raw">
          <p className="tiny">JOB ID</p>
          <code>{job.id}</code>
          <ol>
            {events.map((e) => (
              <li key={e.sequence}>
                <div className="raw-title">
                  <b>
                    #{e.sequence} · {e.title}
                  </b>
                  <External href={e.url}>Log {e.logIndex}</External>
                </div>
                {e.signers.map((role) => (
                  <div className="sign-line" key={role}>
                    <span>{roles[role].label}</span>
                    <External
                      href={
                        explorer +
                        '/address/' +
                        deployment.verifiedRoleAddresses[role]
                      }
                    >
                      {short(deployment.verifiedRoleAddresses[role])}
                    </External>
                  </div>
                ))}
              </li>
            ))}
          </ol>
        </div>
      </details>
    </article>
  );
}
export default async function Home() {
  const proof = await archivedReport();
  const buildCommit = process.env.VERCEL_GIT_COMMIT_SHA;
  const caseProofs = run.cases.map(job => {
    const match = proof.jobs.find(p => p.jobId === job.id);
    if (!match) throw Error('Case overview has no matching verified job');
    return match;
  });
  return (
    <>
      <a className="skip" href="#comparison">
        Skip to case comparison
      </a>
      <header className="sitehead">
        <div className="wrap nav">
          <a className="brand" href="#top">
            <Mark />
            QuayProof
          </a>
          <nav aria-label="On this page">
            <a href="#comparison">Cases</a>
            <a href="#evidence-review">Evidence</a>
            <a href="#signers">Signers</a>
            <a href="#receipts">Receipts</a>
          </nav>
          <External className="network" href={deployment.explorer}>
            <i />
            Base Sepolia
          </External>
        </div>
      </header>
      <main id="top" className="wrap">
        <section className="hero" aria-labelledby="title">
          <div className="hero-copy">
            <p className="kicker">
              <span />
              CONTAINER PICKUP / EVIDENCE LEDGER
            </p>
            <h1 id="title">
              One pickup request.
              <br />
              <em>Three outcomes.</em>
            </h1>
            <p className="lead">
              A forwarder asks to replace fleet A with B. The terminal refuses
              in all three cases. Which refusal earns its €0.03 bonus?
            </p>
          </div>
          <figure className="port">
            <img
              alt="Aerial view of docks and container yards at the Port of Long Beach"
              src="/long-beach.webp"
              width="1024"
              height="683"
            />
            <figcaption>
              <span className="crosshair" aria-hidden>
                ⌖
              </span>{' '}
              Port of Long Beach <span> / </span> Illustrative view
            </figcaption>
          </figure>
        </section>
        <section id="comparison" aria-labelledby="case-heading">
          <div className="sectionhead">
            <div>
              <p className="kicker">SETTLEMENT REVIEW</p>
              <h2 id="case-heading">Case comparison</h2>
            </div>
            <a
              className="block"
              href={explorer + '/block/' + run.verifiedAtBlock}
              target="_blank"
              rel="noreferrer"
            >
              <i /> Settled at block <b>{displayBlock(run.verifiedAtBlock)}</b>{' '}
              ↗
            </a>
          </div>
          <p className="intro">
            Each job closed by joint cancellation. The €0.12 base fee applied to
            all three, and all replies met the 15-minute window. The bonus turns
            on the evidence available at lock.
          </p>
          <div className="cards">
            {run.cases.map((job, index) => (
              <CaseCard key={job.id} job={job} index={index} proof={caseProofs[index]} />
            ))}
          </div>
        </section>
        <EvidenceReview initialReport={proof} />
        <section
          id="receipts"
          className="receipts"
          aria-labelledby="receipt-heading"
        >
          <div className="sectionhead">
            <div>
              <p className="kicker">PUBLIC CHAIN RECORD</p>
              <h2 id="receipt-heading">Transaction receipts</h2>
            </div>
            <a
              className="contract"
              href={deployment.explorer}
              target="_blank"
              rel="noreferrer"
            >
              View contract <span aria-hidden>↗</span>
            </a>
          </div>
          <div className="txlist">
            {transactions.map((tx, i) => (
              <a
                className="tx"
                href={tx.explorer}
                target="_blank"
                rel="noreferrer"
                key={tx.hash}
              >
                <div>
                  <span className="txnum">{i === 0 ? '01' : '02'}</span>
                  <b>
                    {i === 0 ? 'Register, lock & reply' : 'Backfill & settle'}
                  </b>
                </div>
                <span className="txblock">Block {displayBlock(tx.block)}</span>
                <code>{short(tx.hash)}</code>
                <span className="txlink">BaseScan ↗</span>
              </a>
            ))}
          </div>
          <div className="proof">
            <p>
              Amounts above come from the contract at the settlement block.
              Verify the recorded bonus and total payable for each job.
            </p>
            <Verify />
          </div>
        </section>
        <section
          id="signers"
          className="signers"
          aria-labelledby="signer-heading"
        >
          <div className="sectionhead">
            <div>
              <p className="kicker">SIGNATURE DIRECTORY</p>
              <h2 id="signer-heading">Who signed what</h2>
            </div>
          </div>
          <p className="intro">
            Five EIP-712 roles sign the business records. One classroom operator
            controls the demo keys, including the gate and terminal keys. Only
            the gate attests to a truck’s arrival.
          </p>
          <div className="rolelist">
            {roleKeys.map((role) => (
              <div className="role" key={role}>
                <b>{roles[role].label}</b>
                <span>{roles[role].job}</span>
                <External
                  href={
                    explorer +
                    '/address/' +
                    deployment.verifiedRoleAddresses[role]
                  }
                >
                  {short(deployment.verifiedRoleAddresses[role])}
                </External>
              </div>
            ))}
          </div>
          <p className="relay">
            The{' '}
            <External href={explorer + '/address/' + run.gasPayer}>
              gas-paying wallet
            </External>{' '}
            submitted both batches through{' '}
            <External href={explorer + '/address/' + run.immediateRelayer}>
              Multicall3
            </External>
            . Euro amounts are month-end payables. Bank payment happens
            off-chain.
          </p>
        </section>
      </main>
      <footer>
        <div className="wrap footer">
          <div>
            <b>QuayProof</b>
            <span>FINTECH 564</span>
          </div>
          <External href={buildCommit && /^[a-f0-9]{40}$/i.test(buildCommit) ? `${source}/commit/${buildCommit}` : source}>
            {buildCommit && /^[a-f0-9]{40}$/i.test(buildCommit) ? `Source commit ${buildCommit.slice(0, 8)}` : 'GitHub repository'}
          </External>
        </div>
        <div className="wrap credit">
          Port photograph by{' '}
          <a href="https://commons.wikimedia.org/wiki/File:Port_of_Long_Beach_(49531439316).jpg">
            formulanone
          </a>{' '}
          · cropped and resized under{' '}
          <a href="https://creativecommons.org/licenses/by-sa/2.0/">
            CC BY-SA 2.0
          </a>
          .
        </div>
      </footer>
    </>
  );
}
