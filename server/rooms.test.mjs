// Run room API tests (in-memory storage). Run with: npm test
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

if (process.env.PG_TEST_URL) process.env.DATABASE_URL = process.env.PG_TEST_URL;
else delete process.env.DATABASE_URL;
const { app, store, addDays, roomRunDates, onSchedule } = await import('./index.mjs');

let base;
let server;
before(async () => {
  await store.init();
  await new Promise((r) => {
    server = app.listen(0, r);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const today = new Date().toISOString().slice(0, 10);
const call = async (method, path, token, body) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json() };
};
const newUser = async (name) => (await call('POST', '/api/register', null, { name })).body.token;
const ROOM = { name: 'SG Highway 5 am', startMin: 300, distanceKm: 5, schedule: 'weekdays', weeks: 1, deposit: 100 };

test('schedule: weekdays, weekends, every day', () => {
  assert.equal(onSchedule('weekdays', '2026-12-07'), true); // Monday
  assert.equal(onSchedule('weekdays', '2026-12-12'), false); // Saturday
  assert.equal(onSchedule('weekends', '2026-12-13'), true); // Sunday
  const r = (schedule, weeks) => ({ start_date: '2026-12-07', schedule, weeks });
  assert.equal(roomRunDates(r('weekdays', 1)).length, 5);
  assert.equal(roomRunDates(r('daily', 2)).length, 14);
  assert.deepEqual(roomRunDates(r('weekends', 1)), ['2026-12-12', '2026-12-13']);
});

test('create a 5 a.m. 5 km room, join by code, deposits stay private', async () => {
  const a = await newUser('Bhavya');
  const b = await newUser('Jainil');
  const created = await call('POST', `/api/rooms?today=${today}`, a, ROOM);
  assert.equal(created.status, 201);
  const room = created.body;
  assert.match(room.code, /^[A-Z2-9]{6}$/);
  assert.equal(room.startMin, 300);
  assert.equal(room.distanceKm, 5);
  assert.equal(room.myDeposit, 100);
  assert.equal(room.isOwner, true);

  // Join for free (no deposit) with a lower-case, dashed code.
  const joined = await call('POST', `/api/rooms/join?today=${today}`, b, { code: `${room.code.slice(0, 3)}-${room.code.slice(3).toLowerCase()}` });
  assert.equal(joined.status, 200);
  assert.equal(joined.body.myDeposit, 0);
  assert.equal(joined.body.memberCount, 2);
  // No member's deposit amount is ever visible to anyone else.
  for (const m of joined.body.members) assert.deepEqual(Object.keys(m).sort(), ['host', 'me', 'name']);
  assert.equal(JSON.stringify(joined.body).includes('100'), false);

  const list = (await call('GET', `/api/rooms?today=${today}`, b)).body.rooms;
  assert.equal(list.length, 1);
  assert.equal(list[0].members, undefined);

  assert.equal((await call('POST', '/api/rooms/join', b, { code: 'ZZZZZZ' })).status, 404);
  assert.equal((await call('GET', `/api/rooms/${room.id}`, await newUser('Stranger'))).status, 404);

  assert.equal((await call('POST', `/api/rooms/${room.id}/leave`, b)).status, 200);
  assert.equal((await call('GET', `/api/rooms/${room.id}`, b)).status, 404);
});

test('rejects bad times, distances, schedules and deposits', async () => {
  const a = await newUser('Asha');
  const bad = async (patch) => (await call('POST', `/api/rooms?today=${today}`, a, { ...ROOM, ...patch })).status;
  assert.equal(await bad({ startMin: 3 * 60 }), 400); // 3 a.m.
  assert.equal(await bad({ startMin: 307 }), 400); // not a 15-minute step
  assert.equal(await bad({ distanceKm: 7 }), 400);
  assert.equal(await bad({ schedule: 'mondays' }), 400);
  assert.equal(await bad({ weeks: 3 }), 400);
  assert.equal(await bad({ deposit: 75 }), 400);
  assert.equal(await bad({ name: 'x' }), 400);
  assert.equal(await bad({ startDate: addDays(today, -3) }), 400);
  assert.equal(await bad({ startMin: 18 * 60 + 30, distanceKm: 10, schedule: 'daily', weeks: 4, deposit: 0 }), 201);
});

test('deposit can change before the start, then locks', async () => {
  const a = await newUser('Ravi');
  const later = (await call('POST', `/api/rooms?today=${today}`, a, { ...ROOM, startDate: addDays(today, 3) })).body;
  const changed = await call('PATCH', `/api/rooms/${later.id}/deposit?today=${today}`, a, { deposit: 0 });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.myDeposit, 0);
  assert.equal(changed.body.status, 'upcoming');

  const now = (await call('POST', `/api/rooms?today=${today}`, a, { ...ROOM, schedule: 'daily' })).body;
  assert.equal(now.status, 'active');
  assert.equal((await call('PATCH', `/api/rooms/${now.id}/deposit?today=${today}`, a, { deposit: 500 })).status, 400);
});
