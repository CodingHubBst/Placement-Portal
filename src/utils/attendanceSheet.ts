import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import * as XLSX from 'xlsx';
import type { RoundStudent } from '../types';
import { generateCandidateAttendanceLink } from './excelUtils';
import { normaliseHeading, personFinder, readShortlist } from './shortlist';

/** Excel saves CSV files in either of these, without saying which. */
function decodeText(file: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(file);
  } catch {
    return new TextDecoder('windows-1252').decode(file);
  }
}

/** The file as .xlsx, so there is one format to add to. An .xlsx file is returned untouched. */
export function toXlsx(file: Uint8Array): Uint8Array {
  const isZip = file[0] === 0x50 && file[1] === 0x4b;
  if (isZip && unzipSync(file, { filter: (f) => f.name === 'xl/workbook.xml' })['xl/workbook.xml']) return file;
  const isOldExcel = file[0] === 0xd0 && file[1] === 0xcf;
  // `raw` keeps CSV values as written, so an ID like 0012 does not lose its zeros.
  const workbook = isOldExcel ? XLSX.read(file, { type: 'array' }) : XLSX.read(decodeText(file), { type: 'string', raw: true });
  return new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }));
}

const parseXml = (bytes: Uint8Array) => new DOMParser().parseFromString(strFromU8(bytes), 'application/xml');
const all = (node: Document | Element, name: string) => [...node.getElementsByTagNameNS('*', name)];

function sheetPath(files: Record<string, Uint8Array>, sheetName: string) {
  const sheet = all(parseXml(files['xl/workbook.xml']), 'sheet').find((s) => s.getAttribute('name') === sheetName);
  const relId = [...(sheet?.attributes ?? [])].find((a) => a.localName === 'id' && a.namespaceURI)?.value;
  const target = all(parseXml(files['xl/_rels/workbook.xml.rels']), 'Relationship')
    .find((r) => r.getAttribute('Id') === relId)?.getAttribute('Target');
  if (!target) throw new Error('The sheet is missing from the file');
  return target.startsWith('/') ? target.slice(1) : `xl/${target}`;
}

const columnOf = (ref: string) => XLSX.utils.decode_cell(ref).c + 1;

/** Edits cells directly in the sheet's XML, because the Excel library would drop the file's formatting. */
class SheetEditor {
  private rows = new Map<number, { element: Element; cells: Map<number, Element> }>();
  private data: Element;
  private ns: string;
  lastColumn = 0;
  lastRow = 0;

  constructor(private doc: Document) {
    this.ns = doc.documentElement.namespaceURI ?? '';
    this.data = all(doc, 'sheetData')[0];
    if (!this.data) throw new Error('The sheet has no cells');
    let rowNumber = 0;
    for (const element of all(this.data, 'row')) {
      rowNumber = Number(element.getAttribute('r')) || rowNumber + 1;
      const cells = new Map<number, Element>();
      let column = 0;
      for (const cell of all(element, 'c')) {
        const ref = cell.getAttribute('r');
        column = ref ? columnOf(ref) : column + 1;
        cells.set(column, cell);
        // Formatting often continues past the last value, so only cells with content count.
        if (cell.childElementCount > 0) {
          this.lastColumn = Math.max(this.lastColumn, column);
          this.lastRow = Math.max(this.lastRow, rowNumber);
        }
      }
      this.rows.set(rowNumber, { element, cells });
    }
  }

  private create(name: string) {
    const { prefix } = this.doc.documentElement;
    return this.doc.createElementNS(this.ns, prefix ? `${prefix}:${name}` : name);
  }

  private row(number: number) {
    let row = this.rows.get(number);
    if (!row) {
      const element = this.create('row');
      element.setAttribute('r', String(number));
      const next = [...this.rows].filter(([n]) => n > number).sort(([a], [b]) => a - b)[0];
      this.data.insertBefore(element, next?.[1].element ?? null);
      row = { element, cells: new Map() };
      this.rows.set(number, row);
    }
    return row;
  }

  /** A new cell looks like the one in `styleColumn` of the same row. */
  set(rowNumber: number, column: number, value: string, styleColumn: number) {
    const { element, cells } = this.row(rowNumber);
    element.removeAttribute('spans'); // only a hint, and now out of date
    let cell = cells.get(column);
    if (!cell) {
      cell = this.create('c');
      const next = [...cells].filter(([c]) => c > column).sort(([a], [b]) => a - b)[0];
      element.insertBefore(cell, next?.[1] ?? null);
      cells.set(column, cell);
    }
    const style = cells.get(styleColumn)?.getAttribute('s');
    if (style && !cell.hasAttribute('s')) cell.setAttribute('s', style);
    cell.setAttribute('r', XLSX.utils.encode_cell({ r: rowNumber - 1, c: column - 1 }));
    cell.replaceChildren();
    cell.removeAttribute('t');
    if (!value) return;
    cell.setAttribute('t', 'inlineStr');
    const holder = this.create('is');
    const textElement = this.create('t');
    textElement.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    textElement.textContent = value;
    holder.append(textElement);
    cell.append(holder);
  }

  setWidth(column: number, width: number) {
    let cols = all(this.doc, 'cols')[0];
    if (!cols) {
      cols = this.create('cols');
      this.data.parentNode!.insertBefore(cols, this.data);
    }
    // These have to stay in order and not overlap.
    if (all(cols, 'col').some((c) => Number(c.getAttribute('max')) >= column)) return;
    const col = this.create('col');
    for (const [name, v] of Object.entries({ min: column, max: column, width, customWidth: 1 })) col.setAttribute(name, String(v));
    cols.append(col);
  }

  toBytes(lastRow: number, lastColumn: number) {
    const dimension = all(this.doc, 'dimension')[0];
    if (dimension) {
      const { s, e } = XLSX.utils.decode_range(dimension.getAttribute('ref') ?? 'A1');
      dimension.setAttribute('ref', XLSX.utils.encode_range({ s, e: { r: Math.max(e.r, lastRow - 1), c: Math.max(e.c, lastColumn - 1) } }));
    }
    const xml = new XMLSerializer().serializeToString(this.doc);
    return strToU8(xml.startsWith('<?xml') ? xml : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${xml}`);
  }
}

const isPresent = (rs: RoundStudent) => rs.attendanceStatus === 'PRESENT' || rs.attendanceStatus === 'MANUALLY_MARKED';

const ADDED_COLUMNS = [
  { heading: 'Attendance', existing: /^attendance( status)?$/, width: 14 },
  { heading: 'Attendance Time', existing: /^attendance (marked )?time$/, width: 17 },
  { heading: 'Attendance Link', existing: /^attendance link$/, width: 75 },
];

/**
 * The company's own sheet with attendance and links written in. Columns it already has for these
 * are filled in; others are added on the right. Nothing else in the file changes.
 * `withStatus` is off for the copy made at upload, before anyone has attended.
 */
export function addAttendance(file: Uint8Array, roster: RoundStudent[], withStatus: boolean): Uint8Array {
  const shortlist = readShortlist(file);
  if (!shortlist) throw new Error('No candidates found in the original sheet');
  const files = unzipSync(file);
  const path = sheetPath(files, shortlist.sheetName);
  const sheet = new SheetEditor(parseXml(files[path]));
  const styleColumn = sheet.lastColumn;
  const { headerRow } = shortlist;

  const headings = (XLSX.utils.sheet_to_json(
    XLSX.read(file, { type: 'array', sheets: shortlist.sheetName }).Sheets[shortlist.sheetName],
    { header: 1, defval: '', range: { s: { r: headerRow - 1, c: 0 }, e: { r: headerRow - 1, c: sheet.lastColumn - 1 } } }
  )[0] ?? []) as unknown[];
  let lastColumn = sheet.lastColumn;
  const [statusColumn, timeColumn, linkColumn] = ADDED_COLUMNS.map(({ heading, existing, width }) => {
    const index = headings.findIndex((h) => existing.test(normaliseHeading(h)));
    if (index >= 0) return index + 1;
    lastColumn += 1;
    sheet.set(headerRow, lastColumn, heading, styleColumn);
    sheet.setWidth(lastColumn, width);
    return lastColumn;
  });

  const fill = (row: number, rs: RoundStudent | undefined) => {
    if (withStatus && rs) {
      sheet.set(row, statusColumn, isPresent(rs) ? 'PRESENT' : 'ABSENT', styleColumn);
      sheet.set(row, timeColumn, (isPresent(rs) && rs.attendanceTime) || '', styleColumn);
    } else if (!withStatus) {
      // Keep the new columns' borders in line with the rest, without touching the company's own.
      for (const column of [statusColumn, timeColumn]) if (column > styleColumn) sheet.set(row, column, '', styleColumn);
    }
    sheet.set(row, linkColumn, generateCandidateAttendanceLink(rs?.scanToken), styleColumn);
  };

  const find = personFinder(roster, (rs) => rs.studentName);
  const onSheet = new Set<RoundStudent>();
  for (const row of shortlist.rows) {
    const rs = find(row);
    if (rs) onSheet.add(rs);
    fill(row.row, rs);
  }

  // People added to the round by hand go below the list.
  let lastRow = sheet.lastRow;
  const { sap, id, name, email, phone, branch } = shortlist.columns;
  for (const rs of roster) {
    if (onSheet.has(rs)) continue;
    lastRow += 1;
    const values = [[sap ?? id, rs.sapId], [name, rs.studentName], [email, rs.email], [phone, rs.phone], [branch, rs.branch]] as const;
    for (const [column, value] of values) if (column && value) sheet.set(lastRow, column.column, value, column.column);
    fill(lastRow, rs);
  }

  files[path] = sheet.toBytes(lastRow, lastColumn);
  return zipSync(files);
}

/** The same table as plain text, for programs that cannot open Excel files. */
export function toCsv(file: Uint8Array): Uint8Array {
  const sheetName = readShortlist(file)?.sheetName;
  const workbook = XLSX.read(file, { type: 'array' });
  // The mark at the start makes Excel show names with accents correctly.
  return strToU8(`﻿${XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName ?? workbook.SheetNames[0]])}`);
}

export function download(data: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>]));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
