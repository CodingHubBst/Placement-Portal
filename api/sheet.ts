import { requireRole } from '../server/auth.js';
import { handler, json, readBody } from '../server/http.js';
import { readSheet, saveSheet } from '../server/sheets.js';

/** The original shortlist file of a round. It holds contact details, so officers only. */
export const GET = handler(async (request) => {
  await requireRole(request, 'PLACEMENT_OFFICER');
  return json({ sheet: await readSheet(new URL(request.url, 'http://localhost').searchParams.get('roundId')) });
});

export const POST = handler(async (request) => {
  await requireRole(request, 'PLACEMENT_OFFICER');
  const body = await readBody(request);
  await saveSheet(body.roundId, body.fileName, body.data);
  return json({ ok: true });
});
