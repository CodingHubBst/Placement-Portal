import React from 'react';
import { usePortal } from '../context/PortalContext';
import { today } from '../utils/sprAllocationEngine';
import { venuesOf } from '../utils/venues';

/** One live attendance block per round, grouped by company. */
export const RoundBlocks: React.FC<{ onOpen?: (roundId: string) => void }> = ({ onOpen }) => {
  const { rounds, sprs, dutyAssignments } = usePortal();
  const groups = new Map<string, typeof rounds>();
  for (const r of rounds) groups.set(r.companyId, [...(groups.get(r.companyId) ?? []), r]);

  return (
    <div className="space-y-6">
      {[...groups.values()].map((group) => (
        <section key={group[0].companyId} className="space-y-3">
          <h3 className="text-lg font-extrabold text-slate-900">{group[0].companyName}</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {[...group].sort((a, b) => a.roundNumber - b.roundNumber).map((r) => {
              const onDuty = sprs.filter((s) => r.assignedSprIds.includes(s.id));
              const venues = venuesOf(r);
              const namesAt = (venue: string) =>
                onDuty
                  .filter((s) => venues.length === 1 || dutyAssignments.some((d) => d.roundId === r.id && d.sprId === s.id && d.venue === venue))
                  .map((s) => s.name)
                  .join(', ') || 'none';
              const short = r.date >= today() ? (r.sprsNeeded ?? 0) - onDuty.length : 0;
              const content = (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-extrabold text-slate-900">{r.name}</span>
                    <span className="text-sm font-extrabold text-emerald-700 whitespace-nowrap">{r.attendedCount} of {r.totalShortlisted} present</span>
                  </div>
                  <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div className="h-full bg-emerald-500" style={{ width: `${r.totalShortlisted ? Math.min(100, (r.attendedCount / r.totalShortlisted) * 100) : 0}%` }} />
                  </div>
                  <div className="text-xs text-slate-600">{r.date}, {r.startTime} to {r.endTime}</div>
                  {venues.map((venue) => (
                    <div key={venue} className="text-xs text-slate-600"><strong className="text-slate-900">{venue}</strong><br />SPRs: {namesAt(venue)}</div>
                  ))}
                  {short > 0 && <div className="text-xs font-bold text-amber-800">{short} more SPR{short > 1 ? 's' : ''} needed</div>}
                </>
              );
              const className = 'w-full text-left bg-white p-5 rounded-3xl border border-slate-100 shadow-sm space-y-3';
              return onOpen ? (
                <button key={r.id} onClick={() => onOpen(r.id)} className={`${className} hover:border-amber-400 cursor-pointer`}>{content}</button>
              ) : (
                <div key={r.id} className={className}>{content}</div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
};

export const LiveBadge: React.FC = () => (
  <span className="inline-flex items-center gap-2 text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full whitespace-nowrap">
    <span className="w-2 h-2 rounded-full bg-emerald-500" /> Live
  </span>
);
