import React from 'react';
import { Plus, X } from 'lucide-react';
import type { RoundDraft } from '../context/PortalContext';
import { today } from '../utils/sprAllocationEngine';
import { cleanVenues } from '../utils/venues';

export const inputClass = 'w-full bg-white border border-slate-200 rounded-xl p-2.5 text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-amber-500';
export const labelClass = 'block text-xs font-bold text-slate-700 space-y-1';

export const emptyRound = (number: number): RoundDraft => ({
  name: `Round ${number}`, venues: [''], date: today(), startTime: '09:00', endTime: '17:00', sprsNeeded: 2,
});

export const hasBadTimes = (draft: RoundDraft) => draft.endTime <= draft.startTime;

export const cleanRound = (draft: RoundDraft): RoundDraft => ({ ...draft, name: draft.name.trim(), venues: cleanVenues(draft.venues) });

export const RoundFields: React.FC<{ draft: RoundDraft; onChange: (draft: RoundDraft) => void }> = ({ draft, onChange }) => {
  const setVenues = (venues: string[]) => onChange({ ...draft, venues });
  const field = (key: Exclude<keyof RoundDraft, 'venues'>) => ({
    required: true,
    className: inputClass,
    value: draft[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      onChange({ ...draft, [key]: key === 'sprsNeeded' ? Number(e.target.value) : e.target.value }),
  });

  return (
    <div className="space-y-3">
      <label className={labelClass}><span>Round name</span><input {...field('name')} pattern=".*\S.*" /></label>
      <div className="space-y-2">
        <div className="text-xs font-bold text-slate-700">{draft.venues.length > 1 ? 'Venues' : 'Venue'}</div>
        {draft.venues.map((venue, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              required
              pattern=".*\S.*"
              aria-label={`Venue ${i + 1}`}
              placeholder={`e.g. Block A, Lab ${i + 1}`}
              value={venue}
              onChange={(e) => setVenues(draft.venues.map((v, j) => (j === i ? e.target.value : v)))}
              className={inputClass}
            />
            {draft.venues.length > 1 && (
              <button type="button" aria-label={`Remove venue ${i + 1}`} onClick={() => setVenues(draft.venues.filter((_, j) => j !== i))} className="p-2 text-slate-500 hover:text-rose-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        ))}
        <button type="button" onClick={() => setVenues([...draft.venues, ''])} className="inline-flex items-center gap-1 text-xs font-bold text-amber-800 cursor-pointer">
          <Plus className="w-4 h-4" /> Add another venue
        </button>
        {draft.venues.length > 1 && <p className="text-xs text-slate-600">The SPRs are shared out evenly between the venues.</p>}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <label className={labelClass}><span>Date</span><input type="date" {...field('date')} /></label>
        <label className={labelClass}><span>Starts</span><input type="time" {...field('startTime')} /></label>
        <label className={labelClass}><span>Ends</span><input type="time" {...field('endTime')} /></label>
        <label className={labelClass}><span>{draft.venues.length > 1 ? 'SPRs in total' : 'SPRs needed'}</span><input type="number" min={0} max={50} {...field('sprsNeeded')} /></label>
      </div>
      {hasBadTimes(draft) && <p role="alert" className="text-xs font-bold text-rose-700">The end time must be after the start time.</p>}
    </div>
  );
};
