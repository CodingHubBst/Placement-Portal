import { randomUUID } from 'node:crypto';
import type postgres from 'postgres';
import type { Role, User } from './auth.js';
import { BadRequest, db, type Sql } from './db.js';
import { TABLES, TABLE_NAMES, toColumn, type TableName, type TableSpec } from './tables.js';

type Row = Record<string, unknown>;

const AUDIT_LOG_LIMIT = 200;

interface Visible {
  where: postgres.PendingQuery<postgres.Row[]>;
  /** Fields this role must not receive. */
  hide?: string[];
}

/** What each role may read. Tables not listed come back empty; officers see everything. */
function visibleTo(sql: Sql, role: Role, sapId: string | null): Partial<Record<TableName, Visible>> | null {
  if (role === 'PLACEMENT_OFFICER') return null;
  if (role === 'SPR') {
    const myRounds = sql`(select round_id from duty_assignments where spr_id in (select id from sprs where sap_id = ${sapId}))`;
    return {
      sprs: { where: sql`sap_id = ${sapId}` },
      sprCycles: { where: sql`true` },
      dutyAssignments: { where: sql`spr_id in (select id from sprs where sap_id = ${sapId})` },
      rounds: { where: sql`id in ${myRounds}`, hide: ['qrToken'] },
      roundStudents: { where: sql`round_id in ${myRounds}`, hide: ['scanToken', 'email', 'phone'] },
    };
  }
  return {
    students: { where: sql`sap_id = ${sapId}` },
    offers: { where: sql`sap_id = ${sapId}` },
    // Without qrToken: a student has to be at the venue to scan it.
    rounds: {
      where: sql`id in (select round_id from round_students where sap_id = ${sapId})`,
      hide: ['qrToken', 'assignedSprIds'],
    },
    roundStudents: { where: sql`sap_id = ${sapId}`, hide: ['markedBy'] },
  };
}

export async function readState(role: Role, sapId: string | null, since?: string, sql: Sql = db()) {
  const [meta] = await sql`select version::text from portal_meta where id = 1`;
  if (since && since === meta.version) return null;

  const visible = visibleTo(sql, role, sapId);
  // The version is read first: a write landing in between only causes one extra refresh.
  const entries = await Promise.all(
    TABLE_NAMES.map(async (name) => {
      const spec: TableSpec = TABLES[name];
      const scope = visible?.[name];
      if (visible && !scope) return [name, []] as const;

      const fields = Object.keys(spec.fields).filter((f) => !scope?.hide?.includes(f));
      const rows = await sql`
        select ${sql(fields.map(toColumn))} from ${sql(spec.table)}
        ${scope ? sql`where ${scope.where}` : sql``}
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
  | { type: 'attendance'; record: Row }
  | { type: 'acceptOffer'; offerId: string };

async function writeLog(sql: Sql, user: Pick<User, 'name'>, role: Role, action: string, details: string) {
  await insertRows(sql, 'auditLogs', [{
    id: `log-${randomUUID()}`,
    timestamp: new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }),
    actorName: user.name,
    actorRole: role,
    action,
    details,
  }]);
}

/** Officers only. */
async function applyChanges(sql: Sql, tables: Partial<Record<TableName, TableChange>>, user: User) {
  for (const name of Object.keys(tables)) {
    if (!Object.hasOwn(TABLES, name)) throw new BadRequest(`Unknown table: ${name}`);
  }
  for (const name of TABLE_NAMES) {
    const change = tables[name];
    if (!change) continue;
    const spec: TableSpec = TABLES[name];

    if (name === 'auditLogs') {
      // The log can only be added to, and always under the signed-in person's name.
      if (change.update?.length || change.delete?.length) throw new BadRequest('The audit log cannot be changed');
      const rows = (change.insert ?? []).map((r) => ({ ...r, actorName: user.name, actorRole: 'PLACEMENT_OFFICER' }));
      for (const row of rows) {
        const dbRow = toDbRow(sql, spec, row);
        await sql`insert into audit_logs ${sql(dbRow as never)} on conflict (id) do nothing`;
      }
      continue;
    }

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

const timeNow = () =>
  new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/** Marks someone on the shortlist present. Returns false if they already were. */
async function markPresent(sql: Sql, roundId: string, sapId: string, method: string) {
  const marked = await sql`
    update round_students set attendance_status = 'PRESENT', attendance_time = ${timeNow()}, marked_by = ${method}
    where round_id = ${roundId} and sap_id = ${sapId} and attendance_status not in ('PRESENT', 'MANUALLY_MARKED')
    returning 1`;
  if (marked.length > 0) await sql`update rounds set attended_count = attended_count + 1 where id = ${roundId}`;
  return marked.length > 0;
}

async function applyAttendance(sql: Sql, record: Row, user: User, role: Role) {
  const { roundId, sapId } = record;
  if (typeof roundId !== 'string' || typeof sapId !== 'string' || !roundId || !sapId) {
    throw new BadRequest('A round and SAP ID are required');
  }
  const [round] = await sql`select 1 from rounds where id = ${roundId}`;
  if (!round) throw new BadRequest('This round no longer exists');

  if (role === 'SPR') {
    const [duty] = await sql`
      select 1 from duty_assignments d join sprs s on s.id = d.spr_id
      where d.round_id = ${roundId} and s.sap_id = ${user.sapId}`;
    if (!duty) throw new BadRequest('You are not on duty for this round');
    const [listed] = await sql`select student_name from round_students where round_id = ${roundId} and sap_id = ${sapId}`;
    if (!listed) throw new BadRequest('This SAP ID is not on the shortlist');
    if (await markPresent(sql, roundId, sapId, `SPR: ${user.name}`)) {
      await writeLog(sql, user, role, 'ATTENDANCE_MARKED', `Attendance marked for ${listed.student_name} (${sapId}).`);
    }
    return;
  }

  // Officers may also add someone who was not on the shortlist.
  const row = toDbRow(sql, TABLES.roundStudents, { ...record, attendanceStatus: 'PENDING' });
  await sql`insert into round_students ${sql(row as never)} on conflict (round_id, sap_id) do nothing`;
  await markPresent(sql, roundId, sapId, typeof record.markedBy === 'string' ? record.markedBy : 'OFFICER');
}

async function acceptOffer(sql: Sql, offerId: unknown, user: User, role: Role) {
  if (typeof offerId !== 'string') throw new BadRequest('Unknown offer');
  const [offer] = await sql`
    update offers set status = 'ACCEPTED'
    where id = ${offerId} and sap_id = ${user.sapId} and status = 'PENDING' returning *`;
  if (!offer) {
    const [done] = await sql`select 1 from offers where id = ${offerId} and sap_id = ${user.sapId} and status = 'ACCEPTED'`;
    if (done) return; // a retried request
    throw new BadRequest('This offer is no longer available');
  }
  await sql`
    update students set status = 'PLACED', placed_tier = ${offer.tier}, placed_company_id = ${offer.company_id},
      placed_company_name = ${offer.company_name}, placed_ctc = ${offer.ctc}
    where sap_id = ${user.sapId}`;
  await writeLog(sql, user, role, 'OFFER_ACCEPTED',
    `Student ${offer.student_name} accepted offer from ${offer.company_name} (${offer.ctc} LPA).`);
}

export async function applyOperations(operations: Operation[], user: User, role: Role) {
  await db().begin(async (tx) => {
    // Taking this row first also serialises writers, so saves never interleave.
    await tx`update portal_meta set version = version + 1 where id = 1`;
    for (const op of operations) {
      if (op?.type === 'changes' && role === 'PLACEMENT_OFFICER' && op.tables && typeof op.tables === 'object') {
        await applyChanges(tx, op.tables, user);
      } else if (op?.type === 'attendance' && role !== 'STUDENT' && op.record && typeof op.record === 'object') {
        await applyAttendance(tx, op.record, user, role);
      } else if (op?.type === 'acceptOffer' && role === 'STUDENT') {
        await acceptOffer(tx, op.offerId, user, role);
      } else {
        throw new BadRequest('This action is not allowed');
      }
    }
  });
}

async function findScan(sql: Sql, token: unknown) {
  const [row] = typeof token === 'string' && token.length >= 20
    ? await sql`
        select rs.round_id, rs.sap_id, rs.student_name, rs.attendance_status, r.qr_token, r.company_name, r.name as round_name
        from round_students rs join rounds r on r.id = rs.round_id where rs.scan_token = ${token}`
    : [];
  if (!row) throw new BadRequest('This attendance link is not valid');
  return row;
}

const scanView = (row: postgres.Row) => ({
  studentName: row.student_name,
  sapId: row.sap_id,
  companyName: row.company_name,
  roundName: row.round_name,
  present: ['PRESENT', 'MANUALLY_MARKED'].includes(row.attendance_status),
});

export async function readScan(token: unknown) {
  return scanView(await findScan(db(), token));
}

/** The private link says who the student is; the venue QR code shows they are in the room. */
export async function submitScan(token: unknown, qr: unknown) {
  return db().begin(async (tx) => {
    const row = await findScan(tx, token);
    if (typeof qr !== 'string' || qr !== row.qr_token) {
      throw new BadRequest('That is not the QR code for this round');
    }
    if (await markPresent(tx, row.round_id, row.sap_id, 'QR_SCAN')) {
      await writeLog(tx, { name: row.student_name }, 'STUDENT', 'ATTENDANCE_MARKED',
        `Attendance marked for ${row.student_name} (${row.sap_id}) via QR scan.`);
      await tx`update portal_meta set version = version + 1 where id = 1`;
    }
    return { ...scanView(row), present: true };
  });
}
