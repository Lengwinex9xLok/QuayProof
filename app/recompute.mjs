// Dynamic import keeps cryptographic replay out of the initial interaction bundle.
// The downloaded material, rather than a server's verdict, is verified here.
export async function recomputeInBrowser(fetcher = fetch) {
  let response;
  try {
    response = await fetcher('/api/evidence/package', { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  } catch {
    throw Object.assign(new Error('Could not download the evidence package.'), { kind: 'unavailable', check: 'download.network' });
  }
  if (!response.ok) throw Object.assign(new Error('Could not download the evidence package.'), {
    kind: response.status === 404 ? 'missing' : 'unavailable', check: `download.http.${response.status}`,
  });
  let bundle;
  try { bundle = await response.json(); }
  catch (error) {
    if (error instanceof SyntaxError) throw Object.assign(new Error('The evidence package is not valid JSON.'), { kind: 'mismatch', check: 'download.json' });
    throw Object.assign(new Error('The evidence download was interrupted.'), { kind: 'unavailable', check: 'download.body' });
  }
  const { verifyBundle } = await import('../scripts/evidence/verify.mjs');
  const report = await verifyBundle(bundle);
  return JSON.parse(JSON.stringify(report, (_, v) => typeof v === 'bigint' ? v.toString() : v));
}

export function recomputeFailureMessage(failure) {
  const reason = failure?.kind === 'mismatch' ? 'Evidence mismatch' : failure?.kind === 'missing'
    ? 'Required evidence is missing' : 'Browser recomputation could not complete';
  return `${reason}${failure?.check ? ` (${failure.check})` : ''}. Showing the archived reference; this attempt did not pass.`;
}
