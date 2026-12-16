import React, { useState } from 'react';
import { usePortal } from '../../context/PortalContext';
import { ArrowLeft, QrCode, Search, CheckCircle2, Upload, Link, FileSpreadsheet, Pencil, Plus, Trash2 } from 'lucide-react';
import { RoundQRControlModal } from '../modals/RoundQRControlModal';
import { ExcelUploadModal } from '../modals/ExcelUploadModal';
import { RoundModal } from '../modals/RoundModal';
import { LiveBadge, RoundBlocks } from '../RoundBlocks';
import { DutyPanel, RoundInfoPanel } from '../RoundDutyPanel';
import { Student } from '../../types';
import { exportAnnotatedAttendanceExcel, generateCandidateAttendanceLink } from '../../utils/excelUtils';

export const AttendanceView: React.FC = () => {
  const {
    rounds, roundStudents, companies, manualAttendanceOverride, uploadShortlistForRound, deleteRound, setActiveTab,
  } = usePortal();
  const [chosenRoundId, setSelectedRoundId] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  
  // Modals state
  const [showQRModal, setShowQRModal] = useState(false);
  const [roundModal, setRoundModal] = useState<'add' | 'edit' | null>(null);
  const [showExcelUpload, setShowExcelUpload] = useState(false);
  const [copiedLinkId, setCopiedLinkId] = useState<string | null>(null);

  // Override modal state
  const [overrideTarget, setOverrideTarget] = useState<{ sapId: string; name: string } | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideStatus, setOverrideStatus] = useState<'PRESENT' | 'ABSENT'>('PRESENT');

  const selectedRound = rounds.find((r) => r.id === chosenRoundId);
  const selectedRoundId = selectedRound?.id ?? '';
  const currentRoundStudents = roundStudents.filter((rs) => rs.roundId === selectedRoundId);

  const filteredStudents = currentRoundStudents.filter((st) => {
    return (
      st.studentName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      st.sapId.includes(searchTerm)
    );
  });

  const presentCount = currentRoundStudents.filter(
    (s) => s.attendanceStatus === 'PRESENT' || s.attendanceStatus === 'MANUALLY_MARKED'
  ).length;

  const handleApplyOverride = () => {
    if (!overrideTarget) return;
    manualAttendanceOverride(selectedRoundId, overrideTarget.sapId, overrideStatus, overrideReason.trim());
    setOverrideTarget(null);
    setOverrideReason('');
  };

  const handleDeleteRound = () => {
    if (!selectedRound) return;
    if (window.confirm(`Delete ${selectedRound.companyName}, ${selectedRound.name}? Its attendance is permanently deleted, and SPRs get their turn back if it has not happened yet.`)) {
      deleteRound(selectedRound.id);
      setSelectedRoundId(null);
    }
  };

  const handleCopyRosterLink = (studentSapId: string) => {
    const scanUrl = generateCandidateAttendanceLink(
      currentRoundStudents.find((s) => s.sapId === studentSapId)?.scanToken
    );
    navigator.clipboard.writeText(scanUrl);
    setCopiedLinkId(studentSapId);
    setTimeout(() => setCopiedLinkId(null), 2000);
  };

  return (
    <div className="space-y-8 select-none pb-12">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-2">
          {selectedRound && (
            <button onClick={() => { setSelectedRoundId(null); setSearchTerm(''); }} className="inline-flex items-center gap-1 text-xs font-bold text-slate-600 cursor-pointer">
              <ArrowLeft className="w-4 h-4" /> All rounds
            </button>
          )}
          <div className="flex items-center gap-3">
            <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">{selectedRound ? `${selectedRound.companyName}, ${selectedRound.name}` : 'Attendance'}</h2>
            {rounds.length > 0 && <LiveBadge />}
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-3">
          {!selectedRound && companies.length > 0 && (
            <button
              onClick={() => setRoundModal('add')}
              className="inline-flex items-center space-x-2 bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-extrabold px-4 py-2.5 rounded-xl cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add round</span>
            </button>
          )}
          {selectedRound && (
            <>
              <button
                onClick={() => setShowExcelUpload(true)}
                className="inline-flex items-center space-x-2 bg-white hover:bg-slate-50 border border-slate-200 text-slate-800 text-xs font-bold px-4 py-2.5 rounded-xl cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                <span>Upload shortlist</span>
              </button>
              <button
                onClick={() => setShowQRModal(true)}
                className="inline-flex items-center space-x-2 bg-[#0B132B] hover:bg-slate-800 text-white text-xs font-bold px-4 py-2.5 rounded-xl cursor-pointer"
              >
                <QrCode className="w-4 h-4 text-amber-400" />
                <span>Show venue QR</span>
              </button>
              <button aria-label="Edit round" onClick={() => setRoundModal('edit')} className="p-2.5 bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 rounded-xl cursor-pointer"><Pencil className="w-4 h-4" /></button>
              <button aria-label="Delete round" onClick={handleDeleteRound} className="p-2.5 bg-white border border-slate-200 text-slate-700 hover:text-rose-600 rounded-xl cursor-pointer"><Trash2 className="w-4 h-4" /></button>
            </>
          )}
        </div>
      </div>

      {companies.length === 0 ? (
        <p className="bg-white rounded-3xl p-6 border border-slate-100 text-sm text-slate-600">
          Add a company with its rounds first. Each round then gets its own attendance block here.{' '}
          <button onClick={() => setActiveTab('companies')} className="font-bold text-amber-700 underline cursor-pointer">Go to Companies</button>
        </p>
      ) : rounds.length === 0 ? (
        <p className="bg-white rounded-3xl p-6 border border-slate-100 text-sm text-slate-600">
          No rounds yet. Choose Add round to create one.
        </p>
      ) : null}

      {!selectedRound && <RoundBlocks onOpen={setSelectedRoundId} />}

      {selectedRound && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="bg-white p-6 rounded-3xl border border-slate-100 shadow-sm">
            <div className="text-sm font-extrabold text-slate-900">Present</div>
            <div className="text-4xl font-extrabold text-slate-900 mt-2">{presentCount} <span className="text-lg text-slate-600">of {currentRoundStudents.length}</span></div>
            <p className="text-xs text-slate-600 mt-2">{currentRoundStudents.length - presentCount} not marked yet</p>
          </div>
          <RoundInfoPanel round={selectedRound} />
          <DutyPanel round={selectedRound} />
        </div>
      )}

      {/* Search Bar & Export Buttons */}
      {selectedRound && <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-6 space-y-4">
        <div className="flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="relative w-full md:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
            <input
              type="text"
              placeholder="Search candidate by name or SAP ID..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-slate-50 text-xs rounded-xl pl-9 pr-4 py-2 border border-slate-200 outline-none"
            />
          </div>

          {/* Download Excel / CSV File Action Buttons */}
          {selectedRound && (
            <div className="flex items-center space-x-3">
              <button
                onClick={() => exportAnnotatedAttendanceExcel(selectedRound.companyName, selectedRound.name, currentRoundStudents, 'xlsx')}
                className="inline-flex items-center space-x-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold px-3 py-2.5 rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-white" />
                <span>Download Attendance Report (.xlsx)</span>
              </button>

              <button
                onClick={() => exportAnnotatedAttendanceExcel(selectedRound.companyName, selectedRound.name, currentRoundStudents, 'csv')}
                className="inline-flex items-center space-x-2 bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold px-3.5 py-2.5 rounded-xl shadow-xs transition-all active:scale-95 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4 text-amber-400" />
                <span>Export CSV (.csv)</span>
              </button>
            </div>
          )}
        </div>

        {/* Live Attendance Student List */}
        <div className="overflow-x-auto">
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
              {filteredStudents.map((st) => {
                const isPresent = st.attendanceStatus === 'PRESENT' || st.attendanceStatus === 'MANUALLY_MARKED';

                return (
                  <tr key={st.sapId} className="hover:bg-slate-50/80 transition-colors">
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
                        onClick={() => handleCopyRosterLink(st.sapId)}
                        className="inline-flex items-center space-x-1 text-[11px] font-bold text-slate-600 hover:text-amber-600 bg-slate-100 hover:bg-amber-50 px-2.5 py-1 rounded-lg border border-slate-200 transition-colors cursor-pointer"
                      >
                        {copiedLinkId === st.sapId ? (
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
                        onClick={() => {
                          setOverrideTarget({ sapId: st.sapId, name: st.studentName });
                          setOverrideStatus(isPresent ? 'ABSENT' : 'PRESENT');
                          setOverrideReason('');
                        }}
                        className="text-xs font-bold text-amber-600 hover:text-amber-800 bg-amber-50 px-3 py-1.5 rounded-xl border border-amber-200 cursor-pointer"
                      >
                        Manual Override
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {currentRoundStudents.length === 0 && <p className="p-4 text-sm text-slate-500">No candidates yet. Upload the shortlist for this round.</p>}
        </div>
      </div>}

      {/* Manual Override Reason Dialog */}
      {overrideTarget && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4 border border-slate-100">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-extrabold text-slate-900">
                Manual Attendance Override
              </h3>
              <button onClick={() => setOverrideTarget(null)} className="text-slate-400 font-bold">✕</button>
            </div>

            <p className="text-xs text-slate-500">
              Manually marking attendance for <strong className="text-slate-900">{overrideTarget.name} ({overrideTarget.sapId})</strong>. The change is saved in the log under your name.
            </p>

            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Status</label>
                <select
                  value={overrideStatus}
                  onChange={(e) => setOverrideStatus(e.target.value as any)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 font-bold"
                >
                  <option value="PRESENT">Mark PRESENT</option>
                  <option value="ABSENT">Mark ABSENT</option>
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Reason (optional)</label>
                <textarea
                  rows={3}
                  placeholder="e.g. Student network connectivity issue at venue; verified SAP ID card physically."
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 outline-none"
                />
              </div>

              <div className="pt-2 flex justify-end space-x-3">
                <button onClick={() => setOverrideTarget(null)} className="px-4 py-2 font-bold text-slate-600">
                  Cancel
                </button>
                <button
                  onClick={handleApplyOverride}
                  className="px-5 py-2 bg-[#0B132B] text-white font-bold rounded-xl"
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* QR Control Display Modal */}
      <RoundQRControlModal round={showQRModal ? selectedRound ?? null : null} onClose={() => setShowQRModal(false)} />

      {roundModal && (
        <RoundModal
          round={roundModal === 'edit' ? selectedRound : undefined}
          onClose={() => setRoundModal(null)}
          onSaved={(roundId) => {
            setSelectedRoundId(roundId);
            setRoundModal(null);
          }}
        />
      )}

      {/* Upload Shortlist Excel Modal */}
      <ExcelUploadModal
        isOpen={showExcelUpload}
        onClose={() => setShowExcelUpload(false)}
        onShortlistValidated={(validStudents: Student[]) => {
          if (selectedRound) {
            // Download the list with everyone's attendance link, ready to send out.
            const roster = uploadShortlistForRound(selectedRound.id, validStudents);
            exportAnnotatedAttendanceExcel(selectedRound.companyName, selectedRound.name, roster, 'xlsx');
          }
          setShowExcelUpload(false);
        }}
      />

    </div>
  );
};
