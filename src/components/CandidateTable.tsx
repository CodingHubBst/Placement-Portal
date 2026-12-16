import React, { memo, useState } from 'react';
import { CheckCircle2, Link } from 'lucide-react';
import type { RoundStudent } from '../types';
import { generateCandidateAttendanceLink } from '../utils/excelUtils';

type OnOverride = (student: RoundStudent) => void;

const CandidateRow = memo<{ student: RoundStudent; onOverride: OnOverride }>(({ student: st, onOverride }) => {
  const [copied, setCopied] = useState(false);
  const isPresent = st.attendanceStatus === 'PRESENT' || st.attendanceStatus === 'MANUALLY_MARKED';

  const copyLink = () => {
    navigator.clipboard.writeText(generateCandidateAttendanceLink(st.scanToken));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <tr className="hover:bg-slate-50/80 transition-colors">
      <td className="p-3">
        <div className="font-extrabold text-slate-900">{st.studentName}</div>
        <div className="text-[11px] text-slate-400">{st.email}</div>
      </td>

      <td className="p-3 font-mono font-bold text-slate-700">{st.sapId}</td>

      <td className="p-3 text-slate-600">{st.branch}</td>

      <td className="p-3">
        <span
          className={`px-3 py-1 rounded-full font-bold text-[10px] inline-flex items-center space-x-1 ${
            isPresent
              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              : st.attendanceStatus === 'ABSENT'
                ? 'bg-rose-50 text-rose-700 border border-rose-200'
                : 'bg-amber-50 text-amber-800 border border-amber-200'
          }`}
        >
          <span>{isPresent ? 'Present' : st.attendanceStatus === 'ABSENT' ? 'Absent' : 'Not marked'}</span>
          {st.attendanceTime && (
            <span className="text-[9px] opacity-75">({st.attendanceTime})</span>
          )}
        </span>
        {st.markedBy && <div className="text-xs text-slate-500 mt-1">{st.markedBy}</div>}
      </td>

      {/* Roster Link Column */}
      <td className="p-3">
        <button
          onClick={() => copyLink()}
          className="inline-flex items-center space-x-1 text-[11px] font-bold text-slate-600 hover:text-amber-600 bg-slate-100 hover:bg-amber-50 px-2.5 py-1 rounded-lg border border-slate-200 transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-emerald-700">Copied!</span>
            </>
          ) : (
            <>
              <Link className="w-3.5 h-3.5 text-slate-500" />
              <span>Copy Link</span>
            </>
          )}
        </button>
      </td>

      <td className="p-3 text-right">
        <button
          onClick={() => onOverride(st)}
          className="text-xs font-bold text-amber-600 hover:text-amber-800 bg-amber-50 px-3 py-1.5 rounded-xl border border-amber-200 cursor-pointer"
        >
          Manual Override
        </button>
      </td>
    </tr>
  );
});

/** Memoised: a round can have hundreds of candidates, and redrawing them on every click made the page stall. */
export const CandidateTable = memo<{ students: RoundStudent[]; onOverride: OnOverride }>(({ students, onOverride }) => (
  <table className="w-full text-left text-xs">
    <thead className="bg-slate-50 border-b border-slate-100 text-slate-400 font-extrabold uppercase">
      <tr>
        <th className="p-3">Candidate Details</th>
        <th className="p-3">SAP ID</th>
        <th className="p-3">Branch</th>
        <th className="p-3">Attendance Status</th>
        <th className="p-3">Roster Link</th>
        <th className="p-3 text-right">Manual Override</th>
      </tr>
    </thead>
    <tbody className="divide-y divide-slate-100">
      {students.map((st) => <CandidateRow key={st.sapId} student={st} onOverride={onOverride} />)}
    </tbody>
  </table>
));
