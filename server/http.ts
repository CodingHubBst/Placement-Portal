import { HttpError } from './auth.js';
import { BadRequest } from './db.js';

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

/** Turns errors into responses, without leaking database details. */
export const handler = (run: (request: Request) => Promise<Response>) => async (request: Request) => {
  try {
    return await run(request);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    if (error instanceof BadRequest) return json({ error: error.message }, 400);
    console.error(error);
    // Class 22/23 = bad values or broken constraints: retrying cannot help.
    const code = String((error as { code?: string })?.code ?? '');
    if (/^2[23]/.test(code)) return json({ error: 'The database rejected this change' }, 400);
    return json({ error: 'Database unavailable' }, 503);
  }
};

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequest('Expected a JSON object');
  return body;
}
