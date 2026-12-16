import React, { useState } from 'react';
import { usePortal } from '../../context/PortalContext';
import type { Round } from '../../types';
import { venuesOf } from '../../utils/venues';
import { RoundFields, cleanRound, emptyRound, hasBadTimes, inputClass, labelClass } from '../RoundFields';

/** Adds a round to a company, or edits `round`. */
export const RoundModal: React.FC<{ round?: Round; onClose: () => void; onSaved: (roundId: string) => void }> = ({ round, onClose, onSaved }) => {
  const { companies, rounds, createRound, updateRound } = usePortal();
  const nextNumber = (id: string) => rounds.filter((r) => r.companyId === id).length + 1;
  const [companyId, setCompanyId] = useState(round?.companyId ?? companies[0]?.id ?? '');
  const [draft, setDraft] = useState(() =>
    round
      ? { name: round.name, venues: venuesOf(round), date: round.date, startTime: round.startTime, endTime: round.endTime, sprsNeeded: round.sprsNeeded ?? round.assignedSprIds.length }
      : emptyRound(nextNumber(companyId))
  );

  const chooseCompany = (id: string) => {
    if (draft.name === `Round ${nextNumber(companyId)}`) setDraft({ ...draft, name: `Round ${nextNumber(id)}` });
    setCompanyId(id);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (hasBadTimes(draft)) return;
    if (round) {
      updateRound(round.id, cleanRound(draft));
      onSaved(round.id);
    } else {
      onSaved(createRound(companyId, cleanRound(draft)));
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-950/60 flex items-center justify-center p-4 z-50">
      <form onSubmit={submit} className="bg-white rounded-3xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 shadow-2xl space-y-4">
        <h3 className="text-lg font-extrabold text-slate-900">{round ? `Edit ${round.companyName}, ${round.name}` : 'Add round'}</h3>
        {!round && (
          <label className={labelClass}>
            <span>Company</span>
            <select required value={companyId} onChange={(e) => chooseCompany(e.target.value)} className={inputClass}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <RoundFields draft={draft} onChange={setDraft} />
        <div className="flex justify-end gap-3 pt-2">
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 cursor-pointer">Cancel</button>
          <button type="submit" className="px-5 py-2.5 bg-[#0B132B] hover:bg-slate-800 text-white text-sm font-bold rounded-xl cursor-pointer">{round ? 'Save' : 'Add round'}</button>
        </div>
      </form>
    </div>
  );
};
