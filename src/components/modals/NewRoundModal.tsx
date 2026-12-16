import React, { useState } from 'react';
import { usePortal } from '../../context/PortalContext';

const inputClass = 'w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-sm font-medium outline-none focus:ring-2 focus:ring-amber-500';
const labelClass = 'block text-xs font-bold text-slate-700 space-y-1';

const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time

/** Creates the round that attendance is taken for, and puts SPRs on duty for it. */
export const NewRoundModal: React.FC<{ onClose: () => void; onCreated: (roundId: string) => void }> = ({ onClose, onCreated }) => {
  const { companies, sprs, createRound } = usePortal();
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? '');
  const [name, setName] = useState('');
  const [date, setDate] = useState(today);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');
  const [venue, setVenue] = useState('');
  const [sprsNeeded, setSprsNeeded] = useState(Math.min(3, sprs.length));
  const badTimes = endTime <= startTime;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const company = companies.find((c) => c.id === companyId);
    if (!company || badTimes) return;
    onCreated(
      createRound({ companyId, companyName: company.name, name: name.trim(), date, startTime, endTime, venue: venue.trim(), sprsNeeded }, [])
    );
  };

  return (
    <div className="fixed inset-0 bg-slate-950/60 flex items-center justify-center p-4 z-50">
      <form onSubmit={submit} className="bg-white rounded-3xl max-w-md w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
        <h3 className="text-lg font-extrabold text-slate-900">New round</h3>

        <label className={labelClass}>
          <span>Company</span>
          <select required value={companyId} onChange={(e) => setCompanyId(e.target.value)} className={inputClass}>
            {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className={labelClass}>
          <span>Round name</span>
          <input required autoFocus placeholder="e.g. Technical interview" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </label>
        <label className={labelClass}>
          <span>Venue</span>
          <input required placeholder="e.g. Block A, Lab 1" value={venue} onChange={(e) => setVenue(e.target.value)} className={inputClass} />
        </label>
        <div className="grid grid-cols-3 gap-3">
          <label className={labelClass}>
            <span>Date</span>
            <input required type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>
            <span>Starts</span>
            <input required type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className={inputClass} />
          </label>
          <label className={labelClass}>
            <span>Ends</span>
            <input required type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className={inputClass} />
          </label>
        </div>
        {badTimes && <p role="alert" className="text-xs font-bold text-rose-700">The end time must be after the start time.</p>}
        <label className={labelClass}>
          <span>SPRs on duty (of {sprs.length} registered)</span>
          <input required type="number" min={0} max={sprs.length} value={sprsNeeded} onChange={(e) => setSprsNeeded(Number(e.target.value))} className={inputClass} />
        </label>
        <p className="text-xs text-slate-500">SPRs are picked by rotation, starting with those who have done the fewest duties.</p>

        <div className="flex justify-end gap-3 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 cursor-pointer">Cancel</button>
          <button type="submit" className="px-5 py-2.5 bg-[#0B132B] hover:bg-slate-800 text-white text-sm font-bold rounded-xl cursor-pointer">Create round</button>
        </div>
      </form>
    </div>
  );
};
