import React from 'react';
import { usePortal } from '../../context/PortalContext';
import { showVenues } from '../../utils/venues';
import { QrCode, Calendar, MapPin } from 'lucide-react';
import { generateCandidateAttendanceLink } from '../../utils/excelUtils';

/** The server only sends the signed-in student's own rounds. */
export const StudentPortalView: React.FC = () => {
  const { user, rounds, roundStudents } = usePortal();

  return (
    <div className="space-y-6 pb-12 max-w-2xl mx-auto">
      <div>
        <h2 className="text-2xl font-extrabold text-slate-900">{user.name}</h2>
        <p className="text-sm text-slate-500">SAP ID: {user.sapId}</p>
      </div>

      <h3 className="text-lg font-extrabold text-slate-900">My rounds</h3>
      {roundStudents.length === 0 && <p className="text-sm text-slate-500">You are not shortlisted for any rounds yet.</p>}
      {roundStudents.map((rs) => {
        const round = rounds.find((r) => r.id === rs.roundId);
        if (!round) return null;
        const isMarked = rs.attendanceStatus === 'PRESENT' || rs.attendanceStatus === 'MANUALLY_MARKED';
        return (
          <div key={rs.roundId} className="p-5 rounded-3xl bg-white border border-slate-100 shadow-sm space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="font-extrabold text-slate-900">{round.companyName}</h4>
                <p className="text-sm text-slate-500">{round.name}</p>
              </div>
              <span className={`text-xs font-bold px-2.5 py-1 rounded-full border whitespace-nowrap ${isMarked ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                {isMarked ? 'Present' : 'Not marked yet'}
              </span>
            </div>
            <div className="text-sm text-slate-600 space-y-1">
              <div className="flex items-center gap-2"><Calendar className="w-4 h-4 text-slate-400" /> {round.date}, {round.startTime} to {round.endTime}</div>
              <div className="flex items-center gap-2"><MapPin className="w-4 h-4 text-slate-400" /> {showVenues(round)}</div>
            </div>
            {!isMarked && rs.scanToken && (
              <a href={generateCandidateAttendanceLink(rs.scanToken)} className="w-full bg-[#0B132B] hover:bg-slate-800 text-white font-bold text-sm py-2.5 rounded-xl inline-flex items-center justify-center gap-2">
                <QrCode className="w-4 h-4 text-amber-400" /> Scan venue QR code
              </a>
            )}
          </div>
        );
      })}
      <p className="text-xs text-slate-500">If your camera does not work, ask the SPR on duty to mark you present.</p>
    </div>
  );
};
