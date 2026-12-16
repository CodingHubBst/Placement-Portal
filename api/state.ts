import { requireRole, type Role } from '../server/auth.js';
import { BadRequest } from '../server/db.js';
import { handler, json, readBody } from '../server/http.js';
import { networkOf } from '../server/network.js';
import { applyOperations, readState, type Operation } from '../server/store.js';

/** Returns what the role may see, or 204 when the caller's `since` version is still current. */
export const GET = handler(async (request) => {
  const params = new URL(request.url, 'http://localhost').searchParams;
  const role = params.get('role') as Role;
  const user = await requireRole(request, role);
  const state = await readState(role, user.sapId, params.get('since') ?? undefined);
  return state ? json(state) : new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
});

/** Applies a list of operations in one transaction. */
export const POST = handler(async (request) => {
  const body = await readBody(request);
  const user = await requireRole(request, body.role);
  if (!Array.isArray(body.operations)) throw new BadRequest('Expected { operations: [] }');
  await applyOperations(body.operations as Operation[], user, body.role as Role, networkOf(request));
  return json({ ok: true });
});
