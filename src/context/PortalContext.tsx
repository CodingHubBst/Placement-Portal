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

export interface ComprehensiveCompanyPayload {
  name: string;
  industry: string;
  category: Company['category'];
  ctcTotal: number;
  description: string;
  rolesOffered: string[];
  roundsCount?: number;
  roundTypes?: { name: string; type: Round['type']; venue: string }[];
  minCgpa: number;
  maxBacklogs: number;
  hrName?: string;
  hrEmail?: string;
  hrPhone?: string;
}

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
  notifications: string[];
  saveStatus: SaveStatus;
  /** Set when the database refused a change and the screen was reset to the saved data. */
  saveError: string | null;

  // Actions
  addCompany: (payload: ComprehensiveCompanyPayload) => void;
  deleteCompany: (id: string) => void;
  toggleCompanyStatus: (id: string, status: Company['status']) => void;
  updateCompanyFeedback: (companyId: string, feedback: string) => void;
  finalizeCompletedDrive: (companyId: string, data: { totalStudentsSat: number; offersGivenCount: number; recruiterFeedback: string }) => void;
  createRound: (roundData: Partial<Round>, shortlistedStudents: Student[]) => void;
  uploadShortlistForRound: (roundId: string, shortlistedStudents: Student[]) => void;
  markAttendance: (roundId: string, sapId: string, method?: string, candidateName?: string) => { success: boolean; message: string };
  manualAttendanceOverride: (roundId: string, sapId: string, status: 'PRESENT' | 'ABSENT', reason: string) => void;
  triggerSprAllocation: (roundId: string, countNeeded: number) => { success: boolean; count: number };
  addSpr: (sprData: { name: string; sapId: string; branch: string; email?: string; phone?: string }) => void;
  deleteSpr: (id: string) => void;
  acceptDuty: (dutyId: string) => void;
  debarStudent: (studentId: string, reason: string) => void;
  resolveUnknownSapIds: (newStudents: Student[]) => void;
  acceptOffer: (offerId: string) => void;
  regenerateQR: (roundId: string) => void;
  toggleGeoFence: (roundId: string) => void;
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
  PLACEMENT_OFFICER: 'command-center',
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
  const [notifications] = useState<string[]>(isOfficer ? [
    'Season 2025-2026 is LIVE. 12 active drives running.',
    'Microsoft Round 2 Technical Interview is IN PROGRESS at Block B.',
    '4 rounds currently need SPR duty allocation.',
  ] : []);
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

  const addCompany = (payload: ComprehensiveCompanyPayload) => {
    const compId = `comp-${Date.now()}`;
    const driveId = `drv-${Date.now()}`;

    // Filter eligible students based on criteria
    const eligiblePool = students.filter(
      (s) => s.cgpa >= payload.minCgpa && s.activeBacklogs <= payload.maxBacklogs && s.status !== 'DEBARRED'
    );

    const createdComp: Company = {
      id: compId,
      name: payload.name,
      logo: payload.name.substring(0, 3).toUpperCase(),
      category: payload.category,
      industry: payload.industry,
      description: payload.description,
      ctcTotal: payload.ctcTotal,
      ctcBreakup: { base: payload.ctcTotal * 0.7, variable: payload.ctcTotal * 0.2, joiningBonus: payload.ctcTotal * 0.1 },
      status: 'ACTIVE',
      eligibleStudentsCount: eligiblePool.length || 955,
      activeDrivesCount: payload.rolesOffered.length || 1,
      hrContact: {
        name: payload.hrName || 'Sarah Jenkins',
        email: payload.hrEmail || `hr@${payload.name.toLowerCase().replace(/\s+/g, '')}.com`,
        phone: payload.hrPhone || '+91 98765 00000',
      },
    };

    setCompanies((prev) => [createdComp, ...prev]);

    // Create Drive
    const newDrive: Drive = {
      id: driveId,
      companyId: compId,
      companyName: payload.name,
      academicYear: '2026-2027',
      jobRole: payload.rolesOffered[0] || 'Software Engineer',
      ctc: payload.ctcTotal,
      tier: payload.category,
      eligibilityCriteria: {
        minCgpa: payload.minCgpa,
        maxActiveBacklogs: payload.maxBacklogs,
        allowedBranches: ['B.Tech CSE - AI & ML', 'B.Tech CSE - Cyber Security', 'B.Tech CSE - Data Science'],
        allowedBatches: [2026],
        tierRestrictionPolicy: `${payload.category} tier rules apply.`,
      },
      status: 'ONGOING',
    };

    setDrives((prev) => [newDrive, ...prev]);

    // Note: Creating a company ONLY creates the company profile & drive eligibility.
    // Rounds are NOT created automatically and must be added manually from the Rounds section.
    addAuditLog('CREATE_COMPANY', `Added company profile for ${payload.name}.`);
  };

  const deleteCompany = (id: string) => {
    const target = companies.find((c) => c.id === id);
    const compName = target ? target.name : id;

    setCompanies((prev) => prev.filter((c) => c.id !== id));
    setDrives((prev) => prev.filter((d) => d.companyId !== id && d.companyName !== compName));
    setRounds((prev) => prev.filter((r) => r.companyId !== id && r.companyName !== compName));
    setRoundStudents((prev) => prev.filter((rs) => !rs.roundId.includes(id)));

    addAuditLog('DELETE_COMPANY', `Deleted company profile and active processes for ${compName}.`);
  };

  const toggleCompanyStatus = (id: string, status: Company['status']) => {
    setCompanies((prev) =>
      prev.map((c) => (c.id === id ? { ...c, status } : c))
    );
    addAuditLog('UPDATE_COMPANY_STATUS', `Changed company status to ${status}.`);
  };

  const updateCompanyFeedback = (companyId: string, feedback: string) => {
    setCompanies((prev) =>
      prev.map((c) => (c.id === companyId ? { ...c, recruiterFeedback: feedback } : c))
    );
    addAuditLog('UPDATE_COMPANY_FEEDBACK', `Updated recruiter feedback for company ${companyId}.`);
  };

  const finalizeCompletedDrive = (companyId: string, data: { totalStudentsSat: number; offersGivenCount: number; recruiterFeedback: string }) => {
    setCompanies((prev) =>
      prev.map((c) =>
        c.id === companyId
          ? {
              ...c,
              status: 'COMPLETED',
              totalStudentsSat: data.totalStudentsSat,
              offersGivenCount: data.offersGivenCount,
              recruiterFeedback: data.recruiterFeedback,
            }
          : c
      )
    );
    addAuditLog('FINALIZE_COMPLETED_DRIVE', `Marked company drive ${companyId} as COMPLETED with ${data.offersGivenCount} offers.`);
  };

  const createRound = (roundData: Partial<Round> & { sprsNeeded?: number }, shortlistedStudents: Student[]) => {
    const companyName = roundData.companyName || 'Company';
    const roundName = roundData.name || 'Round';
    const roundId = `rnd-${Date.now()}`;
    const driveId = roundData.driveId || 'drv-1';
    const companyId = roundData.companyId || 'comp-1';

    const qrResult = generateRoundQRToken(roundId, driveId, companyName, roundName, 60);

    const sprsNeededCount = roundData.sprsNeeded || 3;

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
  };

  const uploadShortlistForRound = (roundId: string, shortlistedStudents: Student[]) => {
    const targetRound = rounds.find((r) => r.id === roundId);
    const companyName = targetRound?.companyName || 'Company';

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
      // Keep links that were already sent out working when the list is uploaded again.
      scanToken: roundStudents.find((rs) => rs.roundId === roundId && rs.sapId === st.sapId)?.scanToken ?? crypto.randomUUID(),
      panelNumber: `Panel ${(i % 4) + 1} (Room ${(i % 4) + 101})`,
    }));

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

    const allocation = allocateSPRsForRound(round, countNeeded, sprs, sprCycle, rounds);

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

  const acceptDuty = (dutyId: string) => {
    setDutyAssignments((prev) =>
      prev.map((d) => (d.id === dutyId ? { ...d, status: 'ACCEPTED' } : d))
    );
    addAuditLog('ACCEPT_DUTY', `SPR accepted duty assignment ${dutyId}.`);
  };

  const debarStudent = (studentId: string, reason: string) => {
    setStudents((prev) =>
      prev.map((s) =>
        s.id === studentId ? { ...s, status: 'DEBARRED', debarredReason: reason } : s
      )
    );
    addAuditLog('DEBAR_STUDENT', `Debarred student ${studentId}. Reason: ${reason}`);
  };

  const resolveUnknownSapIds = (newStudents: Student[]) => {
    setStudents((prev) => [...newStudents, ...prev]);
    addAuditLog('RESOLVE_UNKNOWN_SAP_IDS', `Imported ${newStudents.length} new student records into master database.`);
  };

  const acceptOffer = (offerId: string) => {
    const offer = offers.find((o) => o.id === offerId);
    if (!offer) return;
    enqueue({ type: 'acceptOffer', offerId });

    setOffers((prev) =>
      prev.map((o) => (o.id === offerId ? { ...o, status: 'ACCEPTED' } : o))
    );

    setStudents((prev) =>
      prev.map((s) =>
        s.id === offer.studentId
          ? {
              ...s,
              status: 'PLACED',
              placedTier: offer.tier,
              placedCompanyId: offer.companyId,
              placedCompanyName: offer.companyName,
              placedCtc: offer.ctc,
            }
          : s
      )
    );

    addAuditLog('OFFER_ACCEPTED', `Student ${offer.studentName} accepted offer from ${offer.companyName} (${offer.ctc} LPA).`);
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

  const toggleGeoFence = (roundId: string) => {
    setRounds((prev) =>
      prev.map((r) => (r.id === roundId ? { ...r, geoFenceEnabled: !r.geoFenceEnabled } : r))
    );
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
        notifications,
        saveStatus,
        saveError,
        addCompany,
        deleteCompany,
        toggleCompanyStatus,
        updateCompanyFeedback,
        finalizeCompletedDrive,
        createRound,
        uploadShortlistForRound,
        markAttendance,
        manualAttendanceOverride,
        triggerSprAllocation,
        addSpr,
        deleteSpr,
        acceptDuty,
        debarStudent,
        resolveUnknownSapIds,
        acceptOffer,
        regenerateQR,
        toggleGeoFence,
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
