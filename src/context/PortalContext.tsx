import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  UserRole,
  Student,
  Company,
  Drive,
  Round,
  RoundStudent,
  SPR,
  SPRCycle,
  SPRDutyAssignment,
  Offer,
  AuditLog,
} from '../types';
import { allocateSPRsForRound } from '../utils/sprAllocationEngine';
import { generateRoundQRToken } from '../utils/qrUtils';
import {
  diff, fetchState, sendOperations,
  type Operation, type PortalData, type PortalSnapshot,
} from '../lib/sync';
import { RejectedError, type SignedInUser } from '../lib/api';

const POLL_INTERVAL_MS = 4000;
const RETRY_DELAY_MS = 3000;

export type SaveStatus = 'saved' | 'saving' | 'retrying';

interface PortalContextType {
  user: SignedInUser;
  currentRole: UserRole;
  setCurrentRole: (role: UserRole) => void;
  signOut: () => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  
  students: Student[];
  companies: Company[];
  drives: Drive[];
  rounds: Round[];
  roundStudents: RoundStudent[];
  sprs: SPR[];
  sprCycle: SPRCycle;
  dutyAssignments: SPRDutyAssignment[];
  offers: Offer[];
  auditLogs: AuditLog[];
  saveStatus: SaveStatus;
  /** Set when the database refused a change and the screen was reset to the saved data. */
  saveError: string | null;

  // Actions
  addCompany: (name: string) => void;
  deleteCompany: (id: string) => void;
  /** Returns the new round's id. */
  createRound: (roundData: Partial<Round>, shortlistedStudents: Student[]) => string;
  /** Returns the round's new roster, including each candidate's attendance link secret. */
  uploadShortlistForRound: (roundId: string, shortlistedStudents: Student[]) => RoundStudent[];
  markAttendance: (roundId: string, sapId: string, method?: string, candidateName?: string) => { success: boolean; message: string };
  manualAttendanceOverride: (roundId: string, sapId: string, status: 'PRESENT' | 'ABSENT', reason: string) => void;
  triggerSprAllocation: (roundId: string, countNeeded: number) => { success: boolean; count: number };
  addSpr: (sprData: { name: string; sapId: string; branch: string; email?: string; phone?: string }) => void;
  deleteSpr: (id: string) => void;
  resolveUnknownSapIds: (newStudents: Student[]) => void;
  regenerateQR: (roundId: string) => void;
}

const PortalContext = createContext<PortalContextType | undefined>(undefined);

interface PortalProviderProps {
  user: SignedInUser;
  role: UserRole;
  onSwitchRole: (role: UserRole) => void;
  onSignOut: () => void;
  children: React.ReactNode;
}

const HOME_TAB: Record<UserRole, string> = {
  PLACEMENT_OFFICER: 'attendance',
  SPR: 'spr-dashboard',
  STUDENT: 'student-dashboard',
};

/** Loads the shared data from the database before showing the portal. */
export const PortalProvider: React.FC<PortalProviderProps> = (props) => {
  const { role } = props;
  const [initial, setInitial] = useState<PortalSnapshot | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const state = await fetchState(role);
        if (active) setInitial(state);
      } catch {
        if (!active) return;
        setFailed(true);
        timer = setTimeout(load, RETRY_DELAY_MS);
      }
    };
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [role]);

  if (!initial) {
    return (
      <div role="status" className="min-h-screen flex items-center justify-center bg-slate-50 p-6 text-center text-sm font-medium text-slate-500">
        {failed ? 'Cannot reach the placement database. Retrying…' : 'Loading placement data…'}
      </div>
    );
  }
  return <LoadedPortalProvider initial={initial} {...props} />;
};

const LoadedPortalProvider: React.FC<PortalProviderProps & { initial: PortalSnapshot }> = ({
  initial,
  user,
  role: currentRole,
  onSwitchRole,
  onSignOut,
  children,
}) => {
  const isOfficer = currentRole === 'PLACEMENT_OFFICER';
  const [activeTab, setActiveTab] = useState<string>(HOME_TAB[currentRole]);

  const [students, setStudents] = useState<Student[]>(initial.data.students);
  const [companies, setCompanies] = useState<Company[]>(initial.data.companies);
  const [drives, setDrives] = useState<Drive[]>(initial.data.drives);
  const [rounds, setRounds] = useState<Round[]>(initial.data.rounds);
  const [roundStudents, setRoundStudents] = useState<RoundStudent[]>(initial.data.roundStudents);
  const [sprs, setSprs] = useState<SPR[]>(initial.data.sprs);
  const [sprCycles, setSprCycles] = useState(initial.data.sprCycles);
  const [dutyAssignments, setDutyAssignments] = useState<SPRDutyAssignment[]>(initial.data.dutyAssignments);
  const [offers, setOffers] = useState<Offer[]>(initial.data.offers);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(initial.data.auditLogs);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);

  const sprCycle: SPRCycle = sprCycles[0];
  const setSprCycle = (update: (prev: SPRCycle) => SPRCycle) =>
    setSprCycles((prev) => [{ ...update(prev[0]), key: 'current' }]);

  // --- Database sync -------------------------------------------------------
  // `synced` is the data as the server will have it once `queue` is sent.
  const synced = useRef<PortalData>(initial.data);
  const version = useRef<string | undefined>(initial.version);
  const queue = useRef<Operation[]>([]);
  const sending = useRef(false);
  const edits = useRef(0);

  const adopt = useCallback((state: PortalSnapshot) => {
    version.current = state.version;
    synced.current = state.data;
    setStudents(state.data.students);
    setCompanies(state.data.companies);
    setDrives(state.data.drives);
    setRounds(state.data.rounds);
    setRoundStudents(state.data.roundStudents);
    setSprs(state.data.sprs);
    setSprCycles(state.data.sprCycles);
    setDutyAssignments(state.data.dutyAssignments);
    setOffers(state.data.offers);
    setAuditLogs(state.data.auditLogs);
  }, []);

  const flush = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    while (queue.current.length > 0) {
      const batch = queue.current;
      queue.current = [];
      try {
        await sendOperations(currentRole, batch);
        setSaveStatus('saving');
      } catch (error) {
        if (error instanceof RejectedError) {
          // Later edits may build on the refused one, so go back to what is really saved.
          setSaveError(error.message);
          const state = await fetchState(currentRole).catch(() => null);
          queue.current = [];
          if (state) adopt(state);
          else version.current = undefined; // the next poll reloads everything
        } else {
          queue.current = [...batch, ...queue.current];
          setSaveStatus('retrying');
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        }
      }
    }
    sending.current = false;
    setSaveStatus('saved');
  }, [adopt, currentRole]);

  const enqueue = useCallback(
    (operation: Operation) => {
      edits.current += 1;
      setSaveError(null);
      setSaveStatus((s) => (s === 'retrying' ? s : 'saving'));
      queue.current.push(operation);
      void flush();
    },
    [flush]
  );

  // Save whatever the actions below changed. Only officers may edit records directly;
  // SPRs and students send specific requests that the server carries out.
  useEffect(() => {
    const current: PortalData = {
      students, companies, drives, rounds, roundStudents, sprs, sprCycles, dutyAssignments, offers, auditLogs,
    };
    const operation = diff(synced.current, current);
    synced.current = current;
    if (operation && isOfficer) enqueue(operation);
  }, [students, companies, drives, rounds, roundStudents, sprs, sprCycles, dutyAssignments, offers, auditLogs, enqueue, isOfficer]);

  // Pick up changes made on other devices.
  useEffect(() => {
    let active = true;
    let polling = false;
    const poll = async () => {
      if (polling || document.hidden || sending.current) return;
      polling = true;
      const editsAtStart = edits.current;
      try {
        const state = await fetchState(currentRole, version.current);
        // Skip if something was edited meanwhile; the next poll will include it.
        if (state && active && !sending.current && edits.current === editsAtStart) adopt(state);
      } catch {
        // Offline for a moment: keep showing the current data and try again.
      } finally {
        polling = false;
      }
    };
    const timer = setInterval(poll, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', poll);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [adopt, currentRole]);

  // Warn before closing the tab with unsaved work.
  useEffect(() => {
    if (saveStatus === 'saved') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveStatus]);

  const addAuditLog = (action: string, details: string) => {
    const newLog: AuditLog = {
      id: `log-${crypto.randomUUID()}`,
      timestamp: new Date().toLocaleString(),
      actorName: user.name,
      actorRole: currentRole,
      action,
      details,
    };
    setAuditLogs((prev) => [newLog, ...prev]);
  };

  const addCompany = (name: string) => {
    // Only the name is kept here; package, eligibility and contacts live in Superset.
    const company: Company = {
      id: `comp-${crypto.randomUUID()}`,
      name,
      logo: name.substring(0, 3).toUpperCase(),
      category: 'CORE',
      industry: '',
      description: '',
      ctcTotal: 0,
      ctcBreakup: { base: 0, variable: 0, joiningBonus: 0 },
      status: 'ACTIVE',
      eligibleStudentsCount: 0,
      activeDrivesCount: 0,
      hrContact: { name: '', email: '', phone: '' },
    };
    setCompanies((prev) => [company, ...prev]);
    addAuditLog('CREATE_COMPANY', `Added company ${name}.`);
  };

  const deleteCompany = (id: string) => {
    const target = companies.find((c) => c.id === id);
    const compName = target ? target.name : id;

    const removedRounds = new Set(rounds.filter((r) => r.companyId === id).map((r) => r.id));

    setCompanies((prev) => prev.filter((c) => c.id !== id));
    setDrives((prev) => prev.filter((d) => d.companyId !== id));
    setRounds((prev) => prev.filter((r) => r.companyId !== id));
    setRoundStudents((prev) => prev.filter((rs) => !removedRounds.has(rs.roundId)));
    setDutyAssignments((prev) => prev.filter((d) => !removedRounds.has(d.roundId)));

    addAuditLog('DELETE_COMPANY', `Deleted company profile and active processes for ${compName}.`);
  };

  const createRound = (roundData: Partial<Round> & { sprsNeeded?: number }, shortlistedStudents: Student[]) => {
    const companyName = roundData.companyName || 'Company';
    const roundName = roundData.name || 'Round';
    const roundId = `rnd-${crypto.randomUUID()}`;
    const driveId = roundData.driveId || '';
    const companyId = roundData.companyId || '';

    const qrResult = generateRoundQRToken(roundId, driveId, companyName, roundName, 60);

    const sprsNeededCount = roundData.sprsNeeded ?? 3;

    // Build base round model
    const mockRoundForAlloc: Round = {
      id: roundId,
      driveId,
      companyId,
      companyName,
      roundNumber: roundData.roundNumber || 1,
      name: roundName,
      type: roundData.type || 'TECHNICAL_INTERVIEW',
      mode: roundData.mode || 'ON_CAMPUS',
      date: roundData.date || new Date().toISOString().split('T')[0],
      startTime: roundData.startTime || '10:00',
      endTime: roundData.endTime || '13:00',
      venue: roundData.venue || 'Block A - Lab 1',
      capacity: roundData.capacity || 50,
      qrToken: qrResult.token,
      qrExpiresAt: qrResult.expiresAtIso,
      geoFenceEnabled: false,
      status: 'SCHEDULED',
      assignedSprIds: [],
      totalShortlisted: shortlistedStudents.length,
      attendedCount: 0,
      absentCount: 0,
    };

    // Run SPR Allocation Engine for exact sprsNeededCount
    const allocResult = allocateSPRsForRound(mockRoundForAlloc, sprsNeededCount, sprs, sprCycle, rounds);
    const allocatedSprIds = allocResult.selectedSprs.map((s) => s.id);

    const newRound: Round = {
      ...mockRoundForAlloc,
      assignedSprIds: allocatedSprIds,
    };

    setRounds((prev) => [newRound, ...prev]);

    // Save assigned SPR state & duty assignments
    if (allocatedSprIds.length > 0) {
      setSprs((prev) =>
        prev.map((s) => {
          const wasSelected = allocatedSprIds.includes(s.id);
          const updatedTotalDuties = wasSelected ? s.totalDuties + 1 : s.totalDuties;
          const updatedUsedInCycle = allocResult.cycleClosed ? false : (wasSelected || s.usedInCurrentCycle);
          return {
            ...s,
            totalDuties: updatedTotalDuties,
            usedInCurrentCycle: updatedUsedInCycle,
          };
        })
      );

      const newDuties: SPRDutyAssignment[] = allocResult.selectedSprs.map((spr) => ({
        id: `duty-${Date.now()}-${spr.id}`,
        roundId,
        sprId: spr.id,
        sprName: spr.name,
        companyName,
        roundName,
        date: newRound.date,
        timeWindow: `${newRound.startTime} - ${newRound.endTime}`,
        venue: newRound.venue,
        role: 'SPR Duty',
        status: 'ASSIGNED',
        assignedAt: new Date().toISOString(),
      }));

      setDutyAssignments((prev) => [...newDuties, ...prev]);

      setSprCycle((prev) => {
        const newUsed = prev.usedSprCount + allocatedSprIds.length;
        const isClosed = allocResult.cycleClosed;
        return {
          ...prev,
          totalSprsInPool: sprs.length,
          usedSprCount: isClosed ? 0 : newUsed,
          id: isClosed ? prev.id + 1 : prev.id,
          status: isClosed ? 'OPEN' : prev.status,
        };
      });
    }

    // Create RoundStudent entries
    const newRoundStudents: RoundStudent[] = shortlistedStudents.map((st, i) => ({
      roundId,
      studentId: st.id,
      sapId: st.sapId,
      studentName: st.name,
      email: st.email,
      phone: st.phone,
      branch: st.branch,
      shortlistStatus: 'SHORTLISTED',
      attendanceStatus: 'PENDING',
      scanToken: crypto.randomUUID(),
      panelNumber: `Panel ${(i % 4) + 1} (Room ${(i % 4) + 101})`,
    }));

    setRoundStudents((prev) => [...newRoundStudents, ...prev]);
    addAuditLog('CREATE_ROUND', `Created ${roundName} for ${companyName} with ${shortlistedStudents.length} shortlisted candidates and ${allocatedSprIds.length} allocated SPRs.`);
    return roundId;
  };

  const uploadShortlistForRound = (roundId: string, shortlistedStudents: Student[]) => {
    const targetRound = rounds.find((r) => r.id === roundId);
    const companyName = targetRound?.companyName || 'Company';

    const newRoundStudents: RoundStudent[] = shortlistedStudents.map((st, i) => {
      // Uploading a list again keeps attendance already taken and links already sent.
      const existing = roundStudents.find((rs) => rs.roundId === roundId && rs.sapId === st.sapId);
      return {
      roundId,
      studentId: st.id,
      sapId: st.sapId,
      studentName: st.name,
      email: st.email,
      phone: st.phone,
      branch: st.branch,
      shortlistStatus: 'SHORTLISTED',
      attendanceStatus: existing?.attendanceStatus ?? 'PENDING',
      attendanceTime: existing?.attendanceTime,
      markedBy: existing?.markedBy,
      scanToken: existing?.scanToken ?? crypto.randomUUID(),
      panelNumber: `Panel ${(i % 4) + 1} (Room ${(i % 4) + 101})`,
      };
    });

    setRoundStudents((prev) => [
      ...newRoundStudents,
      ...prev.filter((rs) => rs.roundId !== roundId),
    ]);

    setRounds((prev) =>
      prev.map((r) =>
        r.id === roundId
          ? {
              ...r,
              totalShortlisted: shortlistedStudents.length,
            }
          : r
      )
    );

    addAuditLog(
      'UPLOAD_SHORTLIST',
      `Uploaded shortlist of ${shortlistedStudents.length} candidates for round ${companyName} ${targetRound?.name || roundId}.`
    );
    return newRoundStudents;
  };

  /**
   * Many phones scan at once, so the server does the counting. The same change is
   * applied to `synced` so it is not also sent as an ordinary edit.
   */
  const recordAttendance = (record: RoundStudent) => {
    const isSame = (rs: RoundStudent) => rs.roundId === record.roundId && rs.sapId === record.sapId;
    const withRecord = (list: RoundStudent[]) =>
      list.some(isSame) ? list.map((rs) => (isSame(rs) ? record : rs)) : [record, ...list];
    const withCount = (list: Round[]) =>
      list.map((r) => (r.id === record.roundId ? { ...r, attendedCount: (r.attendedCount || 0) + 1 } : r));

    synced.current = {
      ...synced.current,
      roundStudents: withRecord(synced.current.roundStudents),
      rounds: withCount(synced.current.rounds),
    };
    setRoundStudents(withRecord);
    setRounds(withCount);
    enqueue({ type: 'attendance', record });
  };

  const markAttendance = (roundId: string, sapId: string, method: string = 'SELF_QR_SCAN', candidateName?: string) => {
    const student = students.find((s) => s.sapId === sapId);
    const listed = roundStudents.find((rs) => rs.sapId === sapId && rs.roundId === roundId);
    const resolvedName = candidateName || student?.name || listed?.studentName || `Candidate ${sapId}`;

    const roundStudentIndex = roundStudents.findIndex(
      (rs) => rs.sapId === sapId && (rs.roundId === roundId || !roundId)
    );

    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    if (roundStudentIndex !== -1) {
      const currentRecord = roundStudents[roundStudentIndex];
      if (currentRecord.attendanceStatus === 'PRESENT' || currentRecord.attendanceStatus === 'MANUALLY_MARKED') {
        return { success: true, message: `Attendance already marked for ${currentRecord.studentName} at ${currentRecord.attendanceTime || 'earlier'}.` };
      }

      recordAttendance({ ...currentRecord, attendanceStatus: 'PRESENT', attendanceTime: nowTime, markedBy: method });
    } else if (!isOfficer) {
      return { success: false, message: `SAP ID ${sapId} is not on the shortlist for this round.` };
    } else {
      // Officers can add a candidate who was not on the shortlist
      recordAttendance({
        roundId: roundId || rounds[0]?.id || 'rnd-1',
        studentId: student?.id || `st-${sapId}`,
        sapId,
        studentName: resolvedName,
        email: student?.email || `${sapId}@stu.upes.ac.in`,
        phone: student?.phone || 'N/A',
        branch: student?.branch || 'B.Tech CSE',
        shortlistStatus: 'SHORTLISTED',
        attendanceStatus: 'PRESENT',
        attendanceTime: nowTime,
        markedBy: method,
        panelNumber: 'Panel 1',
        scanToken: crypto.randomUUID(),
      });
    }

    addAuditLog('ATTENDANCE_MARKED', `Attendance marked for ${resolvedName} (${sapId}) via ${method}.`);
    return { success: true, message: `Attendance verified successfully for ${resolvedName} (${sapId})!` };
  };

  const manualAttendanceOverride = (roundId: string, sapId: string, status: 'PRESENT' | 'ABSENT', reason: string) => {
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    setRoundStudents((prev) =>
      prev.map((rs) =>
        rs.roundId === roundId && rs.sapId === sapId
          ? {
              ...rs,
              attendanceStatus: status === 'PRESENT' ? 'MANUALLY_MARKED' : 'ABSENT',
              attendanceTime: status === 'PRESENT' ? nowTime : undefined,
              markedBy: `MANUAL_OVERRIDE: ${reason}`,
            }
          : rs
      )
    );

    addAuditLog('MANUAL_ATTENDANCE_OVERRIDE', `Manual override set to ${status} for SAP ${sapId}. Reason: ${reason}`);
  };

  const triggerSprAllocation = (roundId: string, countNeeded: number) => {
    const round = rounds.find((r) => r.id === roundId);
    if (!round) return { success: false, count: 0 };

    const notYetAssigned = sprs.filter((s) => !round.assignedSprIds?.includes(s.id));
    const allocation = allocateSPRsForRound(round, countNeeded, notYetAssigned, sprCycle, rounds);

    if (allocation.selectedSprs.length === 0) {
      return { success: false, count: 0 };
    }

    const selectedIds = allocation.selectedSprs.map((s) => s.id);

    // Update round assigned SPRs
    setRounds((prev) =>
      prev.map((r) => (r.id === roundId ? { ...r, assignedSprIds: [...r.assignedSprIds, ...selectedIds] } : r))
    );

    // Update SPR used flags and duty counts
    setSprs((prev) =>
      prev.map((s) => {
        const wasSelected = selectedIds.includes(s.id);
        const updatedTotalDuties = wasSelected ? s.totalDuties + 1 : s.totalDuties;
        // If cycle completes, reset usedInCurrentCycle to false so duty repeats fairly in next cycle!
        const updatedUsedInCycle = allocation.cycleClosed ? false : (wasSelected || s.usedInCurrentCycle);
        return {
          ...s,
          totalDuties: updatedTotalDuties,
          usedInCurrentCycle: updatedUsedInCycle,
        };
      })
    );

    // Create duty assignments
    const newDuties: SPRDutyAssignment[] = allocation.selectedSprs.map((spr) => ({
      id: `duty-${Date.now()}-${spr.id}`,
      roundId,
      sprId: spr.id,
      sprName: spr.name,
      companyName: round.companyName,
      roundName: round.name,
      date: round.date,
      timeWindow: `${round.startTime} - ${round.endTime}`,
      venue: round.venue,
      role: 'SPR Duty',
      status: 'ASSIGNED',
      assignedAt: new Date().toISOString(),
    }));

    setDutyAssignments((prev) => [...newDuties, ...prev]);

    // Update cycle count
    setSprCycle((prev) => {
      const newUsed = prev.usedSprCount + selectedIds.length;
      const isClosed = allocation.cycleClosed;
      return {
        ...prev,
        totalSprsInPool: sprs.length,
        usedSprCount: isClosed ? 0 : newUsed,
        id: isClosed ? prev.id + 1 : prev.id,
        status: isClosed ? 'OPEN' : prev.status,
      };
    });

    addAuditLog(
      'SPR_ALLOCATED',
      `Allocated ${allocation.selectedSprs.length} SPRs (${allocation.selectedSprs.map((s) => s.name).join(', ')}) to ${round.companyName} ${round.name}.`
    );

    return { success: true, count: allocation.selectedSprs.length };
  };

  const addSpr = (sprData: { name: string; sapId: string; branch: string; email?: string; phone?: string }) => {
    const newSpr: SPR = {
      id: `spr-${Date.now()}`,
      studentId: `st-${Date.now()}`,
      sapId: sprData.sapId,
      name: sprData.name,
      email: sprData.email || `${sprData.name.toLowerCase().replace(/\s+/g, '.')}@stu.upes.ac.in`,
      phone: sprData.phone || '+91 98765 43210',
      branch: sprData.branch || 'B.Tech CSE',
      totalDuties: 0,
      usedInCurrentCycle: false,
      unavailabilities: [],
    };

    setSprs((prev) => [newSpr, ...prev]);
    setSprCycle((prev) => ({ ...prev, totalSprsInPool: prev.totalSprsInPool + 1 }));
    addAuditLog('ADD_SPR', `Registered new SPR representative: ${sprData.name} (${sprData.sapId}).`);
  };

  const deleteSpr = (id: string) => {
    const target = sprs.find((s) => s.id === id);
    setSprs((prev) => prev.filter((s) => s.id !== id));
    setSprCycle((prev) => ({ ...prev, totalSprsInPool: Math.max(0, prev.totalSprsInPool - 1) }));
    if (target) {
      addAuditLog('DELETE_SPR', `Removed SPR representative: ${target.name}.`);
    }
  };

  const resolveUnknownSapIds = (newStudents: Student[]) => {
    setStudents((prev) => [...newStudents, ...prev]);
    addAuditLog('RESOLVE_UNKNOWN_SAP_IDS', `Imported ${newStudents.length} new student records into master database.`);
  };

  const regenerateQR = (roundId: string) => {
    const round = rounds.find((r) => r.id === roundId);
    if (!round) return;

    const qrResult = generateRoundQRToken(roundId, round.driveId, round.companyName, round.name, 60);
    setRounds((prev) =>
      prev.map((r) =>
        r.id === roundId
          ? { ...r, qrToken: qrResult.token, qrExpiresAt: qrResult.expiresAtIso }
          : r
      )
    );
    addAuditLog('REGENERATE_QR', `Regenerated QR security token for round ${roundId}.`);
  };

  return (
    <PortalContext.Provider
      value={{
        user,
        currentRole,
        setCurrentRole: onSwitchRole,
        signOut: onSignOut,
        activeTab,
        setActiveTab,
        students,
        companies,
        drives,
        rounds,
        roundStudents,
        sprs,
        sprCycle,
        dutyAssignments,
        offers,
        auditLogs,
        saveStatus,
        saveError,
        addCompany,
        deleteCompany,
        createRound,
        uploadShortlistForRound,
        markAttendance,
        manualAttendanceOverride,
        triggerSprAllocation,
        addSpr,
        deleteSpr,
        resolveUnknownSapIds,
        regenerateQR,
      }}
    >
      {children}
      {(saveError || saveStatus === 'retrying') && (
        <div role="alert" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[100] max-w-[90vw] rounded-xl bg-rose-600 px-4 py-3 text-xs font-bold text-white shadow-lg">
          {saveError
            ? `Your last change was not saved: ${saveError}.`
            : 'Not saved yet. Keep this page open while we reconnect…'}
        </div>
      )}
    </PortalContext.Provider>
  );
};

export const usePortal = () => {
  const context = useContext(PortalContext);
  if (!context) {
    throw new Error('usePortal must be used within a PortalProvider');
  }
  return context;
};
