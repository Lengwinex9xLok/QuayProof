#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectBundle } from './evidence/collect.mjs';
import { EvidenceError, json } from './evidence/schema.mjs';
import { verifyBundle } from './evidence/verify.mjs';

const help = `QuayProof independent evidence verifier (read only)
  node scripts/verify-evidence.mjs --rpc <HTTP(S)-URL> [--export <bundle.json>] [--report <report.json>] [--json]
  node scripts/verify-evidence.mjs --bundle <bundle.json> [--report <report.json>] [--json]
  --timeout-ms <100..60000>  Per-RPC timeout; default 15000. No automatic provider switch.

Exit codes: 0 verified, 1 usage/output error, 2 data/signature/rule mismatch,
            3 missing evidence, 4 RPC unavailable/unsupported historical query.
Offline success means package consistency, not a fresh blockchain observation.
No wallet, signing keys, Vercel endpoint or new transaction is used.
`;

export async function runCli(args, { stdout = s => process.stdout.write(s), stderr = s => process.stderr.write(s) } = {}) {
  try {
    const options = {};
    for (let i = 0; i < args.length; i++) {
      const key = args[i];
      if (key === '--help') { stdout(help); return 0; }
      if (key === '--json') { options.json = true; continue; }
      if (!['--rpc', '--bundle', '--export', '--report', '--timeout-ms'].includes(key) || options[key] !== undefined
        || !args[i + 1] || args[i + 1].startsWith('--')) throw new EvidenceError('usage', 'arguments', `unknown, repeated or incomplete option: ${key}`);
      options[key] = args[++i];
    }
    if (Boolean(options['--rpc']) === Boolean(options['--bundle'])) throw new EvidenceError('usage', 'arguments', 'choose exactly one of --rpc or --bundle');
    const timeout = Number(options['--timeout-ms'] ?? 15000);
    if (!Number.isInteger(timeout) || timeout < 100 || timeout > 60000) throw new EvidenceError('usage', 'timeout', 'expected 100..60000 milliseconds');
    if (options['--bundle'] && options['--export']) throw new EvidenceError('usage', 'arguments', '--export is for a fresh RPC collection');
    const outputs = [options['--export'], options['--report']].filter(Boolean).map(p => resolve(p));
    if (new Set(outputs).size !== outputs.length || outputs.includes(resolve(options['--bundle'] ?? '.'))) throw new EvidenceError('usage', 'output.path', 'input, evidence and report paths must be distinct');
    let bundle;
    if (options['--rpc']) bundle = await collectBundle(options['--rpc'], { timeout });
    else {
      let content;
      try { content = await readFile(options['--bundle'], 'utf8'); }
      catch { throw new EvidenceError('missing', 'bundle.file', 'cannot read the evidence package'); }
      try { bundle = JSON.parse(content); }
      catch { throw new EvidenceError('mismatch', 'bundle.json', 'malformed JSON evidence package'); }
    }
    const report = { ...(await verifyBundle(bundle)), mode: options['--rpc'] ? 'online' : 'offline',
      provenance: bundle.provenance ?? null };
    if (options['--export']) await writeFile(options['--export'], json(bundle));
    if (options['--report']) await writeFile(options['--report'], json(report));
    if (options.json) stdout(json(report));
    else {
      stdout(`VERIFIED (${report.mode}): ${report.transactionsVerified} transactions, ${report.registeredEventsVerified} registrations, ${report.signaturesVerified} EIP-712 signatures\n`);
      stdout(`Base Sepolia ${report.chainId}; block ${report.settlementBlock} / ${report.settlementBlockHash}\n`);
      stdout('Job / Monthly bonus (euro cents) / Total payable (euro cents)\n');
      for (const job of report.jobs) stdout(`${job.jobId} / ${job.contractRead.monthlyBonusCents} / ${job.contractRead.totalPayableCents}\n`);
      stdout('Physical arrival is NOT verified. ' + (report.mode === 'offline' ? 'Offline: package consistency only; no live RPC or consensus proof.\n' : 'Online: chain data is supplied by your selected RPC; this is not a consensus light client.\n'));
    }
    return 0;
  } catch (error) {
    const known = error instanceof EvidenceError;
    stderr(json({ verified: false, kind: known ? error.kind : 'usage', check: known ? error.check : 'input-or-output',
      message: known ? error.message : 'Unexpected input shape or unable to write an output file.', exitCode: known ? error.exitCode : 1 }));
    return known ? error.exitCode : 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = await runCli(process.argv.slice(2));
}
