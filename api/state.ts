import { applyOperations, BadRequest, readState } from '../server/store.js';

const headers = { 'Cache-Control': 'no-store' };

function failure(error: unknown) {
  if (error instanceof BadRequest) return Response.json({ error: error.message }, { status: 400, headers });
  console.error(error);
  // Class 22/23 = bad values or broken constraints: retrying cannot help.
  const code = (error as { code?: string })?.code ?? '';
  if (/^2[23]/.test(code)) {
    return Response.json({ error: 'The database rejected this change' }, { status: 400, headers });
  }
  return Response.json({ error: 'Database unavailable' }, { status: 503, headers });
}

/** Returns everything, or 204 when the caller's `since` version is still current. */
export async function GET(request: Request) {
  try {
    const since = new URL(request.url, 'http://localhost').searchParams.get('since') ?? undefined;
    const state = await readState(since);
    return state ? Response.json(state, { headers }) : new Response(null, { status: 204, headers });
  } catch (error) {
    return failure(error);
  }
}

/** Applies a list of operations in one transaction. */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null);
    if (!Array.isArray(body?.operations)) throw new BadRequest('Expected { operations: [] }');
    await applyOperations(body.operations);
    return Response.json({ ok: true }, { headers });
  } catch (error) {
    return failure(error);
  }
}
