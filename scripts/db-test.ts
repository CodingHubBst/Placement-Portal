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
import type { Round, SPR, SPRCycle, SPRDutyAssignment, Student } from '../src/types/index.js';
import { pickSprs, releaseDuties } from '../src/utils/sprAllocationEngine.js';
import * as sheetApi from '../api/sheet.js';
import { matchStudents, personFinder, readShortlist, type ShortlistRow } from '../src/utils/shortlist.js';
import { cleanVenues, emptiestVenue, spreadDuties } from '../src/utils/venues.js';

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

// Sample data: 59001235 is shortlisted for a round; 59002003 is an SPR with duties.
const invites = await (async () => {
  await db()`delete from accounts where not is_officer`;
  const response = await call(accountsApi, '/api/accounts', officer, { action: 'inviteMissingStudents' });
  return ((await response.json()) as { invites: { login: string; token: string }[] }).invites;
})();
let student = '';
let spr = '';
const inviteFor = (login: string) => invites.find((i) => i.login === login)!.token;

test('a student sees only their own rounds and cannot change anything', async () => {
  student = await activate(inviteFor('59001235'));
  const { data } = await load(student, 'STUDENT');
  assert.ok(data.roundStudents.length > 0 && data.roundStudents.every((r) => r.sapId === '59001235'));
  assert.ok(data.rounds.length > 0 && data.rounds.every((r) => r.qrToken === undefined));
  for (const table of ['students', 'offers', 'companies', 'sprs', 'dutyAssignments', 'auditLogs', 'drives'] as const) assert.equal(data[table].length, 0);

  for (const role of ['PLACEMENT_OFFICER', 'SPR', '', 'constructor']) {
    assert.equal((await get(`?role=${role}`, student)).status, 403, role);
  }
  assert.equal((await post([], student)).status, 403);
  assert.equal((await call(accountsApi, '/api/accounts', student)).status, 403);
  assert.equal((await call(accountsApi, '/api/accounts', student, { action: 'reset', login: officerLogin })).status, 403);

  const refused = [
    [{ type: 'changes', tables: { students: { update: [{ key: ['st-2'], changes: { cgpa: 10 } }] } } }],
    [{ type: 'attendance', record: { roundId: 'rnd-2', sapId: '59001235' } }],
  ];
  for (const operations of refused) assert.equal((await post(operations, student, 'STUDENT')).status, 400);
});

test('an SPR can follow every round, but sees and marks candidates only where they are on duty', async () => {
  spr = await activate(inviteFor('59002003'));
  const all = (await load()).data;
  const { data } = await load(spr, 'SPR');
  const mine = new Set(all.dutyAssignments.filter((d) => d.sprId === 'spr-3').map((d) => d.roundId));
  assert.ok(mine.size > 0 && data.rounds.length > 0);
  assert.ok(data.rounds.length === all.rounds.length && data.rounds.every((r) => r.qrToken === undefined));
  assert.ok(data.roundStudents.every((r) => mine.has(r.roundId) && !r.scanToken && !r.phone && !r.email));
  assert.ok(data.sprs.length === all.sprs.length && data.sprs.every((s) => !s.phone && !s.email));
  assert.equal(data.students.length + data.offers.length + data.companies.length, 0);

  const setPlace = (round: string, latitude: unknown, venue = 'Hall A') =>
    post([{ type: 'venueLocation', roundId: round, venue, latitude, longitude: 78 }], spr, 'SPR');
  const dutyRound = data.rounds.find((r) => mine.has(r.id))!.id;
  await db()`update rounds set venue = 'Hall A | Hall B'`;
  assert.equal((await setPlace(dutyRound, 30.4, 'Hall C')).status, 400);
  const both = await Promise.all([setPlace(dutyRound, 30.4), setPlace(dutyRound, 30.5, 'Hall B')]);
  assert.deepEqual(both.map((r) => r.status), [200, 200]);
  const placed = (await load()).data.rounds.find((r) => r.id === dutyRound)!;
  assert.equal(placed.geoFenceEnabled, true);
  assert.deepEqual(placed.venueLocations, { 'Hall A': { latitude: 30.4, longitude: 78 }, 'Hall B': { latitude: 30.5, longitude: 78 } });
  assert.equal((await setPlace(dutyRound, 'x')).status, 400);
  assert.equal((await setPlace(all.rounds.find((r) => !mine.has(r.id))!.id, 30.4)).status, 400);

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
    rounds: { insert: [{ ...base.rounds[0], id, qrToken: 'the-venue-qr', attendedCount: 0, geoFenceEnabled: false }] },
    roundStudents: { insert: [{ roundId: id, studentId: 'x', sapId: 'x', studentName: 'X', shortlistStatus: 'SHORTLISTED', attendanceStatus: 'PENDING', scanToken: token }] },
  } }]);
  const submit = (body: object) => call(scanApi, '/api/scan', '', body);
  assert.deepEqual(Object.keys((await (await submit({ token })).json()) as object).sort(), ['companyName', 'needsLocation', 'network', 'present', 'roundName', 'sapId', 'studentName', 'wrongNetwork']);
  for (const body of [{ token: 'x' }, { token: null }, { token: { a: 1 } }, { token, qr: 'wrong-code' }, { token, qr: '' }, { token, qr: null }]) {
    assert.equal((await submit(body)).status, 400, JSON.stringify(body));
  }
  const scans = await Promise.all(Array.from({ length: 8 }, () => submit({ token, qr: 'the-venue-qr' })));
  assert.ok(scans.every((r) => r.status === 200));
  assert.equal((await load()).data.rounds.find((r) => r.id === id)!.attendedCount, 1);
  await post([{ type: 'changes', tables: { rounds: { delete: [[id]] } } }]);
});

test('with the location check on, only phones near one of the venues count', async () => {
  const base = (await load()).data;
  const id = `geo-round-${stamp}`;
  const hallA = { latitude: 30.4, longitude: 78 };
  const fence = { geoFenceEnabled: true, venue: 'Hall A | Hall B', venueLocations: { 'Hall A': hallA }, geoRadius: 150 };
  const token = (n: number) => `geo-private-link-${stamp}-${n}`;
  await post([{ type: 'changes', tables: {
    rounds: { insert: [{ ...base.rounds[0], id, qrToken: 'geo-qr', attendedCount: 0, ...fence }] },
    roundStudents: { insert: [1, 2, 3].map((n) => ({ roundId: id, studentId: `${n}`, sapId: `${n}`, studentName: 'X', shortlistStatus: 'SHORTLISTED', attendanceStatus: 'PENDING', scanToken: token(n) })) },
  } }]);
  const submit = (n: number, location?: unknown) => call(scanApi, '/api/scan', '', { token: token(n), qr: 'geo-qr', location });
  const north = (metres: number) => 30.4 + metres / 111195;

  // Hall B has no location yet, so the check has not started.
  const asks = async () => ((await (await call(scanApi, '/api/scan', '', { token: token(3) })).json()) as { needsLocation: boolean }).needsLocation;
  assert.equal(await asks(), false);
  await post([{ type: 'changes', tables: { rounds: { update: [{ key: [id], changes: {
    venueLocations: { 'Hall A': hallA, 'Hall B': { latitude: 30.5, longitude: 78 } },
  } }] } } }]);
  assert.equal(await asks(), true);
  assert.equal((await submit(3, { latitude: 30.5, longitude: 78, accuracy: 5 })).status, 200);

  for (const location of [undefined, null, 'here', { latitude: '30.4', longitude: 78 }, { latitude: 999, longitude: 78, accuracy: 1 }]) {
    assert.equal((await submit(1, location)).status, 400, JSON.stringify(location));
  }
  assert.equal((await submit(1, { latitude: north(300), longitude: 78, accuracy: 20 })).status, 400);
  const far = await submit(1, { latitude: north(5000), longitude: 78, accuracy: 1e9 });
  assert.match(((await far.json()) as { error: string }).error, /5\.0 km from the venue/);
  assert.equal((await submit(1, { latitude: north(40), longitude: 78, accuracy: 10 })).status, 200);
  assert.equal((await submit(2, { latitude: north(200), longitude: 78, accuracy: 60 })).status, 200);
  const marked = (await load()).data.roundStudents.find((r) => r.roundId === id && r.sapId === '1')!;
  assert.equal(marked.markedBy, 'QR scan, 40 m from Hall A');
  await post([{ type: 'changes', tables: { rounds: { delete: [[id]] } } }]);
});

test('with the Wi-Fi check on, only phones on an allowed network count', async () => {
  const base = (await load()).data;
  const id = `wifi-round-${stamp}`;
  const token = (n: number) => `wifi-private-link-${stamp}-${n}`;
  await post([{ type: 'changes', tables: {
    rounds: { insert: [{ ...base.rounds[0], id, qrToken: 'wifi-qr', attendedCount: 0, geoFenceEnabled: false }] },
    roundStudents: { insert: [1, 2, 3].map((n) => ({ roundId: id, studentId: `${n}`, sapId: `${n}`, studentName: 'X', shortlistStatus: 'SHORTLISTED', attendanceStatus: 'PENDING', scanToken: token(n) })) },
  } }]);
  const from = (ip: string | null, path: string, body: object, cookie = '') =>
    new Request(`http://localhost${path}`, { method: 'POST', headers: { cookie, ...(ip && { 'x-real-ip': ip }) }, body: JSON.stringify(body) });
  const submit = (n: number, ip: string | null, extra = {}) => scanApi.POST(from(ip, '/api/scan', { token: token(n), qr: 'wifi-qr', ...extra }));
  const wrong = async (ip: string) => ((await (await scanApi.POST(from(ip, '/api/scan', { token: token(1) }))).json()) as { wrongNetwork: boolean }).wrongNetwork;
  const allow = (ip: string | null) => POST(from(ip, '/api/state', { role: 'PLACEMENT_OFFICER', operations: [{ type: 'allowNetwork', roundId: id }] }, officer));

  assert.equal(await wrong('49.1.1.1'), false);
  assert.equal((await allow(null)).status, 400);
  assert.deepEqual((await Promise.all(['103.5.5.5', '103.5.5.5', '2401:4900:1:2:aaaa::1'].map(allow))).map((r) => r.status), [200, 200, 200]);
  assert.deepEqual([...(await load()).data.rounds.find((r) => r.id === id)!.allowedNetworks!].sort(), ['103.5.0.0 to 103.5.15.255', '2401:4900:1:2::/64']);

  assert.equal(await wrong('49.1.1.1'), true);
  assert.equal(await wrong('103.5.5.5'), false);
  // Providers move a connection between nearby addresses.
  assert.equal(await wrong('103.5.5.99'), false);
  assert.equal(await wrong('103.5.15.1'), false);
  assert.equal(await wrong('103.5.16.1'), true);
  for (const ip of ['49.1.1.1', '2401:4900:1:3::1', 'nonsense', null]) assert.equal((await submit(1, ip)).status, 400, `${ip}`);
  assert.equal((await submit(1, '49.1.1.1', { network: '103.5.5.5' })).status, 400);
  assert.equal((await submit(1, '::ffff:103.5.5.5')).status, 200);
  assert.equal((await submit(2, '2401:4900:1:2:bbbb:0:0:9')).status, 200);
  assert.equal((await load()).data.roundStudents.find((r) => r.roundId === id)!.markedBy, 'QR scan, on venue Wi-Fi');

  // A refused scan is listed, and the officer can allow the connection it came from.
  const allowFor = (sapId: unknown, cookie = officer, role = 'PLACEMENT_OFFICER') =>
    POST(from('198.51.100.1', '/api/state', { role, operations: [{ type: 'allowNetwork', roundId: id, sapId }] }, cookie));
  const blocked = async () => (await load()).data.roundStudents.find((r) => r.roundId === id && r.sapId === '3')!.blockedNetwork;
  assert.equal((await allowFor('3')).status, 400);
  assert.equal((await scanApi.POST(from('49.2.2.2', '/api/scan', { token: token(3), qr: 'wrong' }))).status, 400);
  assert.equal(await blocked(), undefined);
  assert.equal((await submit(3, '49.2.2.2')).status, 400);
  assert.equal(await blocked(), '49.2.0.0 to 49.2.15.255');
  assert.equal((await allowFor('3', spr, 'SPR')).status, 400); // not on duty there
  assert.equal((await allowFor('3', student, 'STUDENT')).status, 400);
  assert.equal((await allowFor({})).status, 400);
  assert.equal((await allowFor('3')).status, 200);
  assert.ok(!(await load()).data.rounds.find((r) => r.id === id)!.allowedNetworks!.some((n) => n.startsWith('198.')));
  assert.equal((await submit(3, '49.2.2.2')).status, 200);
  await post([{ type: 'changes', tables: { rounds: { delete: [[id]] } } }]);
});

test('SPR rotation: nobody repeats until everyone has had a duty', () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, totalDuties: 0, usedInCurrentCycle: false }) as SPR);
  const start = { id: 1, startedAt: '', totalSprsInPool: 0, usedSprCount: 0, status: 'OPEN' } as SPRCycle;
  for (let attempt = 0; attempt < 200; attempt++) {
    let state = { sprs: people(7), cycle: start };
    const order: string[] = [];
    for (let day = 10; day < 40; day++) {
      const result = pickSprs({ id: `r${day}`, date: `2027-01-${day}`, startTime: '09:00', endTime: '17:00' }, 3, state.sprs, state.cycle, []);
      assert.equal(new Set(result.picked.map((p) => p.id)).size, 3);
      order.push(...result.picked.map((p) => p.id));
      const counts = result.sprs.map((s) => s.totalDuties);
      assert.ok(Math.max(...counts) - Math.min(...counts) <= 1, counts.join());
      state = result;
    }
    assert.equal(order.length, 90);
  }

  // The last person due is busy: leave the place open instead of giving anyone a second duty.
  const sprs = people(3).map((s, i) => ({ ...s, usedInCurrentCycle: i > 0 }));
  const slot = { id: 'new', date: '2027-01-01', startTime: '09:00', endTime: '12:00' };
  const clash = { ...slot, id: 'old', startTime: '11:00', endTime: '13:00', assignedSprIds: ['s0'] } as Round;
  assert.equal(pickSprs(slot, 1, sprs, start, [clash]).picked.length, 0);
  assert.equal(pickSprs(slot, 1, sprs, start, [{ ...clash, startTime: '12:00' }]).picked[0].id, 's0');

  // Cancelling gives the turn back.
  const one = pickSprs(slot, 1, people(3), start, []);
  const duty = { id: 'd', sprId: one.picked[0].id, cycleId: 1 } as SPRDutyAssignment;
  const back = releaseDuties(one.sprs, [duty], [], one.cycle);
  assert.ok(back.every((s) => s.totalDuties === 0 && !s.usedInCurrentCycle));
});

test('the original sheet is kept for officers only, and goes with its round', async () => {
  const id = `sheet-round-${stamp}`;
  const base = (await load()).data.rounds[0];
  const save = (body: object, cookie = officer) => call(sheetApi, '/api/sheet', cookie, body);
  const read = async () => ((await (await call(sheetApi, `/api/sheet?roundId=${id}`, officer)).json()) as { sheet: object | null }).sheet;
  const data = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 256)).toString('base64');
  const sheet = { roundId: id, fileName: 'a.xlsx', data };
  assert.equal((await save(sheet)).status, 400); // no such round
  await post([{ type: 'changes', tables: { rounds: { insert: [{ ...base, id }] } } }]);
  assert.equal(await read(), null);
  assert.equal((await save(sheet)).status, 200);
  assert.deepEqual(await read(), { fileName: 'a.xlsx', data });
  assert.equal((await save({ ...sheet, fileName: 'b.xlsx' })).status, 200);
  assert.deepEqual(await read(), { fileName: 'b.xlsx', data });
  for (const bad of [{ data: '' }, { data: 'not base64!' }, { data: 'A'.repeat(4_000_004) }, { fileName: 1 }]) assert.equal((await save({ ...sheet, ...bad })).status, 400);
  for (const cookie of [student, spr]) {
    assert.equal((await save(sheet, cookie)).status, 403);
    assert.equal((await call(sheetApi, `/api/sheet?roundId=${id}`, cookie)).status, 403);
  }
  await post([{ type: 'changes', tables: { rounds: { delete: [[id]] } } }]);
  assert.equal(await read(), null);
});

test('shortlists: columns are read by meaning, and nobody is merged with someone else', () => {
  const csv = (...lines: string[]) => readShortlist(new TextEncoder().encode(lines.join('\n')));
  const pick = (...lines: string[]) => {
    const { sap, id, name, email } = csv(...lines)!.rows[0];
    return [sap, id, name, email];
  };
  assert.deepEqual(pick('S No.,Application No,Student Name,Gender,Email,Attendance ,Allocated Lab,Block ', '1,HCL1,Asha Rao,F,a@x.in,,10001,10'), ['', 'HCL1', 'Asha Rao', 'a@x.in']);
  assert.deepEqual(pick('Drive list', '', 'Sr. No,Candidate ID,Full Name,Father Name,E-mail ID', '1,77,Asha Rao,R Rao,a@x.in'), ['', '77', 'Asha Rao', 'a@x.in']);
  assert.deepEqual(pick('SAP ID,Name,Email', '500120001,Asha Rao,a@x.in'), ['500120001', '', 'Asha Rao', 'a@x.in']);
  assert.deepEqual(pick('Company Name,First Name,Last Name,Mobile No', 'X,Asha,Rao,9'), ['', '', 'Asha Rao', '']);
  assert.equal(csv('%PDF-1.4 broken'), null);
  assert.equal(csv('S No,Name', '1,A', ',', '3,C')!.rows[1].row, 4);

  // Serial numbers and names saved by mistake before: matched by email only, then repaired.
  const old = [['1', '53596481', 'b@x.in'], ['2', '53597093', 'c@x.in']].map(([sapId, name, email]) => ({ id: `st${sapId}`, sapId, name, email }) as Student);
  const row = (n: number, rest: Partial<ShortlistRow>) => ({ row: n, sap: '', id: '', name: '', email: '', phone: '', branch: '', ...rest });
  const { listed, added, repaired } = matchStudents([
    row(2, { id: '1', name: 'New Person', email: 'a@x.in' }),
    row(3, { id: 'H2', name: 'Same Name', email: 'b@x.in' }),
    row(4, { id: 'H3', name: 'Same Name', email: 'd@x.in' }),
    row(5, { id: 'H3', name: 'Other', email: 'e@x.in' }),
    row(6, { id: 'H2', name: 'Same Name', email: 'B@x.in' }),
  ], old);
  assert.deepEqual(listed.map((l) => [l.student.sapId, l.student.name]), [['1', 'New Person'], ['H2', 'Same Name'], ['H3', 'Same Name'], ['e@x.in', 'Other']]);
  assert.equal(added.length, 3);
  assert.deepEqual([...repaired.keys()], ['st1']);
  assert.equal(personFinder(old, (s) => s.name)(row(1, { id: '2', email: 'z@x.in' })), undefined);
});

test('SPRs are shared evenly between venues, moving as few as possible', () => {
  const duties = (venues: string[]) => venues.map((venue, i) => ({ id: `d${i}`, sprId: `s${i}`, venue }) as SPRDutyAssignment);
  const places = (list: SPRDutyAssignment[]) => list.map((d) => d.venue).join('');
  assert.equal(places(spreadDuties(duties([...'AAAAAAA']), ['A', 'B'])), 'AAAABBB');
  assert.equal(places(spreadDuties(duties([...'ABAB']), ['A', 'B'])), 'ABAB');
  assert.equal(places(spreadDuties(duties([...'ABC']), ['B'])), 'BBB');
  assert.equal(places(spreadDuties(duties(['A']), ['X', 'Y', 'Z'])), 'X');
  assert.equal(spreadDuties([], ['A']).length, 0);
  assert.equal(emptiestVenue(['A', 'B'], duties(['A'])), 'B');
  assert.deepEqual(cleanVenues([' A ', '', 'A', 'B|C']), ['A', 'B/C']);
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
