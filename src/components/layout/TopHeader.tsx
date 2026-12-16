import React, { useState } from 'react';
import { ChevronDown, ShieldCheck, UserCheck, GraduationCap, LogOut, Users } from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import { UserRole } from '../../types';

const TITLES: Record<string, string> = {
  companies: 'Companies',
  attendance: 'Attendance',
  'spr-rotation': 'SPR rotation',
  accounts: 'Accounts',
  'student-dashboard': 'My rounds',
  'spr-dashboard': 'My duties',
};

const ROLES: { id: UserRole; label: string; icon: typeof ShieldCheck }[] = [
  { id: 'PLACEMENT_OFFICER', label: 'Placement officer', icon: ShieldCheck },
  { id: 'SPR', label: 'Student rep (SPR)', icon: UserCheck },
  { id: 'STUDENT', label: 'Student', icon: GraduationCap },
];

const itemClass = 'w-full flex items-center space-x-2.5 px-3 py-2 rounded-xl text-xs font-bold text-left cursor-pointer';

export const TopHeader: React.FC = () => {
  const { activeTab, setActiveTab, user, currentRole, setCurrentRole, signOut } = usePortal();
  const [showMenu, setShowMenu] = useState(false);
  const myRoles = ROLES.filter((r) => user.roles.includes(r.id));
  const initials = user.name.split(/\s+/).map((n) => n[0]).slice(0, 2).join('').toUpperCase();

  return (
    <header className="h-16 bg-white border-b border-slate-200/80 px-4 md:px-8 flex items-center justify-between z-20 select-none">
      <h1 className="text-xl font-bold text-slate-900 tracking-tight">{TITLES[activeTab]}</h1>

      <div className="relative">
        <button
          type="button"
          aria-label="Account menu"
          aria-expanded={showMenu}
          onClick={() => setShowMenu(!showMenu)}
          className="flex items-center space-x-3 cursor-pointer p-1 rounded-xl hover:bg-slate-50 transition-colors"
        >
          <div className="w-9 h-9 bg-[#0B132B] text-white rounded-full flex items-center justify-center font-bold text-xs">{initials}</div>
          <div className="text-left hidden md:block">
            <div className="text-xs font-bold text-slate-900 leading-tight">{user.name}</div>
            <div className="text-xs font-medium text-slate-500">{user.sapId ? `SAP ID: ${user.sapId}` : 'Placement cell'}</div>
          </div>
          <ChevronDown className="w-4 h-4 text-slate-400" />
        </button>

        {showMenu && (
          <div className="absolute right-0 mt-3 w-56 bg-white rounded-2xl shadow-xl border border-slate-100 p-3 z-50 space-y-1">
            {myRoles.length > 1 && myRoles.map(({ id, label, icon: Icon }) => (
              <button key={id} onClick={() => setCurrentRole(id)} className={`${itemClass} ${currentRole === id ? 'bg-[#0B132B] text-amber-400' : 'text-slate-700 hover:bg-slate-100'}`}>
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
            {currentRole === 'PLACEMENT_OFFICER' && (
              <button onClick={() => { setActiveTab('accounts'); setShowMenu(false); }} className={`${itemClass} text-slate-700 hover:bg-slate-100`}>
                <Users className="w-4 h-4 shrink-0" />
                <span>Accounts</span>
              </button>
            )}
            <button onClick={signOut} className={`${itemClass} text-slate-700 hover:bg-slate-100`}>
              <LogOut className="w-4 h-4 shrink-0" />
              <span>Sign out</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
