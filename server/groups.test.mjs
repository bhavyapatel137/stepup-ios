// Accounts + group challenge API tests (in-memory storage). Run with: npm test
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

// Set PG_TEST_URL to run these tests against a real Postgres; otherwise in-memory storage.
if (process.env.PG_TEST_URL) process.env.DATABASE_URL = process.env.PG_TEST_URL;
else delete process.env.DATABASE_URL;
const { app, store, addDays, buildLeaderboard } = await import('./index.mjs');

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
const newUser = async (name) => {
  const { body } = await call('POST', '/api/register', null, { name });
  return body.token;
};

test('name can be read and changed', async () => {
  const t = await newUser('Asha');
  assert.equal((await call('GET', '/api/me', t)).body.name, 'Asha');
  assert.equal((await call('PATCH', '/api/me', t, { name: '  Asha K <b> ' })).body.name, 'Asha K b');
  assert.equal((await call('PATCH', '/api/me', t, { name: 'A' })).status, 400);
});

test('create → join by code → leaderboard ranks by days met then steps', async () => {
  const a = await newUser('Asha');
  const b = await newUser('Ravi');
  const c = await newUser('Meera');
  const start = addDays(today, -2);
  const created = await call('POST', `/api/groups?today=${today}`, a, { name: 'Office walkers', goalSteps: 8000, days: 5, startDate: start });
  // start in the past is rejected (only today..+14 allowed)
  assert.equal(created.status, 400);

  const g = (await call('POST', `/api/groups?today=${today}`, a, { name: 'Office walkers', goalSteps: 8000, days: 5 })).body;
  assert.match(g.code, /^[A-Z2-9]{6}$/);
  assert.equal(g.memberCount, 1);
  assert.equal(g.isOwner, true);

  assert.equal((await call('POST', '/api/groups/join', b, { code: g.code.toLowerCase() })).status, 200);
  assert.equal((await call('POST', '/api/groups/join', c, { code: `${g.code.slice(0, 3)}-${g.code.slice(3)}` })).status, 200);
  assert.equal((await call('POST', '/api/groups/join', c, { code: 'ZZZZZZ' })).status, 404);

  await call('POST', '/api/steps', a, { date: today, steps: 9000 });
  await call('POST', '/api/steps', b, { date: today, steps: 12000 });
  await call('POST', '/api/steps', c, { date: today, steps: 5000 });

  const view = (await call('GET', `/api/groups/${g.id}?today=${today}`, b)).body;
  assert.equal(view.status, 'active');
  assert.deepEqual(
    view.leaderboard.map((m) => [m.rank, m.name, m.today, m.daysMet, m.me]),
    [
      [1, 'Ravi', 12000, 1, true],
      [2, 'Asha', 9000, 1, false],
      [3, 'Meera', 5000, 0, false],
    ],
  );
  // Leaderboard never exposes account codes.
  assert.ok(!JSON.stringify(view).match(/[a-f0-9]{32}/));

  const list = (await call('GET', `/api/groups?today=${today}`, c)).body.groups;
  assert.equal(list.length, 1);
  assert.equal(list[0].myRank, 3);
});

test('non-members cannot see a group; leaving removes you', async () => {
  const a = await newUser('Owner');
  const x = await newUser('Stranger');
  const g = (await call('POST', `/api/groups?today=${today}`, a, { name: 'Private', goalSteps: 6000, days: 7 })).body;
  assert.equal((await call('GET', `/api/groups/${g.id}`, x)).status, 404);
  await call('POST', '/api/groups/join', x, { code: g.code });
  assert.equal((await call('GET', `/api/groups/${g.id}`, x)).status, 200);
  await call('POST', `/api/groups/${g.id}/leave`, x);
  assert.equal((await call('GET', `/api/groups/${g.id}`, x)).status, 404);
});

test('bad group settings are rejected', async () => {
  const a = await newUser('Owner');
  assert.equal((await call('POST', '/api/groups', a, { name: 'X', goalSteps: 8000, days: 5 })).status, 400);
  assert.equal((await call('POST', '/api/groups', a, { name: 'Walkers', goalSteps: 200, days: 5 })).status, 400);
  assert.equal((await call('POST', '/api/groups', a, { name: 'Walkers', goalSteps: 8000, days: 60 })).status, 400);
  assert.equal((await call('POST', '/api/groups', null, { name: 'Walkers', goalSteps: 8000, days: 5 })).status, 401);
});

test('leaderboard only counts days inside the challenge window', () => {
  const group = { id: 'g', code: 'ABCDEF', name: 'W', goal_steps: 8000, days: 3, start_date: '2026-11-10', created_by: 'a' };
  const rows = [
    { h: 'a', day: '2026-11-09', total: 20000 }, // before start
    { h: 'a', day: '2026-11-10', total: 9000 },
    { h: 'a', day: '2026-11-12', total: 8000 },
    { h: 'a', day: '2026-11-13', total: 30000 }, // after end
  ];
  const v = buildLeaderboard(group, [{ h: 'a', name: 'A' }], rows, '2026-11-20', 'a');
  assert.equal(v.status, 'finished');
  assert.equal(v.dayNumber, 3);
  assert.equal(v.leaderboard[0].total, 17000);
  assert.equal(v.leaderboard[0].daysMet, 2);
  assert.equal(buildLeaderboard(group, [], [], '2026-11-01', 'a').status, 'upcoming');
});

test('mobile app can call the API from another origin (CORS)', async () => {
  const r = await fetch(`${base}/api/health`, { method: 'OPTIONS' });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
});
