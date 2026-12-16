/**
 * End-to-end checks of the API against a real Postgres.
 * Writes test records, so it only runs against a local database:
 *   POSTGRES_URL=postgres://...@localhost:5432/test npm test
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as accountsApi from '../api/accounts.js';
import * as authApi from '../api/auth.js';
import * as scanApi from '../api/scan.js';
import { GET, POST } from '../api/state.js';
import { inviteOfficer } from '../server/auth.js';
import { db } from '../server/db.js';
import { diff, type PortalData } from '../src/lib/sync.js';

const host = new URL(process.env.POSTGRES_URL ?? 'postgres://unset').hostname;
assert.ok(host === 'localhost' || host === '127.0.0.1', 'Refusing to run: POSTGRES_URL must be a local database');

type Api = { GET?: (r: Request) => Promise<Response>; POST: (r: Request) => Promise<Response> };
const call = (api: Api, path: string, cookie: string, body?: object) => {
  const request = new Request(`http://localhost${path}`, {
    method: body ? 'POST' : 'GET', headers: { cookie }, body: body && JSON.stringify(body),
  });
  return body ? api.POST(request) : api.GET!(request);
};
const cookieOf = (response: Response) => response.headers.get('set-cookie')!.split(';')[0];
const auth = (body: object, cookie = '') => call(authApi, '/api/auth', cookie, body);
const PASSWORD = 'a long test password';

/** Goes through the real setup link, like a person would. */
async function activate(token: string) {
  const response = await auth({ action: 'activate', token, password: PASSWORD });
  assert.equal(response.status, 200);
  return cookieOf(response);
}

const stamp = Date.now();
const officerLogin = `officer-${stamp}@example.com`;
const officer = await activate((await inviteOfficer(officerLogin, 'Test Officer')).token);

const load = async (cookie = officer, role = 'PLACEMENT_OFFICER') =>
  (await (await call({ GET, POST }, `/api/state?role=${role}`, cookie)).json()) as { version: string; data: PortalData };
const get = (query: string, cookie = officer) => call({ GET, POST }, `/api/state${query}`, cookie);
const post = (operations: unknown, cookie = officer, role = 'PLACEMENT_OFFICER') =>
  call({ GET, POST }, '/api/state', cookie, { role, operations });

const roundId = `test-round-${stamp}`;
const scan = (sapId: string) => ({
  type: 'attendance',
  record: {
    roundId, studentId: `st-${sapId}`, sapId, studentName: `O'Brien "${sapId}" 🎓`, shortlistStatus: 'SHORTLISTED',
    attendanceStatus: 'PRESENT', attendanceTime: '10:00', markedBy: 'TEST',
  },
});
const round = async () => (await load()).data.rounds.find((r) => r.id === roundId)!;

test('creates a round and keeps every field and the list order', async () => {
  const before = (await load()).data;
  const rows = ['a', 'b', 'c'].map((s) => ({
    ...before.roundStudents[0], roundId, sapId: s, attendanceStatus: 'PENDING' as const,
    attendanceTime: undefined, markedBy: undefined, scanToken: `${roundId}-secret-link-${s}`,
  }));
  const newRound = { ...before.rounds[0], id: roundId, attendedCount: 0 };
  const after = { ...before, rounds: [newRound, ...before.rounds], roundStudents: [...rows, ...before.roundStudents] };
  assert.equal((await post([diff(before, after)])).status, 200);

  const saved = (await load()).data;
  assert.deepEqual(saved.rounds[0], newRound);
  assert.deepEqual(saved.roundStudents.slice(0, 3).map((r) => r.sapId), ['a', 'b', 'c']);
  assert.equal(diff(saved, JSON.parse(JSON.stringify(after))), null);
});

test('counts 30 simultaneous scans exactly, and repeats only once', async () => {
  const scans = Array.from({ length: 30 }, (_, i) => scan(`s${i}`));
  const results = await Promise.all([...scans, ...scans.slice(0, 10)].map((s) => post([s])));
  assert.ok(results.every((r) => r.status === 200));
  assert.equal((await round()).attendedCount, 30);
});

test('edits to different fields of one record do not overwrite each other', async () => {
  const base = (await load()).data;
  const edit = (change: object) =>
    post([diff(base, { ...base, rounds: base.rounds.map((r) => (r.id === roundId ? { ...r, ...change } : r)) })]);
  await Promise.all([edit({ venue: 'Hall 9' }), edit({ geoFenceEnabled: !base.rounds[0].geoFenceEnabled })]);
  const saved = await round();
  assert.equal(saved.venue, 'Hall 9');
  assert.equal(saved.geoFenceEnabled, !base.rounds[0].geoFenceEnabled);
  assert.equal(saved.attendedCount, 30);
});

test('clearing a field clears it in the database', async () => {
  const key = [roundId, 's1'];
  await post([{ type: 'changes', tables: { roundStudents: { update: [{ key, changes: { attendanceTime: null } }] } } }]);
  const saved = (await load()).data.roundStudents.find((r) => r.roundId === roundId && r.sapId === 's1')!;
  assert.equal(saved.attendanceTime, undefined);
  assert.equal(saved.studentName, `O'Brien "s1" 🎓`);
});

test('imports 1,200 students at once', async () => {
  const base = (await load()).data;
  const stamp = Date.now();
  const imported = Array.from({ length: 1200 }, (_, i) => ({ ...base.students[0], id: `t${stamp}-${i}`, sapId: `${i}` }));
  const after = { ...base, students: [...imported, ...base.students] };
  assert.equal((await post([diff(base, after)])).status, 200);
  const saved = (await load()).data;
  assert.equal(saved.students.length, after.students.length);
  assert.equal(saved.students[0].id, `t${stamp}-0`);
  assert.equal((await post([diff(saved, base)])).status, 200);
  assert.equal((await load()).data.students.length, base.students.length);
});

test('rejects bad requests without saving any part of them', async () => {
  const { version } = await load();
  const bad = [
    'nope',
    [{ type: 'drop' }],
    [{ type: 'changes', tables: { pg_user: {} } }],
    [{ type: 'changes', tables: { students: { update: [{ key: ['st-1'], changes: { 'name = 1; --': 'x' } }] } } }],
    [{ type: 'changes', tables: { students: { delete: [[]] } } }],
    [{ type: 'changes', tables: { auditLogs: { delete: [['log-1']] } } }],
    [scan('late'), { type: 'changes', tables: { students: { insert: [{ id: 'incomplete' }] } } }],
    [{ ...scan('x'), record: { ...scan('x').record, roundId: 'missing' } }],
  ];
  for (const operations of bad) assert.equal((await post(operations)).status, 400, JSON.stringify(operations));
  assert.equal((await load()).version, version);
});

test('returns 204 when nothing changed, and deleting a round removes its candidates', async () => {
  const { version, data } = await load();
  assert.equal((await get(`?role=PLACEMENT_OFFICER&since=${version}`)).status, 204);
  const after = { ...data, rounds: data.rounds.filter((r) => r.id !== roundId) };
  await post([diff(data, after)]);
  assert.equal((await get(`?role=PLACEMENT_OFFICER&since=${version}`)).status, 200);
  assert.ok(!(await load()).data.roundStudents.some((r) => r.roundId === roundId));
});

test('needs a valid session, and sign-out ends it', async () => {
  assert.equal((await get('?role=PLACEMENT_OFFICER', '')).status, 401);
  assert.equal((await get('?role=PLACEMENT_OFFICER', 'portal_session=made-up')).status, 401);
  assert.equal((await post([], '')).status, 401);
  assert.equal((await call(accountsApi, '/api/accounts', '')).status, 401);

  const signedIn = await auth({ action: 'signIn', login: ` ${officerLogin.toUpperCase()} `, password: PASSWORD });
  assert.equal(signedIn.status, 200);
  assert.match(signedIn.headers.get('set-cookie')!, /HttpOnly; Secure; SameSite=Lax/);
  const cookie = cookieOf(signedIn);
  assert.equal((await get('?role=PLACEMENT_OFFICER', cookie)).status, 200);
  await auth({ action: 'signOut' }, cookie);
  assert.equal((await get('?role=PLACEMENT_OFFICER', cookie)).status, 401);
});

test('setup links work once, and reject short passwords', async () => {
  const { token } = await inviteOfficer(`once-${stamp}@example.com`, 'Once');
  assert.equal((await auth({ action: 'activate', token, password: 'short' })).status, 400);
  const both = await Promise.all([1, 2].map(() => auth({ action: 'activate', token, password: PASSWORD })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await auth({ action: 'readInvite', token })).status, 400);
});

test('blocks guessing after 10 wrong passwords, even when sent at once', async () => {
  const login = `guess-${stamp}@example.com`;
  await activate((await inviteOfficer(login, 'Guess')).token);
  const wrong = await Promise.all(Array.from({ length: 15 }, () => auth({ action: 'signIn', login, password: 'wrong' })));
  assert.equal(wrong.filter((r) => r.status === 400).length, 10);
  assert.equal((await auth({ action: 'signIn', login, password: PASSWORD })).status, 429);
});

// Sample data: 59001235 has a pending or past offer; 59002003 is an SPR with duties.
const invites = await (async () => {
  await db()`delete from accounts where not is_officer`;
  const response = await call(accountsApi, '/api/accounts', officer, { action: 'inviteMissingStudents' });
  return ((await response.json()) as { invites: { login: string; token: string }[] }).invites;
})();
const inviteFor = (login: string) => invites.find((i) => i.login === login)!.token;

test('a student sees only their own records and can only accept their own offer', async () => {
  await db()`update offers set status = 'PENDING'`;
  const student = await activate(inviteFor('59001235'));
  const { data } = await load(student, 'STUDENT');
  assert.deepEqual(data.students.map((s) => s.sapId), ['59001235']);
  assert.ok(data.offers.length > 0 && data.offers.every((o) => o.sapId === '59001235'));
  assert.ok(data.roundStudents.length > 0 && data.roundStudents.every((r) => r.sapId === '59001235'));
  assert.ok(data.rounds.length > 0 && data.rounds.every((r) => r.qrToken === undefined));
  for (const table of ['companies', 'sprs', 'dutyAssignments', 'auditLogs', 'drives'] as const) assert.equal(data[table].length, 0);

  for (const role of ['PLACEMENT_OFFICER', 'SPR', '', 'constructor']) {
    assert.equal((await get(`?role=${role}`, student)).status, 403, role);
  }
  assert.equal((await post([], student)).status, 403);
  assert.equal((await call(accountsApi, '/api/accounts', student)).status, 403);
  assert.equal((await call(accountsApi, '/api/accounts', student, { action: 'reset', login: officerLogin })).status, 403);

  const all = (await load()).data.offers;
  const other = all.find((o) => o.sapId !== '59001235')!;
  const refused = [
    [{ type: 'acceptOffer', offerId: other.id }],
    [{ type: 'changes', tables: { students: { update: [{ key: [data.students[0].id], changes: { cgpa: 10 } }] } } }],
    [{ type: 'attendance', record: { roundId: 'rnd-2', sapId: '59001235' } }],
  ];
  for (const operations of refused) assert.equal((await post(operations, student, 'STUDENT')).status, 400);

  assert.equal((await post([{ type: 'acceptOffer', offerId: data.offers[0].id }], student, 'STUDENT')).status, 200);
  const after = (await load()).data;
  assert.equal(after.students.find((s) => s.sapId === '59001235')!.status, 'PLACED');
  assert.equal(after.offers.find((o) => o.id === other.id)!.status, 'PENDING');
  assert.equal(after.auditLogs[0].action, 'OFFER_ACCEPTED');
});

test('an SPR sees only rounds they are on duty for, and marks only shortlisted candidates there', async () => {
  const spr = await activate(inviteFor('59002003'));
  const all = (await load()).data;
  const { data } = await load(spr, 'SPR');
  const mine = new Set(all.dutyAssignments.filter((d) => d.sprId === 'spr-3').map((d) => d.roundId));
  assert.ok(mine.size > 0 && data.rounds.length > 0);
  assert.ok(data.rounds.every((r) => mine.has(r.id) && r.qrToken === undefined));
  assert.ok(data.roundStudents.every((r) => mine.has(r.roundId) && !r.scanToken && !r.phone && !r.email));
  assert.deepEqual(data.sprs.map((s) => s.id), ['spr-3']);
  assert.equal(data.students.length + data.offers.length + data.companies.length, 0);

  const otherRound = all.rounds.find((r) => !mine.has(r.id))!;
  const mark = (round: string, sapId: string) => post([{ type: 'attendance', record: { roundId: round, sapId } }], spr, 'SPR');
  assert.equal((await mark(otherRound.id, '59001234')).status, 400);
  assert.equal((await mark([...mine][0], 'not-listed')).status, 400);
  assert.equal((await post([{ type: 'changes', tables: {} }], spr, 'SPR')).status, 400);

  // Removing the SPR record ends SPR access without touching the account.
  await db()`update sprs set sap_id = 'moved' where id = 'spr-3'`;
  assert.equal((await get('?role=SPR', spr)).status, 403);
  await db()`update sprs set sap_id = '59002003' where id = 'spr-3'`;
});

test('attendance links need the right QR code and count once', async () => {
  const base = (await load()).data;
  const id = `scan-round-${stamp}`;
  const token = `private-link-secret-${stamp}`;
  await post([{ type: 'changes', tables: {
    rounds: { insert: [{ ...base.rounds[0], id, qrToken: 'the-venue-qr', attendedCount: 0 }] },
    roundStudents: { insert: [{ roundId: id, studentId: 'x', sapId: 'x', studentName: 'X', shortlistStatus: 'SHORTLISTED', attendanceStatus: 'PENDING', scanToken: token }] },
  } }]);
  const submit = (body: object) => call(scanApi, '/api/scan', '', body);
  assert.deepEqual(Object.keys((await (await submit({ token })).json()) as object).sort(), ['companyName', 'present', 'roundName', 'sapId', 'studentName']);
  for (const body of [{ token: 'x' }, { token: null }, { token: { a: 1 } }, { token, qr: 'wrong-code' }, { token, qr: '' }, { token, qr: null }]) {
    assert.equal((await submit(body)).status, 400, JSON.stringify(body));
  }
  const scans = await Promise.all(Array.from({ length: 8 }, () => submit({ token, qr: 'the-venue-qr' })));
  assert.ok(scans.every((r) => r.status === 200));
  assert.equal((await load()).data.rounds.find((r) => r.id === id)!.attendedCount, 1);
  await post([{ type: 'changes', tables: { rounds: { delete: [[id]] } } }]);
});

test('the audit log records who was really signed in', async () => {
  const log = { id: `log-${stamp}`, timestamp: 'now', actorName: 'Somebody Else', actorRole: 'X', action: 'A', details: 'D' };
  await post([{ type: 'changes', tables: { auditLogs: { insert: [log] } } }]);
  assert.equal((await load()).data.auditLogs[0].actorName, 'Test Officer');
});

test('an officer can remove others but not themselves', async () => {
  const manage = (body: object) => call(accountsApi, '/api/accounts', officer, body);
  assert.equal((await manage({ action: 'remove', login: officerLogin })).status, 400);
  const other = await activate((await inviteOfficer(`gone-${stamp}@example.com`, 'Gone')).token);
  assert.equal((await manage({ action: 'remove', login: `gone-${stamp}@example.com` })).status, 200);
  assert.equal((await get('?role=PLACEMENT_OFFICER', other)).status, 401);
});

test.after(() => setTimeout(() => process.exit(), 100));
