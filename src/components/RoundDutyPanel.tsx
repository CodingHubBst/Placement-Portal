import React, { useState } from 'react';
import { MapPin, Shuffle, Wifi, X } from 'lucide-react';
import { usePortal } from '../context/PortalContext';
import type { Round, RoundStudent, SPR } from '../types';
import { isBusy } from '../utils/sprAllocationEngine';
import { onMobileData, venuePosition } from '../utils/location';
import { isLocationCheckOn, venuesOf } from '../utils/venues';

const cardClass = 'bg-white p-6 rounded-3xl border border-slate-100 shadow-sm space-y-3 text-sm';
const linkClass = 'text-xs font-bold text-amber-800 underline cursor-pointer disabled:opacity-60';
const RADII = [50, 100, 150, 300, 500, 1000, 2000, 3000];
const showDistance = (metres: number) => (metres >= 1000 ? `${metres / 1000} km` : `${metres} m`);

/** Who is on duty for a round, and where; officers can change it by hand. */
export const DutyPanel: React.FC<{ round: Round }> = ({ round }) => {
  const { sprs, rounds, dutyAssignments, addRandomSpr, addSprToRound, removeSprFromRound, moveSprToVenue } = usePortal();
  const [notice, setNotice] = useState<string | null>(null);
  const venues = venuesOf(round);
  const onDuty = sprs.filter((s) => round.assignedSprIds.includes(s.id));
  const venueOf = (s: SPR) => dutyAssignments.find((d) => d.roundId === round.id && d.sprId === s.id)?.venue;
  const available = sprs
    .filter((s) => !round.assignedSprIds.includes(s.id) && !isBusy(s.id, round, rounds))
    .sort((a, b) => a.name.localeCompare(b.name));
  const options = (used: boolean) =>
    available.filter((s) => s.usedInCurrentCycle === used).map((s) => (
      <option key={s.id} value={s.id}>{s.name} ({s.totalDuties} {s.totalDuties === 1 ? 'duty' : 'duties'})</option>
    ));

  const chip = (s: SPR) => {
    const clash = isBusy(s.id, round, rounds);
    return (
      <li key={s.id} className={`inline-flex flex-wrap items-center gap-1 pl-3 pr-1 py-1 rounded-2xl text-xs font-bold ${clash ? 'bg-rose-50 text-rose-800' : 'bg-slate-100 text-slate-900'}`}>
        {s.name}{clash && ' (has another round at this time)'}
        {venues.length > 1 && (
          <select aria-label={`Venue for ${s.name}`} value={venueOf(s)} onChange={(e) => moveSprToVenue(round.id, s.id, e.target.value)} className="max-w-28 bg-white border border-slate-200 rounded-lg px-1 py-0.5 font-medium">
            {venues.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        )}
        <button aria-label={`Remove ${s.name} from this round`} onClick={() => { removeSprFromRound(round.id, s.id); setNotice(null); }} className="p-1 rounded-full hover:bg-slate-200 cursor-pointer">
          <X className="w-3.5 h-3.5" />
        </button>
      </li>
    );
  };

  return (
    <div className={cardClass}>
      <div className="font-extrabold text-slate-900">SPRs on duty ({onDuty.length} of {round.sprsNeeded ?? onDuty.length})</div>
      {venues.map((venue) => {
        const here = venues.length > 1 ? onDuty.filter((s) => venueOf(s) === venue) : onDuty;
        return (
          <div key={venue} className="space-y-1.5">
            {venues.length > 1 && <div className="text-xs font-bold text-slate-700">{venue} ({here.length})</div>}
            <ul className="flex flex-wrap gap-2">
              {here.map(chip)}
              {here.length === 0 && <li className="text-xs text-slate-600">Nobody yet.</li>}
            </ul>
          </div>
        );
      })}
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

/** Sets a venue's position from the device being used, so it has to be done at that venue. */
export const VenueLocation: React.FC<{ round: Round; venues?: string[] }> = ({ round, venues = venuesOf(round) }) => {
  const { setVenueLocation, setLocationCheck, currentRole } = usePortal();
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isOfficer = currentRole === 'PLACEMENT_OFFICER';
  const isOn = isLocationCheckOn(round);
  const missing = venuesOf(round).filter((v) => !round.venueLocations?.[v]);
  const severalVenues = venuesOf(round).length > 1;

  const useMyLocation = async (venue: string) => {
    setBusy(true);
    setStatus('Finding your location…');
    try {
      const position = await venuePosition();
      setVenueLocation(round.id, venue, position);
      setStatus(`Location set for ${venue}, accurate to ${Math.round(position.accuracy)} m.`);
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
          ? `Candidates must be within ${showDistance(round.geoRadius ?? 150)} of ${severalVenues ? 'one of the venues' : 'the venue'} to mark attendance.`
          : round.geoFenceEnabled && missing.length > 0
            ? `It starts once every venue has a location. Still missing: ${missing.join('; ')}.`
            : 'When you are at the venue, set its location here. Candidates will then need to be nearby to mark attendance.'}
      </p>
      {venues.map((venue) => (
        <div key={venue}>
          <button disabled={busy} onClick={() => void useMyLocation(venue)} className={`${linkClass} text-left`}>
            {round.venueLocations?.[venue] ? 'Set again from where I am' : 'I am at the venue, use my location'}{severalVenues && ` (${venue})`}
          </button>
        </div>
      ))}
      {isOfficer && round.geoFenceEnabled && (
        <div className="flex flex-wrap items-center gap-3">
          <select aria-label="Allowed distance" value={round.geoRadius ?? 150} onChange={(e) => setLocationCheck(round.id, { geoRadius: Number(e.target.value) })} className="border border-slate-200 rounded-lg p-1 text-xs font-bold">
            {RADII.map((r) => <option key={r} value={r}>{showDistance(r)}</option>)}
          </select>
          <button onClick={() => { setLocationCheck(round.id, { geoFenceEnabled: false }); setStatus(null); }} className={linkClass}>Turn off</button>
        </div>
      )}
      {isOfficer && !round.geoFenceEnabled && missing.length === 0 && (
        <button onClick={() => setLocationCheck(round.id, { geoFenceEnabled: true })} className={linkClass}>Turn on</button>
      )}
      {status && <p role="status" className="text-xs font-bold text-slate-700">{status}</p>}
    </div>
  );
};

/** Accepts scans only from the venue's Wi-Fi. Set from a device connected to it. */
export const VenueWifi: React.FC<{ round: Round }> = ({ round }) => {
  const { roundStudents, allowMyNetwork, allowNetworkOf, removeNetwork, currentRole } = usePortal();
  const [status, setStatus] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const networks = round.allowedNetworks ?? [];
  const refused = new Map<string, RoundStudent[]>();
  for (const rs of roundStudents) {
    const network = rs.blockedNetwork;
    if (rs.roundId !== round.id || !network || networks.includes(network)) continue;
    if (rs.attendanceStatus === 'PRESENT' || rs.attendanceStatus === 'MANUALLY_MARKED') continue;
    refused.set(network, [...(refused.get(network) ?? []), rs]);
  }

  const askFirst = () => {
    const isMobileData = onMobileData();
    setStatus(isMobileData ? 'This device is on mobile data. Connect it to the venue Wi-Fi first.' : null);
    setAsking(!isMobileData);
  };

  const useThisNetwork = () => {
    allowMyNetwork(round.id);
    setAsking(false);
    setStatus('Saved. It shows here in a few seconds.');
  };

  return (
    <div className="space-y-2 text-sm">
      <div className="flex items-center gap-2 font-extrabold text-slate-900"><Wifi className="w-4 h-4" /> Wi-Fi check: {networks.length > 0 ? 'on' : 'off'}</div>
      <p className="text-xs text-slate-600">
        {networks.length > 0
          ? 'Candidates must be on one of these networks to mark attendance. Each covers a range, as providers keep changing the exact address.'
          : 'Connect this device to the venue Wi-Fi, then set it here. Candidates will then need to be on the same Wi-Fi.'}
      </p>
      {networks.map((network) => (
        <div key={network} className="flex items-center gap-2 text-xs font-bold text-slate-700">
          {network}
          {currentRole === 'PLACEMENT_OFFICER' && (
            <button aria-label={`Remove network ${network}`} onClick={() => { removeNetwork(round.id, network); setStatus(null); }} className="p-1 rounded-full hover:bg-slate-100 cursor-pointer"><X className="w-3.5 h-3.5" /></button>
          )}
        </div>
      ))}
      {networks.length > 0 && refused.size > 0 && (
        <div role="alert" className="p-3 rounded-xl bg-rose-50 space-y-3 text-xs text-slate-900">
          <p>These candidates scanned the QR code from another network. If they are here with you, allow it.</p>
          {[...refused].map(([network, people]) => (
            <div key={network} className="space-y-1.5">
              <p><strong>{people.map((rs) => rs.studentName).join(', ')}</strong><br />{network}</p>
              <button
                onClick={() => { allowNetworkOf(round.id, people[0].sapId); setStatus('Allowed. Their phone tries again by itself while the QR code is in view.'); }}
                className="bg-[#0B132B] text-white font-bold px-3 py-2 rounded-xl cursor-pointer"
              >
                Allow this network
              </button>
            </div>
          ))}
        </div>
      )}
      {asking ? (
        <div role="group" aria-label="Confirm the venue Wi-Fi" className="p-3 rounded-xl bg-amber-50 space-y-2 text-xs text-slate-900">
          <p>Is this device on the venue Wi-Fi now, with mobile data and VPN off? Only candidates on the same Wi-Fi will be able to mark attendance.</p>
          <div className="flex gap-3">
            <button autoFocus onClick={useThisNetwork} className="bg-[#0B132B] text-white font-bold px-3 py-2 rounded-xl cursor-pointer">Yes, use it</button>
            <button onClick={() => setAsking(false)} className="font-bold px-3 py-2 cursor-pointer">Cancel</button>
          </div>
        </div>
      ) : (
        <button onClick={askFirst} className={linkClass}>{networks.length > 0 ? 'Add the Wi-Fi I am on' : 'Use the Wi-Fi I am on'}</button>
      )}
      {status && <p role="status" className="text-xs font-bold text-slate-700">{status}</p>}
    </div>
  );
};

export const RoundInfoPanel: React.FC<{ round: Round }> = ({ round }) => (
  <div className={cardClass}>
    <div>
      {venuesOf(round).map((v) => <div key={v} className="font-extrabold text-slate-900">{v}</div>)}
      <div className="text-xs text-slate-600">{round.date}, {round.startTime} to {round.endTime}</div>
    </div>
    <VenueLocation round={round} />
    <VenueWifi round={round} />
  </div>
);
