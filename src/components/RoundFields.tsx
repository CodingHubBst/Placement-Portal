import React from 'react';
import type { RoundDraft } from '../context/PortalContext';
import { today } from '../utils/sprAllocationEngine';

export const inputClass = 'w-full bg-white border border-slate-200 rounded-xl p-2.5 text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-amber-500';
export const labelClass = 'block text-xs font-bold text-slate-700 space-y-1';

export const emptyRound = (number: number): RoundDraft => ({
  name: `Round ${number}`, venue: '', date: today(), startTime: '09:00', endTime: '17:00', sprsNeeded: 2,
});

export const hasBadTimes = (draft: RoundDraft) => draft.endTime <= draft.startTime;

export const cleanRound = (draft: RoundDraft): RoundDraft => ({ ...draft, name: draft.name.trim(), venue: draft.venue.trim() });

export const RoundFields: React.FC<{ draft: RoundDraft; onChange: (draft: RoundDraft) => void }> = ({ draft, onChange }) => {
  const field = (key: keyof RoundDraft) => ({
    required: true,
    className: inputClass,
    value: draft[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
      onChange({ ...draft, [key]: key === 'sprsNeeded' ? Number(e.target.value) : e.target.value }),
  });

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className={labelClass}><span>Round name</span><input {...field('name')} pattern=".*\S.*" /></label>
        <label className={labelClass}><span>Venue</span><input {...field('venue')} pattern=".*\S.*" placeholder="e.g. Block A, Lab 1" /></label>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <label className={labelClass}><span>Date</span><input type="date" {...field('date')} /></label>
        <label className={labelClass}><span>Starts</span><input type="time" {...field('startTime')} /></label>
        <label className={labelClass}><span>Ends</span><input type="time" {...field('endTime')} /></label>
        <label className={labelClass}><span>SPRs needed</span><input type="number" min={0} max={50} {...field('sprsNeeded')} /></label>
      </div>
      {hasBadTimes(draft) && <p role="alert" className="text-xs font-bold text-rose-700">The end time must be after the start time.</p>}
    </div>
  );
};
