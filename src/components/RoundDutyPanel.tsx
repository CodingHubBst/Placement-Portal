import React, { useState } from 'react';
import { MapPin, Shuffle, X } from 'lucide-react';
import { usePortal } from '../context/PortalContext';
import type { Round } from '../types';
import { isBusy } from '../utils/sprAllocationEngine';
import { venuePosition } from '../utils/location';

const cardClass = 'bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-3 text-sm';
const linkClass = 'text-xs font-bold text-amber-800 underline cursor-pointer disabled:opacity-60';
const RADII = [50, 100, 150, 300, 500];

/** Who is on duty for a round; officers can change it by hand. */
export const DutyPanel: React.FC<{ round: Round }> = ({ round }) => {
  const { sprs, rounds, addRandomSpr, addSprToRound, removeSprFromRound } = usePortal();
  const [notice, setNotice] = useState<string | null>(null);
  const onDuty = sprs.filter((s) => round.assignedSprIds.includes(s.id));
  const available = sprs
    .filter((s) => !round.assignedSprIds.includes(s.id) && !isBusy(s.id, round, rounds))
    .sort((a, b) => a.name.localeCompare(b.name));
  const options = (used: boolean) =>
    available.filter((s) => s.usedInCurrentCycle === used).map((s) => (
      <option key={s.id} value={s.id}>{s.name} ({s.totalDuties} {s.totalDuties === 1 ? 'duty' : 'duties'})</option>
    ));

  return (
    <div className={cardClass}>
      <div className="font-extrabold text-slate-900">SPRs on duty ({onDuty.length} of {round.sprsNeeded ?? onDuty.length})</div>
      <ul className="flex flex-wrap gap-2">
        {onDuty.map((s) => {
          const clash = isBusy(s.id, round, rounds);
          return (
            <li key={s.id} className={`inline-flex items-center gap-1 pl-3 pr-1 py-1 rounded-full text-xs font-bold ${clash ? 'bg-rose-50 text-rose-800' : 'bg-slate-100 text-slate-900'}`}>
              {s.name}{clash && ' (has another round at this time)'}
              <button aria-label={`Remove ${s.name} from this round`} onClick={() => { removeSprFromRound(round.id, s.id); setNotice(null); }} className="p-1 rounded-full hover:bg-slate-200 cursor-pointer">
                <X className="w-3.5 h-3.5" />
              </button>
            </li>
          );
        })}
        {onDuty.length === 0 && <li className="text-xs text-slate-600">Nobody yet.</li>}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => setNotice(addRandomSpr(round.id) ? null : 'Nobody who is still due a duty is free at this time. You can choose someone yourself.')}
          className="inline-flex items-center gap-2 bg-[#0B132B] text-white text-xs font-bold px-3 py-2 rounded-xl cursor-pointer"
        >
          <Shuffle className="w-3.5 h-3.5" /> Add random SPR
        </button>
        <select aria-label="Add a specific SPR" value="" onChange={(e) => { addSprToRound(round.id, e.target.value); setNotice(null); }} className="max-w-full bg-white border border-slate-200 rounded-xl p-2 text-xs font-bold">
          <option value="" disabled>Add a specific SPR…</option>
          <optgroup label="Still due a duty in this cycle">{options(false)}</optgroup>
          <optgroup label="Already had a duty in this cycle">{options(true)}</optgroup>
        </select>
      </div>
      {notice && <p role="status" className="text-xs font-bold text-rose-700">{notice}</p>}
    </div>
  );
};

/** Sets the venue's position from the device being used, so it has to be done at the venue. */
export const VenueLocation: React.FC<{ round: Round }> = ({ round }) => {
  const { setVenueLocation, currentRole } = usePortal();
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isOfficer = currentRole === 'PLACEMENT_OFFICER';
  const { geoFenceEnabled, latitude, longitude } = round;
  const isOn = geoFenceEnabled && latitude !== undefined && longitude !== undefined;

  const useMyLocation = async () => {
    setBusy(true);
    setStatus('Finding your location…');
    try {
      const position = await venuePosition();
      setVenueLocation(round.id, position);
      setStatus(`Venue location set, accurate to ${Math.round(position.accuracy)} m.`);
    } catch (error) {
      setStatus((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-center gap-2 font-extrabold text-slate-900"><MapPin className="w-4 h-4" /> Location check: {isOn ? 'on' : 'off'}</div>
      <p className="text-xs text-slate-600">
        {isOn
          ? `Candidates must be within ${round.geoRadius ?? 150} m of the venue to mark attendance.`
          : 'When you are at the venue, set its location here. Candidates will then need to be nearby to mark attendance.'}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={busy} onClick={useMyLocation} className={linkClass}>{isOn ? 'Set again from where I am' : 'I am at the venue, use my location'}</button>
        {isOn && isOfficer && (
          <>
            <select aria-label="Allowed distance" value={round.geoRadius ?? 150} onChange={(e) => setVenueLocation(round.id, { latitude: latitude!, longitude: longitude!, radius: Number(e.target.value) })} className="border border-slate-200 rounded-lg p-1 text-xs font-bold">
              {RADII.map((r) => <option key={r} value={r}>{r} m</option>)}
            </select>
            <button onClick={() => { setVenueLocation(round.id, null); setStatus(null); }} className={linkClass}>Turn off</button>
          </>
        )}
      </div>
      {status && <p role="status" className="text-xs font-bold text-slate-700">{status}</p>}
    </div>
  );
};

export const RoundInfoPanel: React.FC<{ round: Round }> = ({ round }) => (
  <div className={cardClass}>
    <div>
      <div className="font-extrabold text-slate-900">{round.venue}</div>
      <div className="text-xs text-slate-600">{round.date}, {round.startTime} to {round.endTime}</div>
    </div>
    <VenueLocation round={round} />
  </div>
);
