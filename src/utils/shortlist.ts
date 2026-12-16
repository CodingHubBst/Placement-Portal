import * as XLSX from 'xlsx';
import type { Student } from '../types';

/** One candidate, as written in the company's sheet. Missing values are empty. */
export interface ShortlistRow {
  /** Row number in the sheet, counted from 1. */
  row: number;
  /** UPES SAP ID, if the sheet has such a column. */
  sap: string;
  /** The company's own ID, such as an application number. */
  id: string;
  name: string;
  email: string;
  phone: string;
  branch: string;
}

export type ShortlistField = 'sap' | 'id' | 'name' | 'lastName' | 'email' | 'phone' | 'branch';

export interface Shortlist {
  sheetName: string;
  headerRow: number;
  /** Column of each field found, counted from 1, with the heading it was found under. */
  columns: Partial<Record<ShortlistField, { column: number; heading: string }>>;
  rows: ShortlistRow[];
}

const OTHER_PEOPLE = /\b(father|mother|parent|guardian|company|college|university|institute|school|file|user|drive|poc|spoc)\b/;
const NOT_ID = /\b(e ?mail|mail|phone|mobile|contact|name|date|status|link|time)\b/;

/** Best match first. A serial number (S No, Sr. No.) is deliberately not an ID: every sheet has a "1". */
const HEADINGS: Record<ShortlistField, { patterns: RegExp[]; not?: RegExp }> = {
  sap: { patterns: [/\bsap\b/], not: NOT_ID },
  id: {
    patterns: [
      /\b(application|applicant|candidate|registration|reg|enrol?l?ment|student|admission)\b.*\b(id|no|number|code)\b/,
      /\b(roll|urn|registration|enrol?l?ment|application|applicant)\b/,
      /\bid\b/,
    ],
    not: new RegExp(`${NOT_ID.source}|\\bsap\\b`),
  },
  name: {
    patterns: [
      /^(student|candidate|applicant|participant|full)( s)?( full)? name$/,
      /^name\b/,
      /\b(student|candidate|applicant|full|first)\b.*\bname\b/,
      /\bname\b/,
      /^(student|candidate|applicant)s?$/,
    ],
    not: OTHER_PEOPLE,
  },
  lastName: { patterns: [/^(last name|surname)$/] },
  email: { patterns: [/\be ?mail\b/, /\bmail\b/], not: OTHER_PEOPLE },
  phone: { patterns: [/\b(phone|mobile|whatsapp|cell)\b/, /\bcontact\b/], not: OTHER_PEOPLE },
  branch: { patterns: [/\b(branch|department|dept|stream|speciali[sz]ation|discipline)\b/, /\b(course|program|programme)\b/] },
};

/** "ApplicationNo." and "Application  No" both become "application no". */
export const normaliseHeading = (heading: unknown) =>
  String(heading ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function findColumns(cells: unknown[]) {
  const headings = cells.map(normaliseHeading);
  const found: Partial<Record<ShortlistField, number>> = {};
  for (const [field, { patterns, not }] of Object.entries(HEADINGS) as [ShortlistField, (typeof HEADINGS)['id']][]) {
    for (const pattern of patterns) {
      const index = headings.findIndex((h) => pattern.test(h) && !not?.test(h));
      if (index >= 0) {
        found[field] = index;
        break;
      }
    }
  }
  return found;
}

const text = (value: unknown) => String(value ?? '').trim();

/** Finds the candidates in an Excel or CSV file. Returns null if no sheet has a usable heading row. */
export function readShortlist(file: Uint8Array): Shortlist | null {
  const workbook = XLSX.read(file, { type: 'array' });
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet['!ref']) continue;
    const start = XLSX.utils.decode_range(sheet['!ref']).s;
    const cells: unknown[][] = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', blankrows: true });

    // Titles and notes often come first, so take the row near the top with the most known headings.
    let best = { index: -1, found: {} as ReturnType<typeof findColumns>, score: 0 };
    cells.slice(0, 20).forEach((row, index) => {
      const found = findColumns(row);
      const score = new Set(Object.values(found)).size;
      const usable = found.sap !== undefined || found.email !== undefined || found.name !== undefined;
      if (usable && score > best.score) best = { index, found, score };
    });
    if (best.index < 0) continue;

    const rows: ShortlistRow[] = [];
    cells.slice(best.index + 1).forEach((row, i) => {
      const get = (field: ShortlistField) => (best.found[field] === undefined ? '' : text(row[best.found[field]]));
      const candidate = {
        row: start.r + best.index + 1 + i + 1,
        sap: get('sap'),
        id: get('id'),
        name: [get('name'), get('lastName')].filter(Boolean).join(' '),
        email: get('email'),
        phone: get('phone'),
        branch: get('branch'),
      };
      if (candidate.name || candidate.email || candidate.sap || candidate.id) rows.push(candidate);
    });
    if (rows.length === 0) continue;

    const columns: Shortlist['columns'] = {};
    for (const [field, index] of Object.entries(best.found) as [ShortlistField, number][]) {
      columns[field] = { column: start.c + index + 1, heading: text(cells[best.index][index]) };
    }
    return { sheetName, headerRow: start.r + best.index + 1, columns, rows };
  }
  return null;
}

const lower = (value: string | undefined) => (value ?? '').trim().toLowerCase();
const digits = (value: string | undefined) => (value ?? '').replace(/\D/g, '').slice(-10);

/**
 * Finds a row's person in a list. A shared name or ID is not enough when the email addresses differ:
 * treating two people as one would leave one of them without an attendance link.
 */
export function personFinder<T extends { sapId: string; email?: string; phone?: string }>(people: T[], nameOf: (person: T) => string) {
  const by = (key: (person: T) => string) => {
    const map = new Map<string, T>();
    for (const person of people) {
      const k = key(person);
      if (k && !map.has(k)) map.set(k, person);
    }
    return map;
  };
  const byId = by((p) => lower(p.sapId));
  const byEmail = by((p) => lower(p.email));
  const byPhone = by((p) => (digits(p.phone).length === 10 ? digits(p.phone) : ''));
  const byName = by((p) => lower(nameOf(p)));

  return (row: Pick<ShortlistRow, 'sap' | 'id' | 'name' | 'email' | 'phone'>): T | undefined => {
    if (row.sap && byId.has(lower(row.sap))) return byId.get(lower(row.sap));
    if (row.email) return byEmail.get(lower(row.email));
    if (row.sap) return undefined;
    if (row.id) return byId.get(lower(row.id));
    return byPhone.get(digits(row.phone)) ?? byName.get(lower(row.name));
  };
}

const isSapId = (id: string) => /^\d{9}$/.test(id);

/** Gives every row its student record, making new ones where needed. Rows for the same person share one. */
export function matchStudents(rows: ShortlistRow[], students: Student[]) {
  const find = personFinder(students, (s) => s.name);
  const added: Student[] = [];
  const repaired = new Map<string, Student>();
  const seen = new Map<string, { row: ShortlistRow; student: Student }>();
  const usedIds = new Set<string>();

  for (const row of rows) {
    const person = lower(row.email) || lower(row.sap) || lower(row.id) || `${lower(row.name)}|${digits(row.phone)}`;
    if (seen.has(person)) continue;

    const known = find(row);
    let sapId = row.sap || (known && isSapId(known.sapId) ? known.sapId : '') || row.id || known?.sapId || row.email || `${row.name} (row ${row.row})`;
    // The same ID twice for different people: fall back to something that tells them apart.
    if (usedIds.has(sapId)) sapId = row.email || `${sapId} (row ${row.row})`;
    usedIds.add(sapId);

    const details = {
      sapId,
      name: row.name || known?.name || sapId,
      email: row.email || known?.email || '',
      phone: row.phone || known?.phone || 'N/A',
      branch: row.branch || known?.branch || 'N/A',
    };
    let student: Student;
    if (known) {
      student = { ...known, ...details };
      // Earlier versions could save a serial number as the ID and a number as the name.
      if (/^\d+$/.test(known.name) && !isSapId(known.sapId)) repaired.set(known.id, student);
    } else {
      student = {
        id: `st-${crypto.randomUUID()}`, ...details, batchYear: 2026, cgpa: 8.0, activeBacklogs: 0, historicalBacklogs: 0,
        tenthPercent: 85.0, twelfthPercent: 85.0, status: 'ELIGIBLE',
      };
      added.push(student);
    }
    seen.set(person, { row, student });
  }
  return { listed: [...seen.values()], added, repaired };
}
