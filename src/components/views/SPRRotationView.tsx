import React, { useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import type { SPR } from '../../types';
import { today } from '../../utils/sprAllocationEngine';
import { inputClass, labelClass } from '../RoundFields';

interface DialogProps {
  title: string;
  onSubmit: () => void;
  onClose: () => void;
  children: React.ReactNode;
}

const Dialog: React.FC<DialogProps> = ({ title, onSubmit, onClose, children }) => (
  <div className="fixed inset-0 bg-slate-950/60 flex items-center justify-center p-4 z-50">
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }} className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl space-y-4">
      <h3 className="text-lg font-extrabold text-slate-900">{title}</h3>
      {children}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onClose} className="px-4 py-2 text-sm font-bold text-slate-600 cursor-pointer">Cancel</button>
        <button type="submit" className="px-5 py-2.5 bg-[#0B132B] hover:bg-slate-800 text-white text-sm font-bold rounded-xl cursor-pointer">Save</button>
      </div>
    </form>
  </div>
);

/** "Name, SAP ID" per line; the SAP ID may be left out. */
const parsePeople = (text: string) =>
  text
    .split('\n')
    .map((line) => {
      const [name, sapId = ''] = line.split(/[,\t]/).map((part) => part.trim());
      return { name, sapId };
    })
    .filter((p) => p.name);

const AddSprs: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { sprs, addSprs } = usePortal();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const people = parsePeople(text);
    const owners = new Map(sprs.filter((s) => s.sapId).map((s) => [s.sapId, s.name.toLowerCase()]));
    for (const { name, sapId } of people) {
      if (!sapId) continue;
      const owner = owners.get(sapId);
      if (owner && owner !== name.toLowerCase()) {
        setError(`SAP ID ${sapId} is used for two different people.`);
        return;
      }
      owners.set(sapId, name.toLowerCase());
    }
    if (people.length) addSprs(people);
    onClose();
  };

  return (
    <Dialog title="Add SPRs" onSubmit={save} onClose={onClose}>
      <label className={labelClass}>
        <span>One person per line: name, SAP ID</span>
        <textarea required autoFocus rows={8} value={text} onChange={(e) => { setText(e.target.value); setError(null); }} placeholder={'Full name, 500123456\nFull name'} className={inputClass} />
      </label>
      <p className="text-xs text-slate-600">To fill in SAP IDs for people already on the list, paste their names again with the ID.</p>
      {error && <p role="alert" className="text-xs font-bold text-rose-700">{error}</p>}
    </Dialog>
  );
};

const EditSpr: React.FC<{ spr: SPR; onClose: () => void }> = ({ spr, onClose }) => {
  const { sprs, updateSpr } = usePortal();
  const [name, setName] = useState(spr.name);
  const [sapId, setSapId] = useState(spr.sapId);
  const taken = sapId.trim() !== '' && sprs.some((s) => s.id !== spr.id && s.sapId === sapId.trim());

  const save = () => {
    if (taken || !name.trim()) return;
    updateSpr(spr.id, { name: name.trim(), sapId: sapId.trim() });
    onClose();
  };

  return (
    <Dialog title="Edit SPR" onSubmit={save} onClose={onClose}>
      <label className={labelClass}><span>Name</span><input required value={name} onChange={(e) => setName(e.target.value)} className={inputClass} /></label>
      <label className={labelClass}><span>SAP ID</span><input value={sapId} onChange={(e) => setSapId(e.target.value)} className={inputClass} /></label>
      {taken && <p role="alert" className="text-xs font-bold text-rose-700">Another SPR already has this SAP ID.</p>}
    </Dialog>
  );
};

export const SPRRotationView: React.FC = () => {
  const { sprs, sprCycle, dutyAssignments, deleteSpr } = usePortal();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<SPR | null>(null);
  const [search, setSearch] = useState('');
  const done = sprs.filter((s) => s.usedInCurrentCycle).length;
  const withoutId = sprs.filter((s) => !s.sapId).length;
  const shown = sprs
    .filter((s) => `${s.name} ${s.sapId}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));

  const remove = (s: SPR) => {
    if (window.confirm(`Remove ${s.name} from the SPR list? They are also taken off upcoming rounds.`)) deleteSpr(s.id);
  };

  return (
    <div className="space-y-6 pb-12">
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight">SPR rotation</h2>
        <button onClick={() => setAdding(true)} className="inline-flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-slate-950 text-sm font-extrabold px-4 py-2.5 rounded-xl cursor-pointer whitespace-nowrap">
          <Plus className="w-4 h-4" /> Add SPRs
        </button>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-6 space-y-2">
        <div className="text-sm font-extrabold text-slate-900">Cycle {sprCycle.id}: {done} of {sprs.length} SPRs have had a duty</div>
        <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
          <div className="h-full bg-amber-500" style={{ width: `${sprs.length ? (done / sprs.length) * 100 : 0}%` }} />
        </div>
        <p className="text-xs text-slate-600">SPRs are picked at random. The next cycle starts once everyone has had a duty.</p>
        {withoutId > 0 && <p className="text-xs font-bold text-amber-800">{withoutId} SPR(s) have no SAP ID yet. They can be given duties, but need a SAP ID before they can sign in.</p>}
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-6 space-y-4">
        <input aria-label="Search SPRs" placeholder="Search by name or SAP ID" value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputClass} max-w-xs`} />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-slate-600 border-b border-slate-200">
              <tr>
                <th className="p-3">Name</th>
                <th className="p-3">SAP ID</th>
                <th className="p-3">Duties</th>
                <th className="p-3">This cycle</th>
                <th className="p-3">Rounds</th>
                <th className="p-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((s) => (
                <tr key={s.id} className="align-top">
                  <td className="p-3 font-bold text-slate-900">{s.name}</td>
                  <td className="p-3 text-slate-700 whitespace-nowrap">{s.sapId || 'Not set'}</td>
                  <td className="p-3 font-extrabold text-slate-900">{s.totalDuties}</td>
                  <td className="p-3">
                    <span className={`text-xs font-bold px-2.5 py-1 rounded-full whitespace-nowrap ${s.usedInCurrentCycle ? 'bg-slate-100 text-slate-700' : 'bg-emerald-50 text-emerald-800'}`}>
                      {s.usedInCurrentCycle ? 'Had a duty' : 'Still due'}
                    </span>
                  </td>
                  <td className="p-3 text-xs text-slate-600">
                    {dutyAssignments.filter((d) => d.sprId === s.id).map((d) => (
                      <div key={d.id}>{d.companyName}, {d.roundName} ({d.date}{d.date < today() ? ', done' : ''})</div>
                    ))}
                  </td>
                  <td className="p-3 whitespace-nowrap text-right">
                    <button aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)} className="p-2 text-slate-500 hover:bg-slate-100 rounded-xl cursor-pointer"><Pencil className="w-4 h-4" /></button>
                    <button aria-label={`Remove ${s.name}`} onClick={() => remove(s)} className="p-2 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-xl cursor-pointer"><Trash2 className="w-4 h-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {shown.length === 0 && <p className="p-3 text-sm text-slate-600">{sprs.length ? 'No SPR matches that search.' : 'No SPRs yet. Choose Add SPRs to paste your list.'}</p>}
        </div>
      </div>

      {adding && <AddSprs onClose={() => setAdding(false)} />}
      {editing && <EditSpr spr={editing} onClose={() => setEditing(null)} />}
    </div>
  );
};
