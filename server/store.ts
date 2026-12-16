import postgres from 'postgres';
import { TABLES, TABLE_NAMES, toColumn, type TableName, type TableSpec } from './tables.js';

type Sql = postgres.Sql | postgres.TransactionSql;
type Row = Record<string, unknown>;

export class BadRequest extends Error {}

let client: postgres.Sql | undefined;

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

const db = () => (client ??= connect());

const AUDIT_LOG_LIMIT = 200;

export async function readState(since?: string, sql: Sql = db()) {
  const [meta] = await sql`select version::text from portal_meta where id = 1`;
  if (since && since === meta.version) return null;

  // The version is read first: a write landing in between only causes one extra refresh.
  const entries = await Promise.all(
    TABLE_NAMES.map(async (name) => {
      const spec: TableSpec = TABLES[name];
      const fields = Object.keys(spec.fields);
      const rows = await sql`
        select ${sql(fields.map(toColumn))} from ${sql(spec.table)}
        order by seq desc ${name === 'auditLogs' ? sql`limit ${AUDIT_LOG_LIMIT}` : sql``}`;
      const records = rows.map((row) => {
        const record: Row = {};
        for (const f of fields) {
          const v = row[toColumn(f)];
          if (v !== null) record[f] = v;
        }
        return record;
      });
      return [name, records] as const;
    })
  );
  return { version: meta.version as string, data: Object.fromEntries(entries) };
}

function encode(sql: Sql, spec: TableSpec, field: string, value: unknown) {
  if (!Object.hasOwn(spec.fields, field)) throw new BadRequest(`Unknown field: ${field}`);
  if (value === undefined || value === null) return null;
  if (spec.fields[field] === 'json') return sql.json(value as postgres.JSONValue);
  if (typeof value === 'object') throw new BadRequest(`Invalid value for ${field}`);
  return value as string | number | boolean;
}

function toDbRow(sql: Sql, spec: TableSpec, record: Row) {
  for (const f of Object.keys(record)) {
    if (!Object.hasOwn(spec.fields, f)) throw new BadRequest(`Unknown field: ${f}`);
  }
  return Object.fromEntries(
    Object.keys(spec.fields).map((f) => [toColumn(f), encode(sql, spec, f, record[f])])
  );
}

function keyMatch(sql: Sql, spec: TableSpec, key: unknown) {
  if (!Array.isArray(key) || key.length !== spec.key.length || key.some((k) => typeof k !== 'string')) {
    throw new BadRequest('Invalid record key');
  }
  return spec.key
    .map((f, i) => sql`${sql(toColumn(f))} = ${key[i]}`)
    .reduce((a, b) => sql`${a} and ${b}`);
}

export async function insertRows(sql: Sql, name: TableName, rows: Row[]) {
  const spec: TableSpec = TABLES[name];
  const columns = Object.keys(spec.fields).map(toColumn);
  const unique = new Map(rows.map((r) => [JSON.stringify(spec.key.map((k) => r[k])), r]));
  // Lists are shown newest-first, so insert bottom-up to keep the order the user saw.
  const ordered = [...unique.values()].reverse();

  for (let i = 0; i < ordered.length; i += 500) {
    const batch = ordered.slice(i, i + 500).map((row) => toDbRow(sql, spec, row));
    const updates = columns
      .map((c) => sql`${sql(c)} = excluded.${sql(c)}`)
      .reduce((a, b) => sql`${a}, ${b}`);
    // Upsert, so a request retried after a dropped connection is harmless.
    await sql`
      insert into ${sql(spec.table)} ${sql(batch as never, columns as never)}
      on conflict (${sql(spec.key.map(toColumn))}) do update set ${updates}`;
  }
}

export interface TableChange {
  insert?: Row[];
  update?: { key: string[]; changes: Row }[];
  delete?: string[][];
}

export type Operation =
  | { type: 'changes'; tables: Partial<Record<TableName, TableChange>> }
  | { type: 'attendance'; record: Row };

async function applyChanges(sql: Sql, tables: Partial<Record<TableName, TableChange>>) {
  for (const name of Object.keys(tables)) {
    if (!Object.hasOwn(TABLES, name)) throw new BadRequest(`Unknown table: ${name}`);
  }
  for (const name of TABLE_NAMES) {
    const change = tables[name];
    if (!change) continue;
    const spec: TableSpec = TABLES[name];
    for (const key of change.delete ?? []) {
      await sql`delete from ${sql(spec.table)} where ${keyMatch(sql, spec, key)}`;
    }
    if (change.insert?.length) await insertRows(sql, name, change.insert);
    for (const { key, changes } of change.update ?? []) {
      const set = Object.fromEntries(
        Object.entries(changes).map(([f, v]) => [toColumn(f), encode(sql, spec, f, v)])
      );
      if (Object.keys(set).length === 0) continue;
      await sql`update ${sql(spec.table)} set ${sql(set as never)} where ${keyMatch(sql, spec, key)}`;
    }
  }
}

/** Marks a candidate present and counts them once, however many devices submit the same scan. */
async function applyAttendance(sql: Sql, record: Row) {
  const { roundId, sapId } = record;
  if (typeof roundId !== 'string' || typeof sapId !== 'string' || !roundId || !sapId) {
    throw new BadRequest('A round and SAP ID are required');
  }
  const [round] = await sql`select 1 from rounds where id = ${roundId}`;
  if (!round) throw new BadRequest('This round no longer exists');

  const row = toDbRow(sql, TABLES.roundStudents, record);
  const marked = await sql`
    insert into round_students as rs ${sql(row as never)}
    on conflict (round_id, sap_id) do update set
      attendance_status = excluded.attendance_status,
      attendance_time = excluded.attendance_time,
      marked_by = excluded.marked_by
    where rs.attendance_status not in ('PRESENT', 'MANUALLY_MARKED')
    returning 1`;
  if (marked.length > 0) {
    await sql`update rounds set attended_count = attended_count + 1 where id = ${roundId}`;
  }
}

export async function applyOperations(operations: Operation[], sql: postgres.Sql = db()) {
  await sql.begin(async (tx) => {
    // Taking this row first also serialises writers, so saves never interleave.
    await tx`update portal_meta set version = version + 1 where id = 1`;
    for (const op of operations) {
      if (op?.type === 'changes' && op.tables && typeof op.tables === 'object') await applyChanges(tx, op.tables);
      else if (op?.type === 'attendance' && op.record && typeof op.record === 'object') await applyAttendance(tx, op.record);
      else throw new BadRequest('Unknown operation');
    }
  });
}
