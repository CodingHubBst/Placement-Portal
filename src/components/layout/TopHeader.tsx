import React, { useState } from 'react';
import { Bell, ChevronDown, CheckCircle2, ShieldCheck, UserCheck, GraduationCap, LogOut } from 'lucide-react';
import { usePortal } from '../../context/PortalContext';
import { UserRole } from '../../types';

export const TopHeader: React.FC = () => {
  const { activeTab, user, currentRole, setCurrentRole, signOut, notifications } = usePortal();
  const [showNotifications, setShowNotifications] = useState(false);
  const [showProfileMenu, setShowProfileMenu] = useState(false);

  const getPageTitle = () => {
    switch (activeTab) {
      case 'command-center': return 'Command center';
      case 'companies': return 'Companies';
      case 'rounds': return 'Rounds';
      case 'attendance': return 'Attendance';
      case 'spr-rotation': return 'SPR rotation';
      case 'reports': return 'Reports';
      case 'accounts': return 'Accounts';
      case 'settings': return 'Portal settings';
      case 'student-dashboard': return 'My Passport & Drives';
      case 'student-scan': return 'QR Attendance Scan';
      case 'student-offers': return 'My Offers & CTC';
      case 'spr-dashboard': return 'My Duties & Rotation';
      case 'spr-scanner': return 'QR Candidate Verifier';
      default: return 'Placement Portal';
    }
  };

  const roleOptions: { id: UserRole; label: string; icon: typeof ShieldCheck }[] = [
    { id: 'PLACEMENT_OFFICER', label: 'Placement officer', icon: ShieldCheck },
    { id: 'SPR', label: 'Student rep (SPR)', icon: UserCheck },
    { id: 'STUDENT', label: 'Student', icon: GraduationCap },
  ];
  const myRoles = roleOptions.filter((r) => user.roles.includes(r.id));

  const profile = {
    name: user.name,
    title: user.sapId ? `SAP ID: ${user.sapId}` : 'Placement cell',
    initials: user.name.split(/\s+/).map((n) => n[0]).slice(0, 2).join('').toUpperCase(),
  };

  return (
    <header className="h-16 bg-white border-b border-slate-200/80 px-4 md:px-8 flex items-center justify-between z-20 select-none">
      {/* Page Title & Breadcrumb */}
      <div>
        <div className="text-[10px] uppercase font-bold tracking-widest text-slate-400">
          UPES PLACEMENT PORTAL
        </div>
        <h1 className="text-xl font-bold text-slate-900 tracking-tight">
          {getPageTitle()}
        </h1>
      </div>

      {/* Right Controls */}
      <div className="flex items-center space-x-5">
        {/* Season Live Status Badge */}
        <div className="hidden md:flex items-center space-x-2 bg-emerald-50 text-emerald-700 text-xs font-semibold px-3 py-1.5 rounded-full border border-emerald-200/60 shadow-xs">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span>Season live</span>
        </div>

        {/* Notifications Bell */}
        <div className="relative">
          <button
            onClick={() => {
              setShowNotifications(!showNotifications);
              setShowProfileMenu(false);
            }}
            className="p-2 rounded-full hover:bg-slate-100 text-slate-500 relative transition-colors"
          >
            <Bell className="w-5 h-5" />
            {notifications.length > 0 && (
              <span className="absolute top-1 right-1 w-2.5 h-2.5 bg-amber-500 rounded-full ring-2 ring-white" />
            )}
          </button>

          {/* Notifications Drawer Dropdown */}
          {showNotifications && (
            <div className="absolute right-0 mt-3 w-80 bg-white rounded-2xl shadow-xl border border-slate-100 p-4 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-3">
                <span className="text-xs font-bold text-slate-900">Notifications</span>
                <span className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full font-semibold">
                  {notifications.length} New
                </span>
              </div>
              <div className="space-y-2.5 max-h-64 overflow-y-auto">
                {notifications.map((note, idx) => (
                  <div key={idx} className="flex items-start space-x-2.5 text-xs text-slate-600 p-2 hover:bg-slate-50 rounded-xl transition-colors">
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                    <span>{note}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="h-6 w-px bg-slate-200" />

        {/* User Profile Pill with Role Switching Dropdown */}
        <div className="relative">
          <button
            type="button"
            aria-label="Account menu"
            aria-expanded={showProfileMenu}
            onClick={() => {
              setShowProfileMenu(!showProfileMenu);
              setShowNotifications(false);
            }}
            className="flex items-center space-x-3 cursor-pointer group p-1 rounded-xl hover:bg-slate-50 transition-colors"
          >
            <div className="w-9 h-9 bg-[#0B132B] text-white rounded-full flex items-center justify-center font-bold text-xs shadow-sm group-hover:ring-2 group-hover:ring-amber-500 transition-all">
              {profile.initials}
            </div>
            <div className="text-left hidden md:block">
              <div className="text-xs font-bold text-slate-900 leading-tight">
                {profile.name}
              </div>
              <div className="text-[11px] font-medium text-slate-400">
                {profile.title}
              </div>
            </div>
            <ChevronDown className="w-4 h-4 text-slate-400 group-hover:text-slate-600 transition-colors" />
          </button>

          {/* Profile & Role Switcher Dropdown */}
          {showProfileMenu && (
            <div className="absolute right-0 mt-3 w-64 bg-white rounded-2xl shadow-xl border border-slate-100 p-3 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
              <div className="space-y-1">
                {myRoles.length > 1 && myRoles.map((r) => {
                  const Icon = r.icon;
                  return (
                    <button
                      key={r.id}
                      onClick={() => setCurrentRole(r.id)}
                      className={`w-full flex items-center space-x-2.5 px-3 py-2 rounded-xl text-xs font-bold transition-all text-left cursor-pointer ${
                        currentRole === r.id ? 'bg-[#0B132B] text-amber-400' : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{r.label}</span>
                    </button>
                  );
                })}
                <button
                  onClick={signOut}
                  className="w-full flex items-center space-x-2.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-700 hover:bg-slate-100 text-left cursor-pointer"
                >
                  <LogOut className="w-4 h-4 shrink-0" />
                  <span>Sign out</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};
