import postgres from 'postgres';

export type Sql = postgres.Sql | postgres.TransactionSql;

/** The request itself is wrong, so sending it again cannot help. */
export class BadRequest extends Error {}

export function connect(url = process.env.POSTGRES_URL || process.env.DATABASE_URL): postgres.Sql {
  if (!url) throw new Error('POSTGRES_URL is not set');
  const { hostname } = new URL(url);
  const local = hostname === 'localhost' || hostname === '127.0.0.1';
  // Supabase's transaction-mode pooler supports neither prepared statements nor several
  // queries in flight on one connection; with pipelining on, replies get lost and requests hang.
  return postgres(url, {
    prepare: false,
    max_pipeline: 1,
    fetch_types: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 15,
    ssl: local ? false : 'require',
    onnotice: () => {},
  });
}

let client: postgres.Sql | undefined;
export const db = () => (client ??= connect());
