/**
 * End-to-end checks of the API against a real Postgres.
 * Writes test records, so it only runs against a local database:
 *   POSTGRES_URL=postgres://...@localhost:5432/test npm test
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GET, POST } from '../api/state.js';
import { diff, type PortalData } from '../src/lib/sync.js';

const host = new URL(process.env.POSTGRES_URL ?? 'postgres://unset').hostname;
assert.ok(host === 'localhost' || host === '127.0.0.1', 'Refusing to run: POSTGRES_URL must be a local database');

const get = (query = '') => GET(new Request(`http://localhost/api/state${query}`));
const load = async () => (await (await get()).json()) as { version: string; data: PortalData };
const post = (operations: unknown) =>
  POST(new Request('http://localhost/api/state', { method: 'POST', body: JSON.stringify({ operations }) }));

const roundId = `test-round-${Date.now()}`;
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
    attendanceTime: undefined, markedBy: undefined,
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
    [scan('late'), { type: 'changes', tables: { students: { insert: [{ id: 'incomplete' }] } } }],
    [{ ...scan('x'), record: { ...scan('x').record, roundId: 'missing' } }],
  ];
  for (const operations of bad) assert.equal((await post(operations)).status, 400, JSON.stringify(operations));
  assert.equal((await load()).version, version);
});

test('returns 204 when nothing changed, and deleting a round removes its candidates', async () => {
  const { version, data } = await load();
  assert.equal((await get(`?since=${version}`)).status, 204);
  const after = { ...data, rounds: data.rounds.filter((r) => r.id !== roundId) };
  await post([diff(data, after)]);
  assert.equal((await get(`?since=${version}`)).status, 200);
  assert.ok(!(await load()).data.roundStudents.some((r) => r.roundId === roundId));
});

test.after(() => setTimeout(() => process.exit(), 100));
