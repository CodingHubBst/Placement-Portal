import { BadRequest, db } from './db.js';

/** Vercel accepts requests up to 4.5 MB, and base64 makes a file a third larger. */
const MAX_BASE64 = 4_000_000;

/** The company's own shortlist file, kept so attendance can be written back into it. */
export async function saveSheet(roundId: unknown, fileName: unknown, data: unknown) {
  if (typeof roundId !== 'string' || typeof fileName !== 'string' || typeof data !== 'string' || !data) {
    throw new BadRequest('Expected a round and a file');
  }
  if (data.length > MAX_BASE64) throw new BadRequest('This file is too large to keep. The limit is 3 MB');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new BadRequest('The file could not be read');
  const saved = await db()`
    insert into round_sheets (round_id, file_name, data)
    select id, ${fileName.slice(0, 200)}, decode(${data}, 'base64') from rounds where id = ${roundId}
    on conflict (round_id) do update set file_name = excluded.file_name, data = excluded.data, saved_at = now()
    returning 1`;
  if (saved.length === 0) throw new BadRequest('This round no longer exists');
}

export async function readSheet(roundId: string | null) {
  const [sheet] = await db()`
    select file_name, translate(encode(data, 'base64'), E'\n', '') as data from round_sheets where round_id = ${roundId}`;
  return sheet ? { fileName: sheet.file_name as string, data: sheet.data as string } : null;
}
