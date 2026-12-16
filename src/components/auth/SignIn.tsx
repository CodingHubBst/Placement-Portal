import React, { useEffect, useState } from 'react';
import { errorText, post, type SignedInUser } from '../../lib/api';

const inputClass =
  'w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-sm font-medium outline-none focus:ring-2 focus:ring-amber-500';
const buttonClass =
  'w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-slate-950 font-extrabold text-sm py-3 rounded-xl shadow-md transition-all cursor-pointer';

export const AuthCard: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="min-h-screen flex items-center justify-center bg-slate-50 bg-grid-canvas p-4 font-sans">
    <main className="bg-white rounded-3xl w-full max-w-sm p-8 shadow-xl border border-slate-100 space-y-6">
      <div className="flex items-center space-x-3">
        <div className="w-10 h-10 bg-amber-500 rounded-xl flex items-center justify-center font-black text-slate-950 text-xl">UP</div>
        <div className="text-xs font-bold text-slate-500">UPES Placement Portal</div>
      </div>
      <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">{title}</h1>
      {children}
    </main>
  </div>
);

const ErrorText: React.FC<{ children: string | null }> = ({ children }) =>
  children ? <p role="alert" className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">{children}.</p> : null;

export const SignIn: React.FC<{ onSignedIn: (user: SignedInUser) => void }> = ({ onSignedIn }) => {
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSignedIn((await post<{ user: SignedInUser }>('/api/auth', { action: 'signIn', login, password })).user);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <AuthCard title="Sign in">
      <form onSubmit={submit} className="space-y-4">
        <label className="block text-xs font-bold text-slate-700 space-y-1">
          <span>SAP ID, or email for officers</span>
          <input className={inputClass} value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" autoCapitalize="none" required autoFocus />
        </label>
        <label className="block text-xs font-bold text-slate-700 space-y-1">
          <span>Password</span>
          <input className={inputClass} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        </label>
        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={busy} className={buttonClass}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <p className="text-xs text-slate-500">No account yet, or forgot your password? Ask the placement cell for a setup link.</p>
    </AuthCard>
  );
};

export const Activate: React.FC<{ token: string; onSignedIn: (user: SignedInUser) => void; onCancel: () => void }> = ({
  token,
  onSignedIn,
  onCancel,
}) => {
  const [invite, setInvite] = useState<{ login: string; name: string } | null>(null);
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    post<{ login: string; name: string }>('/api/auth', { action: 'readInvite', token })
      .then((found) => active && setInvite(found))
      .catch((err) => active && setError(errorText(err)));
    return () => {
      active = false;
    };
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (password !== repeat) return setError('The two passwords do not match');
    setBusy(true);
    setError(null);
    try {
      onSignedIn((await post<{ user: SignedInUser }>('/api/auth', { action: 'activate', token, password })).user);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <AuthCard title={invite ? `Welcome, ${invite.name}` : 'Set up your account'}>
      {invite ? (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-slate-600">
            Choose a password. You will sign in with <strong className="text-slate-900">{invite.login}</strong>.
          </p>
          <input type="hidden" name="username" autoComplete="username" value={invite.login} readOnly />
          <label className="block text-xs font-bold text-slate-700 space-y-1">
            <span>Password (at least 10 characters)</span>
            <input className={inputClass} type="password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
          </label>
          <label className="block text-xs font-bold text-slate-700 space-y-1">
            <span>Repeat password</span>
            <input className={inputClass} type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} autoComplete="new-password" required />
          </label>
          <ErrorText>{error}</ErrorText>
          <button type="submit" disabled={busy} className={buttonClass}>{busy ? 'Saving…' : 'Save and sign in'}</button>
        </form>
      ) : (
        <>
          {error ? <ErrorText>{error}</ErrorText> : <p className="text-sm text-slate-500">Checking your link…</p>}
          <button onClick={onCancel} className="text-xs font-bold text-slate-600 underline cursor-pointer">Go to sign in</button>
        </>
      )}
    </AuthCard>
  );
};
