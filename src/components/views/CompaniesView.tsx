import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { usePortal } from '../../context/PortalContext';

export const CompaniesView: React.FC = () => {
  const { companies, rounds, addCompany, deleteCompany } = usePortal();
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const exists = companies.some((c) => c.name.toLowerCase() === trimmed.toLowerCase());

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed || exists) return;
    addCompany(trimmed);
    setName('');
  };

  const remove = (id: string, companyName: string, roundCount: number) => {
    const warning = roundCount > 0 ? ` Its ${roundCount} round(s), with their attendance and SPR duties, will be permanently deleted.` : '';
    if (window.confirm(`Remove ${companyName}?${warning}`)) deleteCompany(id);
  };

  return (
    <div className="space-y-6 pb-12 max-w-2xl">
      <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">Companies</h2>

      <form onSubmit={submit} className="space-y-2">
        <div className="flex gap-3">
          <input aria-label="Company name" placeholder="Company name" value={name} onChange={(e) => setName(e.target.value)} className="flex-1 min-w-0 bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm font-medium outline-none focus:ring-2 focus:ring-amber-500" />
          <button type="submit" disabled={!trimmed || exists} className="inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-slate-950 text-sm font-extrabold px-4 py-2.5 rounded-xl cursor-pointer">
            <Plus className="w-4 h-4" /> Add
          </button>
        </div>
        {trimmed && exists && <p className="text-xs font-bold text-rose-700">{trimmed} is already on the list.</p>}
      </form>

      {companies.length === 0 ? (
        <p className="text-sm text-slate-500">No companies yet. Add the first one above.</p>
      ) : (
        <ul className="bg-white rounded-3xl border border-slate-100 shadow-sm divide-y divide-slate-100">
          {companies.map((c) => {
            const roundCount = rounds.filter((r) => r.companyId === c.id).length;
            return (
              <li key={c.id} className="flex items-center justify-between px-5 py-3">
                <span className="text-sm font-bold text-slate-900">{c.name}</span>
                <button aria-label={`Remove ${c.name}`} onClick={() => remove(c.id, c.name, roundCount)} className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl cursor-pointer">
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
