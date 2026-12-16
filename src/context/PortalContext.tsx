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
import { countCycle, isBusy, pickSprs, releaseDuties, today } from '../utils/sprAllocationEngine';
import {
  diff, fetchState, sendOperations,
  type Operation, type PortalData, type PortalSnapshot,
} from '../lib/sync';
import { emptiestVenue, joinVenues, spreadDuties, venuesOf } from '../utils/venues';
import { RejectedError, type SignedInUser } from '../lib/api';

const isPresent = (rs: RoundStudent) => rs.attendanceStatus === 'PRESENT' || rs.attendanceStatus === 'MANUALLY_MARKED';

const POLL_INTERVAL_MS = 4000;
const RETRY_DELAY_MS = 3000;

/** What the officer fills in for one round. */
export interface RoundDraft {
  name: string;
  venues: string[];
  date: string;
  startTime: string;
  endTime: string;
  sprsNeeded: number;
}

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
  /** Adds the company with its rounds, and puts SPRs on duty for each. */
  addCompany: (name: string, rounds: RoundDraft[]) => void;
  deleteCompany: (id: string) => void;
  /** Returns the new round's id. */
  createRound: (companyId: string, draft: RoundDraft) => string;
  updateRound: (roundId: string, draft: RoundDraft) => void;
  deleteRound: (roundId: string) => void;
  /** Saves where a venue is and turns the attendance distance check on. */
  setVenueLocation: (roundId: string, venue: string, location: { latitude: number; longitude: number }) => void;
  /** Only accept scans from the Wi-Fi this device is on. The server adds it, as it alone can see the address. */
  allowMyNetwork: (roundId: string) => void;
  /** Accepts the connection this candidate's scan was refused on. */
  allowNetworkOf: (roundId: string, sapId: string) => void;
  removeNetwork: (roundId: string, network: string) => void;
  setLocationCheck: (roundId: string, changes: { geoFenceEnabled?: boolean; geoRadius?: number }) => void;
  /** Returns the round's new roster, including each candidate's attendance link secret. */
  uploadShortlistForRound: (roundId: string, shortlistedStudents: Student[]) => RoundStudent[];
  markAttendance: (roundId: string, sapId: string, method?: string, candidateName?: string) => { success: boolean; message: string };
  manualAttendanceOverride: (roundId: string, sapId: string, status: 'PRESENT' | 'ABSENT', reason: string) => void;
  /** Puts the next SPR of the rotation on duty, picked at random. False if nobody is free. */
  addRandomSpr: (roundId: string) => boolean;
  addSprToRound: (roundId: string, sprId: string) => void;
  removeSprFromRound: (roundId: string, sprId: string) => void;
  moveSprToVenue: (roundId: string, sprId: string, venue: string) => void;
  /** Adds new names; for a name already on the list, fills in the SAP ID instead. */
  addSprs: (people: { name: string; sapId: string }[]) => void;
  updateSpr: (id: string, changes: { name: string; sapId: string }) => void;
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

  const makeDuty = (round: Round, spr: SPR, cycleId: number, venue: string): SPRDutyAssignment => ({
    id: `duty-${crypto.randomUUID()}`,
    roundId: round.id,
    sprId: spr.id,
    sprName: spr.name,
    companyName: round.companyName,
    roundName: round.name,
    date: round.date,
    timeWindow: `${round.startTime} - ${round.endTime}`,
    venue,
    role: 'SPR Duty',
    status: 'ASSIGNED',
    assignedAt: new Date().toISOString(),
    cycleId,
  });

  const createRounds = (company: Pick<Company, 'id' | 'name'>, drafts: RoundDraft[]) => {
    const firstNumber = rounds.filter((r) => r.companyId === company.id).length + 1;
    const created: Round[] = [];
    const duties: SPRDutyAssignment[] = [];
    let rotation = { sprs, cycle: sprCycle };

    drafts.forEach(({ venues, ...draft }, i) => {
      const id = `rnd-${crypto.randomUUID()}`;
      const picks = pickSprs({ id, ...draft }, draft.sprsNeeded, rotation.sprs, rotation.cycle, [...rounds, ...created]);
      rotation = picks;
      const round: Round = {
        id,
        driveId: '',
        companyId: company.id,
        companyName: company.name,
        roundNumber: firstNumber + i,
        ...draft,
        venue: joinVenues(venues),
        type: 'TECHNICAL_INTERVIEW',
        mode: 'ON_CAMPUS',
        capacity: 0,
        qrToken: crypto.randomUUID(),
        qrExpiresAt: '', // codes stay valid until a new one is made
        geoFenceEnabled: false,
        status: 'SCHEDULED',
        assignedSprIds: picks.picked.map((p) => p.id),
        totalShortlisted: 0,
        attendedCount: 0,
        absentCount: 0,
      };
      created.push(round);
      picks.picked.forEach(({ id: sprId, cycleId }, n) => {
        duties.push(makeDuty(round, sprs.find((s) => s.id === sprId)!, cycleId, venues[n % venues.length]));
      });
    });

    setRounds((prev) => [...created, ...prev]);
    setDutyAssignments((prev) => [...duties, ...prev]);
    setSprs(rotation.sprs);
    setSprCycle(() => rotation.cycle);
    return created;
  };

  const addCompany = (name: string, drafts: RoundDraft[]) => {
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
    createRounds(company, drafts);
    addAuditLog('CREATE_COMPANY', `Added company ${name} with ${drafts.length} round(s).`);
  };

  const createRound = (companyId: string, draft: RoundDraft) => {
    const company = companies.find((c) => c.id === companyId)!;
    const [round] = createRounds(company, [draft]);
    addAuditLog('CREATE_ROUND', `Created ${draft.name} for ${company.name} with ${round.assignedSprIds.length} SPRs.`);
    return round.id;
  };

  const updateRound = (roundId: string, { venues, ...draft }: RoundDraft) => {
    const round = rounds.find((r) => r.id === roundId);
    if (!round) return;
    const before = venuesOf(round);
    const venuesChanged = round.venue !== joinVenues(venues);
    // Same number of venues: a name that is gone was renamed, so its SPRs stay together.
    const renamed = (venue: string) => {
      const i = before.indexOf(venue);
      return before.length === venues.length && i >= 0 && !venues.includes(venue) ? venues[i] : venue;
    };
    const duties = dutyAssignments.filter((d) => d.roundId === roundId).map((d) => ({ ...d, venue: renamed(d.venue) }));
    const placed = new Map((venuesChanged ? spreadDuties(duties, venues) : duties).map((d) => [d.id, d.venue]));

    setRounds((prev) => prev.map((r) => (r.id === roundId ? { ...r, ...draft, venue: joinVenues(venues) } : r)));
    setDutyAssignments((prev) =>
      prev.map((d) =>
        d.roundId === roundId
          ? { ...d, roundName: draft.name, date: draft.date, timeWindow: `${draft.startTime} - ${draft.endTime}`, venue: placed.get(d.id) ?? d.venue }
          : d
      )
    );
    addAuditLog('UPDATE_ROUND', `Updated round ${draft.name}.`);
  };

  /** Duties that are cancelled give the SPR their turn back. */
  const cancelDuties = (isCancelled: (duty: SPRDutyAssignment) => boolean) => {
    const removed = dutyAssignments.filter(isCancelled);
    if (removed.length === 0) return;
    const remaining = dutyAssignments.filter((d) => !isCancelled(d));
    const nextSprs = releaseDuties(sprs, removed, remaining, sprCycle);
    setDutyAssignments(remaining);
    setSprs(nextSprs);
    setSprCycle((prev) => countCycle(prev, nextSprs));
  };

  const removeRounds = (ids: Set<string>) => {
    setRounds((prev) => prev.filter((r) => !ids.has(r.id)));
    setRoundStudents((prev) => prev.filter((rs) => !ids.has(rs.roundId)));
    // Duties on past days were really done, so they stay in the SPR's history and count.
    cancelDuties((d) => ids.has(d.roundId) && d.date >= today());
  };

  const deleteRound = (roundId: string) => {
    const round = rounds.find((r) => r.id === roundId);
    removeRounds(new Set([roundId]));
    addAuditLog('DELETE_ROUND', `Deleted ${round?.companyName} ${round?.name}.`);
  };

  const deleteCompany = (id: string) => {
    const name = companies.find((c) => c.id === id)?.name ?? id;
    setCompanies((prev) => prev.filter((c) => c.id !== id));
    setDrives((prev) => prev.filter((d) => d.companyId !== id));
    removeRounds(new Set(rounds.filter((r) => r.companyId === id).map((r) => r.id)));
    addAuditLog('DELETE_COMPANY', `Deleted ${name} and its rounds.`);
  };

  const setVenueLocation = (roundId: string, venue: string, { latitude, longitude }: { latitude: number; longitude: number }) => {
    setRounds((prev) =>
      prev.map((r) =>
        r.id === roundId
          ? { ...r, geoFenceEnabled: true, venueLocations: { ...r.venueLocations, [venue]: { latitude, longitude } } }
          : r
      )
    );
    if (isOfficer) addAuditLog('VENUE_LOCATION', `Set the location of ${venue}.`);
    else enqueue({ type: 'venueLocation', roundId, venue, latitude, longitude });
  };

  const allowMyNetwork = (roundId: string) => enqueue({ type: 'allowNetwork', roundId });

  const allowNetworkOf = (roundId: string, sapId: string) => enqueue({ type: 'allowNetwork', roundId, sapId });

  const removeNetwork = (roundId: string, network: string) => {
    setRounds((prev) =>
      prev.map((r) => (r.id === roundId ? { ...r, allowedNetworks: r.allowedNetworks?.filter((n) => n !== network) } : r))
    );
    addAuditLog('NETWORK_REMOVED', `Removed network ${network} from round ${roundId}.`);
  };

  const setLocationCheck = (roundId: string, changes: { geoFenceEnabled?: boolean; geoRadius?: number }) => {
    setRounds((prev) => prev.map((r) => (r.id === roundId ? { ...r, ...changes } : r)));
    addAuditLog('LOCATION_CHECK', `Changed the location check for round ${roundId}: ${JSON.stringify(changes)}.`);
  };

  const uploadShortlistForRound = (roundId: string, shortlistedStudents: Student[]) => {
    const targetRound = rounds.find((r) => r.id === roundId);
    const companyName = targetRound?.companyName || 'Company';

    const listed = new Map(roundStudents.filter((rs) => rs.roundId === roundId).map((rs) => [rs.sapId, rs]));
    const newRoundStudents: RoundStudent[] = shortlistedStudents.map((st, i) => {
      // Uploading a list again keeps attendance already taken and links already sent.
      const existing = listed.get(st.sapId);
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
              totalShortlisted: newRoundStudents.length,
              attendedCount: newRoundStudents.filter(isPresent).length,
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
    const record = roundStudents.find((rs) => rs.roundId === roundId && rs.sapId === sapId);
    const change = Number(status === 'PRESENT') - Number(record ? isPresent(record) : false);
    if (change) setRounds((prev) => prev.map((r) => (r.id === roundId ? { ...r, attendedCount: Math.max(0, r.attendedCount + change) } : r)));

    setRoundStudents((prev) =>
      prev.map((rs) =>
        rs.roundId === roundId && rs.sapId === sapId
          ? {
              ...rs,
              attendanceStatus: status === 'PRESENT' ? 'MANUALLY_MARKED' : 'ABSENT',
              attendanceTime: status === 'PRESENT' ? nowTime : undefined,
              markedBy: `Marked by ${user.name}${reason && `: ${reason}`}`,
            }
          : rs
      )
    );

    addAuditLog('MANUAL_ATTENDANCE_OVERRIDE', `Manual override set to ${status} for SAP ${sapId}.${reason && ` Reason: ${reason}`}`);
  };

  const putOnDuty = (round: Round, sprIds: string[], duties: SPRDutyAssignment[]) => {
    setRounds((prev) => prev.map((r) => (r.id === round.id ? { ...r, assignedSprIds: [...r.assignedSprIds, ...sprIds] } : r)));
    setDutyAssignments((prev) => [...duties, ...prev]);
    addAuditLog('SPR_ALLOCATED', `Put ${duties.map((d) => d.sprName).join(', ')} on duty for ${round.companyName} ${round.name}.`);
  };

  const nextVenue = (round: Round) => emptiestVenue(venuesOf(round), dutyAssignments.filter((d) => d.roundId === round.id));

  const addRandomSpr = (roundId: string) => {
    const round = rounds.find((r) => r.id === roundId);
    if (!round) return false;
    const result = pickSprs(round, 1, sprs, sprCycle, rounds, round.assignedSprIds);
    if (result.picked.length === 0) return false;
    setSprs(result.sprs);
    setSprCycle(() => result.cycle);
    putOnDuty(
      round,
      result.picked.map((p) => p.id),
      result.picked.map((p) => makeDuty(round, sprs.find((s) => s.id === p.id)!, p.cycleId, nextVenue(round)))
    );
    return true;
  };

  const addSprToRound = (roundId: string, sprId: string) => {
    const round = rounds.find((r) => r.id === roundId);
    const spr = sprs.find((s) => s.id === sprId);
    if (!round || !spr || round.assignedSprIds.includes(sprId) || isBusy(sprId, round, rounds)) return;
    const nextSprs = sprs.map((s) => (s.id === sprId ? { ...s, totalDuties: s.totalDuties + 1, usedInCurrentCycle: true } : s));
    setSprs(nextSprs);
    setSprCycle((prev) => countCycle(prev, nextSprs));
    putOnDuty(round, [sprId], [makeDuty(round, spr, sprCycle.id, nextVenue(round))]);
  };

  const removeSprFromRound = (roundId: string, sprId: string) => {
    const name = sprs.find((s) => s.id === sprId)?.name ?? sprId;
    setRounds((prev) =>
      prev.map((r) => (r.id === roundId ? { ...r, assignedSprIds: r.assignedSprIds.filter((id) => id !== sprId) } : r))
    );
    cancelDuties((d) => d.roundId === roundId && d.sprId === sprId);
    addAuditLog('SPR_REMOVED', `Took ${name} off duty for round ${roundId}.`);
  };

  const moveSprToVenue = (roundId: string, sprId: string, venue: string) => {
    setDutyAssignments((prev) => prev.map((d) => (d.roundId === roundId && d.sprId === sprId ? { ...d, venue } : d)));
    addAuditLog('SPR_MOVED', `Moved ${sprs.find((s) => s.id === sprId)?.name ?? sprId} to ${venue}.`);
  };

  const addSprs = (people: { name: string; sapId: string }[]) => {
    const list = [...sprs];
    for (const { name, sapId } of people) {
      const i = list.findIndex((s) => s.name.toLowerCase() === name.toLowerCase() && (!s.sapId || !sapId || s.sapId === sapId));
      if (i >= 0) {
        if (sapId) list[i] = { ...list[i], sapId };
        continue;
      }
      list.unshift({
        id: `spr-${crypto.randomUUID()}`,
        studentId: '',
        sapId,
        name,
        email: '',
        phone: '',
        branch: '',
        totalDuties: 0,
        usedInCurrentCycle: false,
        unavailabilities: [],
      });
    }
    setSprs(list);
    setSprCycle((prev) => countCycle(prev, list));
    addAuditLog('ADD_SPR', `Added or updated ${people.length} SPR(s).`);
  };

  const updateSpr = (id: string, changes: { name: string; sapId: string }) => {
    setSprs((prev) => prev.map((s) => (s.id === id ? { ...s, ...changes } : s)));
    setDutyAssignments((prev) => prev.map((d) => (d.sprId === id ? { ...d, sprName: changes.name } : d)));
    addAuditLog('UPDATE_SPR', `Updated SPR ${changes.name}.`);
  };

  const deleteSpr = (id: string) => {
    const nextSprs = sprs.filter((s) => s.id !== id);
    setSprs(nextSprs);
    setSprCycle((prev) => countCycle(prev, nextSprs));
    setRounds((prev) =>
      prev.map((r) => (r.assignedSprIds.includes(id) && r.date >= today() ? { ...r, assignedSprIds: r.assignedSprIds.filter((s) => s !== id) } : r))
    );
    setDutyAssignments((prev) => prev.filter((d) => d.sprId !== id || d.date < today()));
    addAuditLog('DELETE_SPR', `Removed SPR ${sprs.find((s) => s.id === id)?.name ?? id}.`);
  };

  const resolveUnknownSapIds = (newStudents: Student[]) => {
    setStudents((prev) => [...newStudents, ...prev]);
    addAuditLog('RESOLVE_UNKNOWN_SAP_IDS', `Imported ${newStudents.length} new student records into master database.`);
  };

  const regenerateQR = (roundId: string) => {
    const round = rounds.find((r) => r.id === roundId);
    if (!round) return;

    setRounds((prev) => prev.map((r) => (r.id === roundId ? { ...r, qrToken: crypto.randomUUID() } : r)));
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
        updateRound,
        deleteRound,
        setVenueLocation,
        setLocationCheck,
        allowMyNetwork,
        allowNetworkOf,
        removeNetwork,
        uploadShortlistForRound,
        markAttendance,
        manualAttendanceOverride,
        addRandomSpr,
        addSprToRound,
        removeSprFromRound,
        moveSprToVenue,
        addSprs,
        updateSpr,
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
