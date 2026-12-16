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
      // Every SPR can follow all rounds and duties live; candidate lists only where they are on duty.
      sprs: { where: sql`true`, hide: ['email', 'phone', 'studentId'] },
      sprCycles: { where: sql`true` },
      dutyAssignments: { where: sql`true` },
      rounds: { where: sql`true`, hide: ['qrToken'] },
      roundStudents: { where: sql`round_id in ${myRounds}`, hide: ['scanToken', 'email', 'phone'] },
    };
  }
  return {
    // Without qrToken: a student has to be at the venue to scan it.
    rounds: {
      where: sql`id in (select round_id from round_students where sap_id = ${sapId})`,
      hide: ['qrToken', 'assignedSprIds', 'venueLocations', 'allowedNetworks'],
    },
    roundStudents: { where: sql`sap_id = ${sapId}`, hide: ['markedBy', 'blockedNetwork'] },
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
  | { type: 'venueLocation'; roundId: string; venue: string; latitude: number; longitude: number }
  | { type: 'allowNetwork'; roundId: string; sapId?: string };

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

async function requireDuty(sql: Sql, roundId: string, user: User) {
  const [duty] = await sql`
    select 1 from duty_assignments d join sprs s on s.id = d.spr_id
    where d.round_id = ${roundId} and s.sap_id = ${user.sapId}`;
  if (!duty) throw new BadRequest('You are not on duty for this round');
}

const isPoint = (latitude: unknown, longitude: unknown) =>
  Number.isFinite(latitude) && Number.isFinite(longitude) &&
  Math.abs(latitude as number) <= 90 && Math.abs(longitude as number) <= 180;

/** Several venues are stored as one text; src/utils/venues.ts splits it the same way. */
const venuesOf = (venue: string) => venue.split(' | ');

/** The SPR standing at the venue records where it is. */
async function setVenueLocation(sql: Sql, op: Operation & { type: 'venueLocation' }, user: User, role: Role) {
  if (typeof op.roundId !== 'string' || !isPoint(op.latitude, op.longitude)) throw new BadRequest('Invalid location');
  await requireDuty(sql, op.roundId, user);
  const [round] = await sql`select venue, company_name, name from rounds where id = ${op.roundId}`;
  if (!round) throw new BadRequest('This round no longer exists');
  if (!venuesOf(round.venue).includes(op.venue)) throw new BadRequest('This venue was changed. Check the round and try again');
  // Merged in the database, so SPRs at different venues can do this at the same time.
  await sql`
    update rounds set geo_fence_enabled = true,
      venue_locations = coalesce(venue_locations, '{}'::jsonb) || ${sql.json({ [op.venue]: { latitude: op.latitude, longitude: op.longitude } })}
    where id = ${op.roundId}`;
  await writeLog(sql, user, role, 'VENUE_LOCATION_SET', `Set the location of ${op.venue} for ${round.company_name} ${round.name}.`);
}

/**
 * Accepts scans from the connection this request came from, so it has to be sent over the venue's Wi-Fi.
 * With a SAP ID: from the connection that candidate's scan was refused on.
 */
async function allowNetwork(sql: Sql, op: Operation & { type: 'allowNetwork' }, ownNetwork: string | null, user: User, role: Role) {
  const { roundId, sapId } = op;
  if (typeof roundId !== 'string') throw new BadRequest('A round is required');
  if (role === 'SPR') await requireDuty(sql, roundId, user);
  let network = ownNetwork;
  if (sapId !== undefined) {
    if (typeof sapId !== 'string') throw new BadRequest('Invalid SAP ID');
    const [student] = await sql`select blocked_network from round_students where round_id = ${roundId} and sap_id = ${sapId}`;
    network = student?.blocked_network ?? null;
  }
  if (!network) throw new BadRequest('Could not tell which network to allow');
  const [round] = await sql`
    update rounds set allowed_networks = (coalesce(allowed_networks, '[]'::jsonb) - ${network}::text) || ${sql.json([network])}
    where id = ${roundId} returning company_name, name`;
  if (!round) throw new BadRequest('This round no longer exists');
  await writeLog(sql, user, role, 'NETWORK_ALLOWED', `Allowed network ${network} for ${round.company_name} ${round.name}${sapId ? `, used by ${sapId}` : ''}.`);
}

async function applyAttendance(sql: Sql, record: Row, user: User, role: Role) {
  const { roundId, sapId } = record;
  if (typeof roundId !== 'string' || typeof sapId !== 'string' || !roundId || !sapId) {
    throw new BadRequest('A round and SAP ID are required');
  }
  const [round] = await sql`select 1 from rounds where id = ${roundId}`;
  if (!round) throw new BadRequest('This round no longer exists');

  if (role === 'SPR') {
    await requireDuty(sql, roundId, user);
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

export async function applyOperations(operations: Operation[], user: User, role: Role, network: string | null) {
  await db().begin(async (tx) => {
    // Taking this row first also serialises writers, so saves never interleave.
    await tx`update portal_meta set version = version + 1 where id = 1`;
    for (const op of operations) {
      if (op?.type === 'changes' && role === 'PLACEMENT_OFFICER' && op.tables && typeof op.tables === 'object') {
        await applyChanges(tx, op.tables, user);
      } else if (op?.type === 'attendance' && role !== 'STUDENT' && op.record && typeof op.record === 'object') {
        await applyAttendance(tx, op.record, user, role);
      } else if (op?.type === 'venueLocation' && role === 'SPR') {
        await setVenueLocation(tx, op, user, role);
      } else if (op?.type === 'allowNetwork' && role !== 'STUDENT') {
        await allowNetwork(tx, op, network, user, role);
      } else {
        throw new BadRequest('This action is not allowed');
      }
    }
  });
}

async function findScan(sql: Sql, token: unknown) {
  const [row] = typeof token === 'string' && token.length >= 20
    ? await sql`
        select rs.round_id, rs.sap_id, rs.student_name, rs.attendance_status, r.qr_token, r.company_name,
          r.geo_fence_enabled, r.venue, r.venue_locations, r.geo_radius, r.allowed_networks, r.name as round_name
        from round_students rs join rounds r on r.id = rs.round_id where rs.scan_token = ${token}`
    : [];
  if (!row) throw new BadRequest('This attendance link is not valid');
  return row;
}

const DEFAULT_RADIUS_M = 150;
/** Phones indoors are often off by this much, so allow for it, but no more. */
const MAX_ACCURACY_ALLOWANCE_M = 100;

/** The round's venues with their locations. Empty while the check is off or a venue has no location yet. */
function fencedVenues(row: postgres.Row) {
  if (!row.geo_fence_enabled) return [];
  const venues = venuesOf(row.venue).map((name) => ({ name, ...row.venue_locations?.[name] }));
  return venues.every((v) => isPoint(v.latitude, v.longitude)) ? venues : [];
}

export function distanceInMetres(lat1: number, lon1: number, lat2: number, lon2: number) {
  const rad = Math.PI / 180;
  const h = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Throws unless the phone is at the venue. Returns a note for the attendance record. */
function checkLocation(row: postgres.Row, location: unknown) {
  const venues = fencedVenues(row);
  if (venues.length === 0) return 'QR scan';
  const { latitude, longitude, accuracy } = (location ?? {}) as Record<string, number>;
  if (!isPoint(latitude, longitude)) throw new BadRequest('Allow location access to mark attendance for this round');
  const [nearest] = venues
    .map((v) => ({ name: v.name, distance: distanceInMetres(v.latitude, v.longitude, latitude, longitude) }))
    .sort((a, b) => a.distance - b.distance);
  const { distance } = nearest;
  const allowance = Number.isFinite(accuracy) ? Math.min(Math.max(accuracy, 0), MAX_ACCURACY_ALLOWANCE_M) : 0;
  if (distance - allowance > (row.geo_radius ?? DEFAULT_RADIUS_M)) {
    const shown = distance >= 1000 ? `${(distance / 1000).toFixed(1)} km` : `${Math.round(distance)} m`;
    throw new BadRequest(`You are about ${shown} from the venue. Go to the venue and scan again`);
  }
  return `QR scan, ${Math.round(distance)} m from ${nearest.name}`;
}

const isWrongNetwork = (row: postgres.Row, network: string | null) =>
  row.allowed_networks?.length > 0 && !row.allowed_networks.includes(network);

const scanView = (row: postgres.Row, network: string | null) => ({
  studentName: row.student_name,
  sapId: row.sap_id,
  companyName: row.company_name,
  roundName: row.round_name,
  wrongNetwork: isWrongNetwork(row, network),
  network,
  needsLocation: fencedVenues(row).length > 0,
  present: ['PRESENT', 'MANUALLY_MARKED'].includes(row.attendance_status),
});

export async function readScan(token: unknown, network: string | null) {
  return scanView(await findScan(db(), token), network);
}

/** The private link says who the student is; the venue QR code shows they are in the room. */
export async function submitScan(token: unknown, qr: unknown, network: string | null, location?: unknown) {
  const result = await db().begin(async (tx) => {
    const row = await findScan(tx, token);
    if (typeof qr !== 'string' || qr !== row.qr_token) {
      throw new BadRequest('That is not the QR code for this round');
    }
    const view = scanView(row, network);
    if (view.present) return view;

    // Location first, so only people who are at the venue show up as refused.
    const method = checkLocation(row, location);
    if (view.wrongNetwork) {
      const noted = await tx`
        update round_students set blocked_network = ${network}
        where round_id = ${row.round_id} and sap_id = ${row.sap_id} and blocked_network is distinct from ${network}
        returning 1`;
      if (noted.length > 0) await tx`update portal_meta set version = version + 1 where id = 1`;
      return null;
    }
    const note = row.allowed_networks?.length > 0 ? `${method}, on venue Wi-Fi` : method;
    if (await markPresent(tx, row.round_id, row.sap_id, note)) {
      await writeLog(tx, { name: row.student_name }, 'STUDENT', 'ATTENDANCE_MARKED',
        `Attendance marked for ${row.student_name} (${row.sap_id}): ${note}.`);
      await tx`update portal_meta set version = version + 1 where id = 1`;
    }
    return { ...view, present: true };
  });
  // Thrown only now, as an error inside the transaction would undo the note above.
  if (!result) {
    throw new BadRequest('Not marked yet: your phone is on a different network. Ask the SPR or officer to allow it, and keep this page open');
  }
  return result;
}
