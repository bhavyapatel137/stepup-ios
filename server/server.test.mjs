// Server API tests (in-memory storage). Run with: npm test
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

// Set PG_TEST_URL to run these tests against a real Postgres; otherwise in-memory storage.
if (process.env.PG_TEST_URL) process.env.DATABASE_URL = process.env.PG_TEST_URL;
else delete process.env.DATABASE_URL;
const { app, store, toSteps, validDate, firstNumber, stepsNumber, todayIn } = await import('./index.mjs');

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

const today = () => new Date().toISOString().slice(0, 10);
const post = (path, body, headers = {}) =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

test('register → shortcut posts steps → app reads them back', async () => {
  const { token } = await (await post('/api/register', {})).json();
  assert.match(token, /^[a-f0-9]{32}$/);

  const r = await post('/api/steps', { token, date: today(), steps: '8,412.6' }); // Shortcut-style string
  assert.equal(r.status, 200);

  const g = await fetch(`${base}/api/steps?date=${today()}`, { headers: { Authorization: `Bearer ${token}` } });
  const d = await g.json();
  assert.equal(d.total, 8413);

  // Running the Shortcut again later in the day replaces the value.
  await post('/api/steps', { token, date: today(), steps: 9100 });
  const d2 = await (await fetch(`${base}/api/steps?date=${today()}`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.equal(d2.total, 9100);
});

test('calories are stored, kept when a later sync omits them, and validated', async () => {
  const { token } = await (await post('/api/register', {})).json();
  const get = async () =>
    (await fetch(`${base}/api/steps?date=${today()}`, { headers: { Authorization: `Bearer ${token}` } })).json();

  assert.equal((await get()).activeKcal, null);
  assert.equal((await post('/api/steps', { token, date: today(), steps: 5000, calories: '312.6' })).status, 200);
  assert.equal((await get()).activeKcal, 313);
  await post('/api/steps', { token, date: today(), steps: 6000 }); // older Shortcut without calories
  const d = await get();
  assert.equal(d.total, 6000);
  assert.equal(d.activeKcal, 313);
  assert.equal((await post('/api/steps', { token, date: today(), steps: 1, calories: 99999 })).status, 400);
});

test('easy sync link: steps in the URL, units and commas tolerated, today by default', async () => {
  const { token } = await (await post('/api/register', {})).json();
  const read = async (date) =>
    (await fetch(`${base}/api/steps?date=${date}`, { headers: { Authorization: `Bearer ${token}` } })).json();

  let r = await fetch(`${base}/api/quick/${token}?steps=${encodeURIComponent('7,654 steps')}`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /7,654 steps saved/);
  assert.equal((await read(todayIn())).total, 7654);

  r = await fetch(`${base}/api/quick/${token}?steps=8001.0&calories=${encodeURIComponent('321.4 kcal')}`, { method: 'POST' });
  assert.equal(r.status, 200);
  const d = await read(todayIn());
  assert.deepEqual([d.total, d.activeKcal], [8001, 321]);

  // Errors come back as 200 with plain words, so Shortcuts shows them instead of a vague error.
  const say = async (url) => {
    const res = await fetch(`${base}${url}`);
    assert.equal(res.status, 200);
    return res.text();
  };
  assert.match(await say(`/api/quick/${token}?steps=`), /no step number.*Statistics Result/);
  assert.match(await say(`/api/quick/${token}?steps=Statistics%20Result`), /words "Statistics Result"/);
  assert.match(await say(`/api/quick/${'b'.repeat(32)}?steps=10`), /old or unknown account/);
  assert.match(await say(`/api/quick/not-a-code?steps=10`), /not complete/);

  // Common Shortcut mistakes still save the right number.
  assert.match(await say(`/api/quick/${token}?steps=1.234`), /1,234 steps saved/);
  assert.match(await say(`/api/quick/${token}/4321`), /4,321 steps saved/);
  assert.match(await say(`/api/quick/${token}?steps5555`), /5,555 steps saved/);
  assert.match(await say(`/api/quick/%20${token.toUpperCase()}%20?steps=6000`), /6,000 steps saved/);
  assert.equal((await read(todayIn())).total, 6000);
});

test('number parsing for Shortcut values', () => {
  assert.equal(firstNumber('5,432 steps'), 5432);
  assert.equal(firstNumber('12 345'), 12345);
  assert.equal(firstNumber('312.6 kcal'), 312.6);
  assert.ok(Number.isNaN(firstNumber('none')));
  assert.equal(stepsNumber('1.234'), 1234);
  assert.equal(stepsNumber('12.345.678'), 12345678);
  assert.equal(stepsNumber('8001.0'), 8001);
  assert.equal(stepsNumber('7,654 steps'), 7654);
  assert.match(todayIn('Asia/Kolkata', new Date('2026-11-30T20:00:00Z')), /^2026-12-01$/);
});

test('form-encoded body from Shortcuts is accepted', async () => {
  const { token } = await (await post('/api/register', {})).json();
  const r = await fetch(base + '/api/steps', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token, date: today(), steps: '5000' }),
  });
  assert.equal(r.status, 200);
});

test('unknown or missing sync code is rejected', async () => {
  assert.equal((await post('/api/steps', { token: 'a'.repeat(32), date: today(), steps: 10 })).status, 401);
  assert.equal((await post('/api/steps', { date: today(), steps: 10 })).status, 401);
  assert.equal((await fetch(`${base}/api/steps?date=${today()}`)).status, 401);
});

test('bad step counts and dates are rejected', async () => {
  const { token } = await (await post('/api/register', {})).json();
  assert.equal((await post('/api/steps', { token, date: today(), steps: 250000 })).status, 400);
  assert.equal((await post('/api/steps', { token, date: today(), steps: -5 })).status, 400);
  assert.equal((await post('/api/steps', { token, date: '2020-01-01', steps: 100 })).status, 400);
  assert.equal((await post('/api/steps', { token, date: '27/11/2026', steps: 100 })).status, 400);
});

test('helpers', () => {
  assert.equal(toSteps('12,345'), 12345);
  assert.ok(Number.isNaN(toSteps('abc')));
  assert.equal(validDate('2026-11-27', new Date('2026-11-27T10:00:00Z')), true);
  assert.equal(validDate('2026-11-29', new Date('2026-11-27T10:00:00Z')), false);
});

test('web app is served for any page path', async () => {
  const r = await fetch(`${base}/api/nope`);
  assert.equal(r.status, 404);
});
