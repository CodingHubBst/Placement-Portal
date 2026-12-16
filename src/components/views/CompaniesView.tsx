import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import { showVenues } from '../../utils/venues';
import { RoundFields, cleanRound, emptyRound, hasBadTimes, inputClass, labelClass } from '../RoundFields';

const MAX_ROUNDS = 10;

const AddCompanyForm: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { companies, addCompany, setActiveTab } = usePortal();
  const [name, setName] = useState('');
  // Rounds beyond the chosen number are kept, so lowering it by mistake loses nothing.
  const [drafts, setDrafts] = useState([emptyRound(1)]);
  const [count, setCount] = useState(1);
  const trimmed = name.trim();
  const exists = companies.some((c) => c.name.toLowerCase() === trimmed.toLowerCase());
  const chosen = drafts.slice(0, count);

  const changeCount = (value: number) => {
    setDrafts((prev) => [
      ...prev,
      ...Array.from({ length: Math.max(0, value - prev.length) }, (_, i) => emptyRound(prev.length + i + 1)),
    ]);
    setCount(value);
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed || exists || chosen.some(hasBadTimes)) return;
    addCompany(trimmed, chosen.map(cleanRound));
    setActiveTab('attendance');
  };

  return (
    <form onSubmit={submit} className="bg-white rounded-3xl border border-slate-100 shadow-sm p-6 space-y-5">
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_10rem] gap-3">
        <label className={labelClass}>
          <span>Company name</span>
          <input required autoFocus pattern=".*\S.*" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </label>
        <label className={labelClass}>
          <span>Number of rounds</span>
          <select value={count} onChange={(e) => changeCount(Number(e.target.value))} className={inputClass}>
            {Array.from({ length: MAX_ROUNDS }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          </select>
        </label>
      </div>
      {exists && <p role="alert" className="text-xs font-bold text-rose-700">{trimmed} is already on the list. Use Add round on the Attendance page instead.</p>}

      {chosen.map((draft, i) => (
        <fieldset key={i} className="bg-slate-50 rounded-2xl border border-slate-200 p-4">
          <legend className="px-2 text-sm font-extrabold text-slate-900">Round {i + 1}</legend>
          <RoundFields draft={draft} onChange={(next) => setDrafts((prev) => prev.map((d, j) => (j === i ? next : d)))} />
        </fieldset>
      ))}
      <p className="text-xs text-slate-600">SPRs are picked at random for each round. Nobody gets a second duty until everyone has done one.</p>

      <div className="flex justify-end gap-3">
        <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 cursor-pointer">Cancel</button>
        <button type="submit" className="px-5 py-2.5 bg-[#0B132B] hover:bg-slate-800 text-white text-sm font-bold rounded-xl cursor-pointer">Save company</button>
      </div>
    </form>
  );
};

export const CompaniesView: React.FC = () => {
  const { companies, rounds, deleteCompany } = usePortal();
  const [adding, setAdding] = useState(false);

  const remove = (id: string, name: string, roundCount: number) => {
    const warning = roundCount > 0
      ? ` Its ${roundCount} round(s) and their attendance will be permanently deleted, and SPRs get their turn back for duties that have not happened yet.`
      : '';
    if (window.confirm(`Remove ${name}?${warning}`)) deleteCompany(id);
  };

  return (
    <div className="space-y-6 pb-12 max-w-3xl">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">Companies</h2>
        {!adding && (
          <button onClick={() => setAdding(true)} className="inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-slate-950 text-sm font-extrabold px-4 py-2.5 rounded-xl cursor-pointer whitespace-nowrap">
            <Plus className="w-4 h-4" /> Add company
          </button>
        )}
      </div>

      {adding && <AddCompanyForm onClose={() => setAdding(false)} />}

      {companies.length === 0 ? (
        !adding && <p className="text-sm text-slate-600">No companies yet. Choose Add company to enter the first one.</p>
      ) : (
        <ul className="bg-white rounded-3xl border border-slate-100 shadow-sm divide-y divide-slate-100">
          {companies.map((c) => {
            const own = rounds.filter((r) => r.companyId === c.id).sort((a, b) => a.roundNumber - b.roundNumber);
            return (
              <li key={c.id} className="flex items-start justify-between gap-3 px-5 py-4">
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900">{c.name}</div>
                  {own.map((r) => <div key={r.id} className="text-xs text-slate-600 mt-1">{r.name}: {showVenues(r)}, {r.date}</div>)}
                </div>
                <button aria-label={`Remove ${c.name}`} onClick={() => remove(c.id, c.name, own.length)} className="p-2 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-xl cursor-pointer">
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
