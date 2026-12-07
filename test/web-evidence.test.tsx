import React from 'react';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve, join, sep } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { encodeFunctionResult } from 'viem';
import EvidenceReview from '../app/evidence-review';
import { CaseSelection } from '../app/case-selection';
import Home from '../app/page';
import { archivedReport } from '../app/archived-proof';
import { GET } from '../app/api/evidence/package/route';
import { recomputeInBrowser, recomputeFailureMessage } from '../app/recompute.mjs';
import { abi } from '../scripts/evidence/schema.mjs';
import { verifyBundle } from '../scripts/evidence/verify.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = JSON.parse(await readFile(join(root, 'test/fixtures/base-sepolia.evidence.json'), 'utf8'));
const report = await archivedReport();
const markup = renderToStaticMarkup(<CaseSelection><EvidenceReview initialReport={report} /></CaseSelection>);
const text = markup.replace(/<[^>]+>/g, '');
const tempRoot = resolve(root, 'tmp');
await mkdir(tempRoot, { recursive: true });
const temp = await mkdtemp(join(tempRoot, 'web-proof-test-'));
after(async () => {
  assert.ok(resolve(temp).startsWith(tempRoot + sep));
  await rm(temp, { recursive: true, force: true });
});

test('page starts with an archived reference and makes no claim that browser/RPC verification has run', () => {
  assert.match(text, /Archived reference.*Browser recomputation has not run yet/);
  assert.doesNotMatch(text, /Browser recomputation passed/);
  assert.match(text, /does not verify physical arrival/);
  assert.match(text, /not a consensus proof/);
  assert.match(text, /archived package against bundled checkpoints, without a live chain query/);
  assert.match(text, /server-side check is separate from browser recomputation/);
});
test('all three jobs expose lock references and amount comparisons from the replay result', () => {
  assert.deepEqual(report.jobs.map(j => [j.monthlyBonusCents, j.totalPayableCents]), [['3', '15'], ['0', '12'], ['3', '15']]);
  assert.equal((markup.match(/class="job-proof"/g) ?? []).length, 3);
  assert.equal((text.match(/Terminal-signed evidenceId/g) ?? []).length, 3);
  assert.equal((text.match(/Frozen lockedEvidence/g) ?? []).length, 3);
  assert.match(text, /12 \+ 0 = 12 euro cents/);
  assert.equal((text.match(/12 \+ 3 = 15 euro cents/g) ?? []).length, 2);
  assert.equal((text.match(/Rule replay/g) ?? []).length, 3);
  assert.equal((text.match(/Contract read/g) ?? []).length, 3);
  for (const job of report.jobs) assert.ok(text.includes(job.jobId) && text.includes(job.lockedEvidence));
  for (const tx of fixture.transactions) assert.ok(text.includes(tx.transaction.hash));
});
test('the case overview and detailed evidence share the same verified historical amounts', async () => {
  const page = renderToStaticMarkup(await Home());
  assert.equal((page.match(/<strong>€0\.03<\/strong>/g) ?? []).length, 2);
  assert.equal((page.match(/<strong>€0\.00<\/strong>/g) ?? []).length, 1);
  assert.equal((page.match(/<b>€0\.15<\/b>/g) ?? []).length, 2);
  assert.equal((page.match(/<b>€0\.12<\/b>/g) ?? []).length, 1);
  assert.ok(page.includes('Evidence review'));
});
test('late successful registration is visible after the zero-evidence lock and cannot acquire a bonus', () => {
  assert.match(text, /Arrival registration #31 · after lock #17/);
  assert.match(text, /No arrival was referenced by this lock. Later registration does not change it/);
  assert.equal(report.jobs[1].monthlyBonusCents, '0');
  assert.equal(report.jobs[1].arrivals[0].referencedAtLock, false);
  assert.match(text, /Gate-claimed arrival time/);
  assert.match(text, /Actual registration block time/);
});
test('the flow starts at the on-chain step with the late-registration case and its two signed records', () => {
  const flow = markup.split('aria-labelledby="flow-heading"')[1].split('</section>')[0];
  assert.equal((flow.match(/aria-controls="flow-reading"/g) ?? []).length, 4);
  assert.match(flow, /class="cargo cargo-chain"[^>]*aria-pressed="true"/);
  assert.ok(flow.includes(`value="${report.jobs[1].jobId}" selected=""`));
  assert.match(flow, /Bonus: 0 euro cents/);
  assert.deepEqual([...flow.matchAll(/href="#registration-(\d+)"/g)].map(m => m[1]), ['17', '31']);
});
test('each case links to its own bonus decision and both decisive signed registrations', async () => {
  const page = renderToStaticMarkup(await Home());
  const cases = [
    { sequences: ['7', '8'], bonus: '3' },
    { sequences: ['17', '31'], bonus: '0' },
    { sequences: ['26', '27'], bonus: '3' },
  ];
  for (const [index, { sequences, bonus }] of cases.entries()) {
    const decisionId = `decision-${report.jobs[index].jobId}`;
    assert.ok(page.includes(`href="#${decisionId}"`));
    const jobMarkup = markup.split(`id="proof-case-${index + 1}"`)[1].split('class="job-proof"')[0];
    const decision = jobMarkup.split(`id="${decisionId}"`)[1].split('</p>')[0];
    assert.ok(decision.includes(`Bonus: ${bonus} euro cents.`));
    assert.match(decision, /All replies met the 15-minute limit/);
    assert.deepEqual([...decision.matchAll(/href="#registration-(\d+)"/g)].map(m => m[1]), sequences);
    for (const seq of sequences) {
      const signed = report.signedEvents.find(event => !event.retry && event.sequence === seq)!;
      const body = jobMarkup.split(`id="registration-${seq}"`)[1].split('</details>')[0];
      assert.ok(body.includes(signed.signatures[0].signature));
    }
  }
});
test('all recovered signature bytes, co-signers and decoded messages are available inside expandable event proofs', () => {
  for (const [lock, expected] of [['8', '7'], ['17', null], ['27', '26']]) {
    const firstLine = markup.split(`id="registration-${lock}"`)[1].split('</p>')[0];
    assert.match(firstLine, /Gate record cited at lock:/);
    if (expected) assert.ok(firstLine.includes(`href="#registration-${expected}"`));
    else assert.match(firstLine, /None$/);
  }
  assert.equal((markup.match(/class="event-proof"/g) ?? []).length, 33);
  assert.equal((text.match(/Signature bytes/g) ?? []).length, 36);
  for (const event of report.signedEvents) {
    assert.ok(text.includes(event.digest));
    for (const signature of event.signatures) {
      assert.ok(text.includes(signature.signature));
      assert.ok(text.includes(signature.recovered));
    }
  }
  assert.equal((text.match(/Joint cancellation: 2 valid role signatures/g) ?? []).length, 3);
  assert.equal((text.match(/Decoded signed fields/g) ?? []).length, 33);
  assert.match(text, /#7/);
  assert.match(text, /#31/);
});
test('the SLA display uses explicit platform receipt times in UTC, for initial assignment and reassignment', () => {
  assert.equal((text.match(/Initial assignment · 30 \/ 900 seconds/g) ?? []).length, 3);
  assert.equal((text.match(/Reassignment 1 · 60 \/ 900 seconds/g) ?? []).length, 3);
  assert.match(text, /2026-11-21 09:00:00 UTC/);
  assert.match(text, /2026-11-21 09:01:00 UTC/);
});
test('download endpoint returns the complete raw evidence file with attachment headers, not a verdict-only report', async () => {
  const response = GET();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-disposition') ?? '', /attachment; filename="quayproof-base-sepolia-evidence.json"/);
  assert.match(response.headers.get('content-type') ?? '', /application\/json/);
  const body = await response.text();
  assert.equal(body, await readFile(join(root, 'test/fixtures/base-sepolia.evidence.json'), 'utf8'));
  const bundle = JSON.parse(body);
  assert.ok(bundle.transactions[0].transaction.input.length > 1000);
  assert.equal((await verifyBundle(bundle)).signaturesVerified, 36);
  const path = join(temp, 'downloaded-evidence.json');
  await writeFile(path, body);
  const cli = spawnSync(process.execPath, ['scripts/verify-evidence.mjs', '--bundle', path, '--json'], { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout).jobs.map((j: { monthlyBonusCents: string }) => j.monthlyBonusCents), ['3', '0', '3']);
});
test('browser path recomputes the raw package locally with the shared CLI core', async () => {
  const requests: string[] = [];
  const result = await recomputeInBrowser(async (url: Parameters<typeof fetch>[0]) => { requests.push(String(url)); return GET(); });
  assert.deepEqual(requests, ['/api/evidence/package']);
  assert.deepEqual(result, report);
});
test('a forged amount in the download fails local replay even if a server also supplies a successful verdict', async () => {
  const bundle = structuredClone(fixture);
  bundle.verified = true;
  const read = bundle.reads.find((r: { functionName: string; args: string[] }) => r.functionName === 'monthlyBonusCents' && r.args[0] === report.jobs[1].jobId);
  read.data = encodeFunctionResult({ abi, functionName: 'monthlyBonusCents', result: 3n });
  await assert.rejects(recomputeInBrowser(async () => Response.json(bundle)), (error: unknown) => {
    const e = error as { kind: string; check: string };
    assert.equal(e.kind, 'mismatch');
    assert.match(e.check, /^reads.monthlyBonusCents/);
    assert.match(recomputeFailureMessage(e), /Evidence mismatch/);
    assert.match(recomputeFailureMessage(e), /this attempt did not pass/);
    return true;
  });
});
test('missing files, broken downloads and malformed JSON have distinct failure messages without stale success', async () => {
  const cases = [
    { fetcher: async () => new Response('', { status: 404 }), kind: 'missing', label: 'Required evidence is missing' },
    { fetcher: async () => new Response('', { status: 503 }), kind: 'unavailable', label: 'could not complete' },
    { fetcher: async () => { throw Error('network down'); }, kind: 'unavailable', label: 'could not complete' },
    { fetcher: async () => new Response('broken JSON'), kind: 'mismatch', label: 'Evidence mismatch' },
    { fetcher: async () => new Response(new ReadableStream({ start(controller) { controller.error(new TypeError('transfer interrupted')); } })), kind: 'unavailable', label: 'could not complete' },
  ];
  for (const c of cases) await assert.rejects(recomputeInBrowser(c.fetcher), (error: unknown) => {
    const e = error as { kind: string };
    assert.equal(e.kind, c.kind);
    assert.ok(recomputeFailureMessage(e).includes(c.label));
    assert.match(recomputeFailureMessage(e), /Showing the archived reference/);
    assert.doesNotMatch(recomputeFailureMessage(e), /recomputation passed/);
    return true;
  });
});
test('Vercel upload rules include the browser verifier and evidence, while excluding wallet and coordinator files', () => {
  const isIgnored = (path: string) => spawnSync('git', ['-c', 'core.excludesFile=.vercelignore', 'check-ignore', '--no-index', path], { cwd: root, encoding: 'utf8', windowsHide: true }).status;
  for (const path of ['scripts/evidence/schema.mjs', 'scripts/evidence/verify.mjs', 'scripts/evidence/replay.mjs', 'scripts/evidence/abi.json', 'scripts/evidence/checkpoint.json', 'test/fixtures/base-sepolia.evidence.json']) assert.equal(isIgnored(path), 1, path);
  for (const path of ['.local/example-wallet.json', '.env.local', 'scripts/run-three-cases.mjs', 'scripts/evidence/collect.mjs', 'test/evidence.test.mjs']) assert.equal(isIgnored(path), 0, path);
});
