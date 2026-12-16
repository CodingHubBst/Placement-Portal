import React from 'react';
import { PortalProvider, usePortal } from './context/PortalContext';
import { Sidebar } from './components/layout/Sidebar';
import { TopHeader } from './components/layout/TopHeader';

import { CommandCenterView } from './components/views/CommandCenterView';
import { CompaniesView } from './components/views/CompaniesView';
import { RoundsView } from './components/views/RoundsView';
import { AttendanceView } from './components/views/AttendanceView';
import { SPRRotationView } from './components/views/SPRRotationView';
import { ReportsView } from './components/views/ReportsView';
import { AccountsView } from './components/views/AccountsView';
import { SettingsView } from './components/views/SettingsView';
import { StudentPortalView } from './components/views/StudentPortalView';
import { SPRPortalView } from './components/views/SPRPortalView';

import { CandidateMobileScanView } from './components/views/CandidateMobileScanView';
import { Activate, AuthCard, SignIn } from './components/auth/SignIn';
import { fetchUser, post, SIGNED_OUT_EVENT, type SignedInUser } from './lib/api';
import type { UserRole } from './types';

const readLink = (name: string) => new URLSearchParams(window.location.hash.replace(/^#\/?/, '')).get(name);
const clearLink = () => window.history.replaceState(null, '', window.location.pathname);

const MainContent: React.FC = () => {
  const { activeTab, currentRole } = usePortal();

  const renderActiveView = () => {
    // If student role selected
    if (currentRole === 'STUDENT') {
      return <StudentPortalView />;
    }

    // If SPR role selected
    if (currentRole === 'SPR') {
      return <SPRPortalView />;
    }

    switch (activeTab) {
      case 'command-center':
        return <CommandCenterView />;
      case 'companies':
        return <CompaniesView />;
      case 'rounds':
        return <RoundsView />;
      case 'attendance':
        return <AttendanceView />;
      case 'spr-rotation':
        return <SPRRotationView />;
      case 'reports':
        return <ReportsView />;
      case 'accounts':
        return <AccountsView />;
      case 'settings':
        return <SettingsView />;
      default:
        return <SPRRotationView />;
    }
  };

  return (
    <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-slate-50 bg-grid-canvas">
      <TopHeader />
      <main className="flex-1 overflow-y-auto p-4 md:p-8">
        <div className="max-w-7xl mx-auto">
          {renderActiveView()}
        </div>
      </main>
    </div>
  );
};

/** Shows the portal to people who are signed in, and the sign-in page to everyone else. */
const SignedInPortal: React.FC = () => {
  // undefined while checking, null when signed out
  const [user, setUser] = React.useState<SignedInUser | null | undefined>(undefined);
  const [role, setRole] = React.useState<UserRole | null>(null);
  const [offline, setOffline] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = () =>
      fetchUser().then(
        (found) => active && setUser(found),
        () => {
          if (!active) return;
          setOffline(true);
          timer = setTimeout(check, 3000);
        }
      );
    void check();
    const onSignedOut = () => setUser(null);
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut);
    };
  }, []);

  const signedIn = (found: SignedInUser) => {
    setRole(null);
    setUser(found);
  };
  const signOut = async () => {
    try {
      await post('/api/auth', { action: 'signOut' });
      setUser(null);
    } catch {
      window.alert('Could not sign out. Check your connection and try again.');
    }
  };

  if (user === undefined) {
    return <AuthCard title={offline ? 'Cannot reach the portal. Retrying…' : 'Loading…'}>{null}</AuthCard>;
  }
  if (!user) return <SignIn onSignedIn={signedIn} />;

  const currentRole = role && user.roles.includes(role) ? role : user.roles[0];
  if (!currentRole) {
    return (
      <AuthCard title="No placement record found">
        <p className="text-sm text-slate-600">
          You are signed in as {user.name}, but you are not on the student or SPR list. Please contact the placement cell.
        </p>
        <button onClick={signOut} className="text-xs font-bold text-slate-600 underline cursor-pointer">Sign out</button>
      </AuthCard>
    );
  }

  return (
    <PortalProvider key={`${user.login}:${currentRole}`} user={user} role={currentRole} onSwitchRole={setRole} onSignOut={signOut}>
      <div className="min-h-screen flex flex-col font-sans bg-slate-50 text-slate-900 antialiased">
        <div className="flex-1 flex overflow-hidden">
          <Sidebar />
          <MainContent />
        </div>
      </div>
    </PortalProvider>
  );
};

export function App() {
  const [scanToken, setScanToken] = React.useState(() => readLink('scan'));
  const [inviteToken, setInviteToken] = React.useState(() => readLink('activate'));

  React.useEffect(() => {
    const handleUrlChange = () => {
      setScanToken(readLink('scan'));
      setInviteToken(readLink('activate'));
    };
    window.addEventListener('hashchange', handleUrlChange);
    return () => window.removeEventListener('hashchange', handleUrlChange);
  }, []);

  if (scanToken) return <CandidateMobileScanView key={scanToken} token={scanToken} />;

  if (inviteToken) {
    const leave = () => {
      clearLink();
      setInviteToken(null);
    };
    return <Activate key={inviteToken} token={inviteToken} onSignedIn={leave} onCancel={leave} />;
  }
  return <SignedInPortal />;
}

export default App;
