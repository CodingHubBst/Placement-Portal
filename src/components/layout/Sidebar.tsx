import React from 'react';
import { Building2, UserCheck, RotateCw } from 'lucide-react';
import { usePortal } from '../../context/PortalContext';

const NAV = [
  { id: 'attendance', label: 'Attendance', icon: UserCheck },
  { id: 'spr-rotation', label: 'SPR rotation', icon: RotateCw },
  { id: 'companies', label: 'Companies', icon: Building2 },
];

/** Officers only: SPRs and students have a single page each. */
export const Sidebar: React.FC = () => {
  const { activeTab, setActiveTab, currentRole } = usePortal();
  if (currentRole !== 'PLACEMENT_OFFICER') return null;

  return (
    <aside className="w-16 md:w-64 bg-[#0B132B] text-white flex flex-col shrink-0 min-h-screen border-r border-slate-800 select-none">
      <div className="p-3 md:p-6 flex items-center space-x-3 border-b border-slate-800/60">
        <div className="w-10 h-10 bg-[#F59E0B] rounded-xl flex items-center justify-center font-black text-slate-950 text-xl shrink-0">
          UP
        </div>
        <div className="hidden md:block">
          <div className="font-extrabold text-lg tracking-tight text-white leading-tight">UPES</div>
          <div className="text-xs font-semibold text-slate-400">Placement cell</div>
        </div>
      </div>
      <nav className="p-3 md:px-4 md:py-6 space-y-1">
        {NAV.map(({ id, label, icon: Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              aria-label={label}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => setActiveTab(id)}
              className={`w-full flex items-center justify-center md:justify-start space-x-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all cursor-pointer ${
                isActive ? 'bg-slate-800/90 text-white font-semibold' : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-amber-400' : 'text-slate-400'}`} />
              <span className="hidden md:inline">{label}</span>
            </button>
          );
        })}
      </nav>
    </aside>
  );
};
