import React, { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { errorText, post, request } from '../../lib/api';

interface Account {
  login: string;
  name: string;
  role: 'Officer' | 'SPR' | 'Student';
  active: boolean;
}
interface Invite {
  login: string;
  name: string;
  token: string;
}

const PAGE = 100;
const linkFor = (invite: Invite) => `${window.location.origin}/#activate=${invite.token}`;

const smallButton =
  'text-xs font-bold px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer disabled:opacity-60';

export const AccountsView: React.FC = () => {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [link, setLink] = useState<Invite | null>(null);
  const [copied, setCopied] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [officerName, setOfficerName] = useState('');
  const [officerEmail, setOfficerEmail] = useState('');

  const load = useCallback(async () => {
    setAccounts((await (await request('/api/accounts')).json()).accounts);
  }, []);

  useEffect(() => {
    load().catch((err) => setError(errorText(err)));
  }, [load]);

  const run = async (body: object, done: (invites: Invite[]) => void) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    setLink(null);
    setCopied(false);
    try {
      done((await post<{ invites: Invite[] }>('/api/accounts', body)).invites);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  };

  const addOfficer = (e: React.FormEvent) => {
    e.preventDefault();
    void run({ action: 'inviteOfficer', name: officerName, login: officerEmail }, ([invite]) => {
      setLink(invite);
      setOfficerName('');
      setOfficerEmail('');
    });
  };

  const inviteStudents = () =>
    run({ action: 'inviteMissingStudents' }, (invites) => {
      if (invites.length === 0) return setMessage('Every student and SPR already has an account.');
      const sheet = XLSX.utils.json_to_sheet(
        invites.map((i) => ({ 'SAP ID': i.login, Name: i.name, 'Personal setup link': linkFor(i) }))
      );
      const book = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(book, sheet, 'Setup links');
      XLSX.writeFile(book, 'UPES_Portal_Setup_Links.xlsx');
      setMessage(`Created ${invites.length} accounts. Their links are in the file that just downloaded. They cannot be shown again, so keep it safe and send each person only their own.`);
    });

  const matches = (accounts ?? []).filter((a) =>
    `${a.name} ${a.login}`.toLowerCase().includes(search.trim().toLowerCase())
  );

  return (
    <div className="space-y-6 pb-12">
      <div>
        <h2 className="text-3xl font-extrabold text-slate-900 tracking-tight mb-2">Accounts</h2>
        <p className="text-sm font-medium text-slate-500 max-w-2xl">
          Each person gets a one-time link to choose their own password. Students and SPRs only see their own records.
        </p>
      </div>

      {error && <p role="alert" className="text-sm font-bold text-rose-800 bg-rose-50 border border-rose-200 rounded-2xl p-4">{error}.</p>}
      {message && <p role="status" className="text-sm font-medium text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-2xl p-4">{message}</p>}
      {link && (
        <div role="status" className="bg-amber-50 border border-amber-200 rounded-2xl p-4 space-y-3 text-sm text-amber-950">
          <p>Send this link to <strong>{link.name}</strong> only. It works once, for 7 days, and will not be shown again.</p>
          <div className="flex items-center gap-2">
            <input readOnly value={linkFor(link)} onFocus={(e) => e.target.select()} aria-label="Setup link" className="flex-1 min-w-0 bg-white border border-amber-200 rounded-xl p-2 text-xs font-mono" />
            <button className={smallButton} onClick={() => navigator.clipboard.writeText(linkFor(link)).then(() => setCopied(true))}>
              {copied ? 'Copied' : 'Copy link'}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={addOfficer} className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm space-y-3">
          <h3 className="text-lg font-extrabold text-slate-900">Add an officer</h3>
          <p className="text-xs text-slate-500">Officers can see and change everything, including accounts.</p>
          <input required aria-label="Officer name" placeholder="Full name" value={officerName} onChange={(e) => setOfficerName(e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-sm" />
          <input required type="email" aria-label="Officer email" placeholder="Email address" value={officerEmail} onChange={(e) => setOfficerEmail(e.target.value)} className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-sm" />
          <button disabled={busy} className="bg-[#0B132B] hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-bold px-4 py-2.5 rounded-xl cursor-pointer">Create setup link</button>
        </form>

        <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm space-y-3">
          <h3 className="text-lg font-extrabold text-slate-900">Add students and SPRs</h3>
          <p className="text-xs text-slate-500">
            Creates an account for every student and SPR who has none, and downloads an Excel file with a setup link for each.
          </p>
          <button disabled={busy} onClick={inviteStudents} className="bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-slate-950 text-xs font-extrabold px-4 py-2.5 rounded-xl cursor-pointer">
            Create accounts and download links
          </button>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-100 shadow-sm p-6 space-y-4">
        <input aria-label="Search accounts" placeholder="Search by name, SAP ID or email" value={search} onChange={(e) => setSearch(e.target.value)} className="w-full md:w-80 bg-slate-50 text-sm rounded-xl px-4 py-2 border border-slate-200 outline-none" />
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-500 font-bold">
              <tr>
                <th className="p-3">Name</th>
                <th className="p-3">Signs in with</th>
                <th className="p-3">Role</th>
                <th className="p-3">Status</th>
                <th className="p-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {matches.slice(0, PAGE).map((a) => (
                <tr key={a.login}>
                  <td className="p-3 font-bold text-slate-900">{a.name}</td>
                  <td className="p-3 font-mono text-slate-600">{a.login}</td>
                  <td className="p-3 text-slate-600">{a.role}</td>
                  <td className="p-3 text-slate-600">{a.active ? 'Active' : 'Waiting for setup'}</td>
                  <td className="p-3 text-right whitespace-nowrap space-x-2">
                    <button disabled={busy} className={smallButton} onClick={() => run({ action: 'reset', login: a.login }, ([invite]) => setLink(invite))}>New setup link</button>
                    <button
                      disabled={busy}
                      className={`${smallButton} !text-rose-700`}
                      onClick={() => window.confirm(`Remove ${a.name}'s account? They will be signed out. Their placement records are kept.`) && run({ action: 'remove', login: a.login }, () => setMessage(`Removed ${a.name}'s account.`))}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {accounts && matches.length === 0 && <p className="p-4 text-sm text-slate-500">No accounts match.</p>}
          {matches.length > PAGE && <p className="p-4 text-xs text-slate-500">Showing the first {PAGE} of {matches.length}. Search to find others.</p>}
        </div>
      </div>
    </div>
  );
};
