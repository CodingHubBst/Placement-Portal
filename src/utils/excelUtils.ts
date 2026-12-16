import * as XLSX from 'xlsx';
import { RoundStudent } from '../types';

/** A candidate's private link. Whoever has it can mark that candidate present by scanning the venue QR. */
export function generateCandidateAttendanceLink(scanToken: string | undefined): string {
  return scanToken ? `${window.location.origin}/#scan=${scanToken}` : '';
}

/** For rounds whose original sheet was not kept. */
export function exportAnnotatedAttendanceExcel(
  companyName: string,
  roundName: string,
  roundStudents: RoundStudent[],
  format: 'xlsx' | 'csv' = 'xlsx'
) {
  const exportData = roundStudents.map((s, index) => {
    return {
      'S.No': index + 1,
      'SAP / Reg ID': s.sapId,
      'Student Name': s.studentName,
      'Branch / Department': s.branch,
      'Email': s.email,
      'Phone': s.phone,
      'Attendance Link': generateCandidateAttendanceLink(s.scanToken),
      'Attendance Status': s.attendanceStatus === 'PRESENT' || s.attendanceStatus === 'MANUALLY_MARKED' ? 'PRESENT' : 'ABSENT',
      'Attendance Marked Time': s.attendanceTime || '--',
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(exportData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, `Attendance Report`);

  const ext = format === 'csv' ? 'csv' : 'xlsx';
  const fileName = `UPES_${companyName.replace(/\s+/g, '_')}_${roundName.replace(/\s+/g, '_')}_Attendance_Report.${ext}`;
  XLSX.writeFile(workbook, fileName, { bookType: ext as any });
}
