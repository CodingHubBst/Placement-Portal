import type {
  Student, Company, Drive, Round, RoundStudent, SPR, SPRCycle, SPRDutyAssignment, Offer, AuditLog,
} from '../types';
import { post, request, type SignInRole } from './api';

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
  | { type: 'attendance'; record: RoundStudent }
  | { type: 'venueLocation'; roundId: string; venue: string; latitude: number; longitude: number }
  | { type: 'allowNetwork'; roundId: string; sapId?: string };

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

/** Resolves to null when nothing changed since `since`. */
export async function fetchState(role: SignInRole, since?: string): Promise<PortalSnapshot | null> {
  const params = new URLSearchParams({ role, ...(since && { since }) });
  const response = await request(`/api/state?${params}`);
  return response.status === 204 ? null : response.json();
}

export const sendOperations = (role: SignInRole, operations: Operation[]) =>
  post('/api/state', { role, operations });
