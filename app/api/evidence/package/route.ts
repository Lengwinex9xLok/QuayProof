import { archivedBundle } from '../../../archived-proof';

export const dynamic = 'force-static';
export function GET() {
  return new Response(JSON.stringify(archivedBundle, null, 2) + '\n', {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': 'attachment; filename="quayproof-base-sepolia-evidence.json"',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
