import type {
  Student, Company, Drive, Round, RoundStudent, SPR, SPRCycle, SPRDutyAssignment, Offer, AuditLog,
} from '../types';

/** All shared data, shaped exactly as the API sends it. */
export interface PortalData {
  students: Student[];
  companies: Company[];
  drives: Drive[];
  rounds: Round[];
  roundStudents: RoundStudent[];
  sprs: SPR[];
  sprCycles: (SPRCycle & { key: 'current' })[];
  dutyAssignments: SPRDutyAssignment[];
  offers: Offer[];
  auditLogs: AuditLog[];
}

export interface PortalSnapshot {
  version: string;
  data: PortalData;
}

type Row = Record<string, unknown>;
interface TableChange {
  insert?: Row[];
  update?: { key: string[]; changes: Row }[];
  delete?: string[][];
}
export type Operation =
  | { type: 'changes'; tables: Partial<Record<keyof PortalData, TableChange>> }
  | { type: 'attendance'; record: RoundStudent };

const keyOf = (table: keyof PortalData, row: Row): string[] =>
  table === 'roundStudents'
    ? [String(row.roundId), String(row.sapId)]
    : [String(table === 'sprCycles' ? row.key : row.id)];

const index = (table: keyof PortalData, rows: Row[]) => {
  const map = new Map<string, Row>();
  for (const row of rows) {
    const key = JSON.stringify(keyOf(table, row));
    if (!map.has(key)) map.set(key, row);
  }
  return map;
};

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * Lists what changed between two versions, down to single fields, so two people
 * editing different fields of the same record do not overwrite each other.
 */
export function diff(before: PortalData, after: PortalData): Operation | null {
  const tables: Partial<Record<keyof PortalData, TableChange>> = {};

  for (const table of Object.keys(after) as (keyof PortalData)[]) {
    if (before[table] === after[table]) continue;
    const old = index(table, before[table] as unknown as Row[]);
    const now = index(table, after[table] as unknown as Row[]);
    const change: TableChange = {};

    for (const [id, row] of now) {
      const previous = old.get(id);
      if (!previous) {
        (change.insert ??= []).push(row);
        continue;
      }
      if (previous === row) continue;
      const changes: Row = {};
      for (const field of new Set([...Object.keys(previous), ...Object.keys(row)])) {
        if (!same(previous[field], row[field])) changes[field] = row[field] ?? null;
      }
      if (Object.keys(changes).length) (change.update ??= []).push({ key: JSON.parse(id), changes });
    }
    for (const id of old.keys()) {
      if (!now.has(id)) (change.delete ??= []).push(JSON.parse(id));
    }
    if (Object.keys(change).length) tables[table] = change;
  }
  return Object.keys(tables).length ? { type: 'changes', tables } : null;
}

/** The server rejected a change; sending it again cannot succeed. */
export class RejectedError extends Error {}

async function request(url: string, init?: RequestInit) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
  if (response.ok) return response;
  const body = await response.json().catch(() => null);
  const message = body?.error ?? `Request failed (${response.status})`;
  throw response.status >= 400 && response.status < 500 ? new RejectedError(message) : new Error(message);
}

/** Resolves to null when nothing changed since `since`. */
export async function fetchState(since?: string): Promise<PortalSnapshot | null> {
  const response = await request(`/api/state${since ? `?since=${encodeURIComponent(since)}` : ''}`);
  return response.status === 204 ? null : response.json();
}

export async function sendOperations(operations: Operation[]) {
  await request('/api/state', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operations }),
  });
}
