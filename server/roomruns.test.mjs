// Room runs: start window, server-side GPS check, settlement, points, sick days, weekly keep cap.
// Time is mocked so the 5:00 a.m. window can be tested at any hour. Run with: npm test
import assert from 'node:assert/strict';
import { after, before, mock, test } from 'node:test';

if (process.env.PG_TEST_URL) process.env.DATABASE_URL = process.env.PG_TEST_URL;
else delete process.env.DATABASE_URL;
const { app, store } = await import('./index.mjs');
const { checkRun, unpackPoints, haversineM } = await import('./runcheck.mjs');

const at = (iso) => mock.timers.setTime(Date.parse(iso));
let base;
let server;
before(async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-08T20:00:00Z') }); // 1:30 a.m. IST, Wed 9 Dec
  await store.init();
  await new Promise((r) => {
    server = app.listen(0, r);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  mock.timers.reset();
});

const call = async (method, path, token, body) => {
  const r = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json() };
};
const newUser = async (name) => (await call('POST', '/api/register', null, { name })).body.token;

// ---------- synthetic GPS tracks ----------
const START = { lat: 23.0225, lon: 72.5714 }; // Ahmedabad
const M_PER_DEG_LAT = 111_195;
/**
 * A run going north from START, one fix every 2 s. `legs` = [[metres, km/h], ...].
 * Returns packed points like the phone sends: [t, lat, lon, acc, mocked].
 */
function track(t0, legs, { acc = 5, mocked = 0, every = 2 } = {}) {
  const out = [];
  let t = t0;
  let d = 0;
  out.push([t, START.lat, START.lon, acc, mocked]);
  for (const [metres, kmh] of legs) {
    const mps = kmh / 3.6;
    const end = d + metres;
    while (d < end - 1e-6) {
      const step = Math.min(mps * every, end - d);
      d += step;
      t += (step / mps) * 1000;
      out.push([Math.round(t), START.lat + d / M_PER_DEG_LAT, START.lon, acc, mocked]);
    }
  }
  return out;
}
const T0 = Date.parse('2026-12-08T23:35:00Z'); // 5:05 a.m. IST on 9 Dec
const run = (legs, steps, opts) => {
  const points = unpackPoints(track(T0, legs, opts));
  const last = points[points.length - 1].t;
  return checkRun({ points, steps, targetKm: 5, startedAt: T0 - 30_000, receivedAt: last + 60_000 });
};

test('track helper measures what it should', () => {
  const p = unpackPoints(track(T0, [[1000, 10]]));
  assert.ok(Math.abs(haversineM(p[0], p[p.length - 1]) - 1000) < 2);
  assert.ok(Math.abs((p[p.length - 1].t - p[0].t) / 1000 - 360) < 1);
});

test('run check: a real 5 km at 6:00 min/km passes', () => {
  const r = run([[5050, 10]], 4700);
  assert.equal(r.verdict, 'ok');
  assert.ok(r.distanceM >= 5000 && r.distanceM < 5100);
  assert.equal(r.paceSec, 360);
  assert.equal(r.stepsChecked, true);
});

test('run check: walking 5 km at 15 min/km passes, steps unknown is not held against you', () => {
  assert.equal(run([[5050, 4]], 7000).verdict, 'ok');
  const r = run([[5050, 10]], null);
  assert.equal(r.verdict, 'ok');
  assert.equal(r.stepsChecked, false);
});

test('run check: catches short, slow, fast, vehicle, fake GPS, bike, no GPS and clock tricks', () => {
  assert.equal(run([[4000, 10]], 4000).verdict, 'too-short');
  assert.equal(run([[5050, 2.5]], 9000).verdict, 'too-slow'); // 24 min/km
  assert.equal(run([[5050, 24]], 4000).verdict, 'too-fast'); // 2:30 min/km
  assert.equal(run([[2500, 10], [1500, 40], [1100, 10]], 4500).verdict, 'vehicle'); // 1.5 km in an auto mid-run
  assert.equal(run([[5050, 10]], 4700, { mocked: 1 }).verdict, 'fake-gps');
  assert.equal(run([[5050, 18]], 900).verdict, 'steps'); // bicycle: distance without steps
  const few = unpackPoints(track(T0, [[5050, 10]], { every: 400 }));
  assert.equal(checkRun({ points: few, steps: 4700, targetKm: 5, startedAt: T0, receivedAt: T0 + 3600_000 }).verdict, 'no-gps');
  // A run recorded yesterday and uploaded after today's Start tap.
  const old = unpackPoints(track(T0 - 86400_000, [[5050, 10]]));
  assert.equal(checkRun({ points: old, steps: 4700, targetKm: 5, startedAt: T0, receivedAt: T0 + 3600_000 }).verdict, 'clock');
  assert.equal(unpackPoints([[1, 'x', 2]]), null);
});

test('room run: window, upload, today board, sick days, settlement, points and the weekly keep cap', async () => {
  const a = await newUser('Bhavya'); // ₹100 deposit, runs every day
  const b = await newUser('Jainil'); // free, one failed attempt then a good run on day 1
  const c = await newUser('Meera'); // ₹50 deposit, misses a lot, one sick day
  const created = await call('POST', '/api/rooms?today=2026-12-09', a, {
    name: 'SG Highway 5 am',
    startMin: 300,
    distanceKm: 5,
    schedule: 'daily',
    weeks: 1,
    startDate: '2026-12-09',
    deposit: 100,
    tzOffsetMin: 330,
  });
  assert.equal(created.status, 201);
  const id = created.body.id;
  assert.equal(created.body.window.day, '2026-12-09');
  assert.equal(created.body.window.opens, '2026-12-08T23:30:00.000Z');
  assert.equal(created.body.window.open, false);
  assert.equal((await call('POST', '/api/rooms/join', b, { code: created.body.code, deposit: 0 })).status, 200);
  assert.equal((await call('POST', '/api/rooms/join', c, { code: created.body.code, deposit: 50 })).status, 200);

  // 4:50 a.m.: too early.
  at('2026-12-08T23:20:00Z');
  assert.equal((await call('POST', `/api/rooms/${id}/start`, a)).status, 400);
  // Uploading without a Start tap fails.
  assert.equal((await call('POST', `/api/rooms/${id}/runs`, a, { day: '2026-12-09', points: [], steps: 0 })).status, 400);

  // C takes tomorrow off sick before anything starts.
  const sick = await call('POST', `/api/rooms/${id}/sick`, c, { day: '2026-12-10' });
  assert.equal(sick.status, 200);
  assert.equal(sick.body.sickLeft, 1);
  assert.deepEqual(sick.body.mySickDays, ['2026-12-10']);

  /** Start in the window, run 5 km in 30 min, upload. */
  const runDay = async (token, day, legs = [[5050, 10]], steps = 4700) => {
    const opens = Date.parse(`${day}T00:00:00Z`) - 30 * 60_000; // 5:00 a.m. IST
    at(new Date(opens + 5 * 60_000).toISOString());
    const st = await call('POST', `/api/rooms/${id}/start`, token);
    assert.equal(st.status, 200, JSON.stringify(st.body));
    const points = track(opens + 5 * 60_000 + 20_000, legs);
    at(new Date(points[points.length - 1][0] + 60_000).toISOString());
    return call('POST', `/api/rooms/${id}/runs`, token, { day, points, steps });
  };

  // Day 1 (Wed 9 Dec).
  const good = await runDay(a, '2026-12-09');
  assert.equal(good.status, 200);
  assert.equal(good.body.ok, true);
  assert.equal((await call('POST', `/api/rooms/${id}/start`, a)).status, 409); // already done today
  const short = await runDay(b, '2026-12-09', [[3000, 10]], 2800);
  assert.equal(short.body.verdict, 'too-short');
  assert.equal(short.body.canRetry, true);

  // Board while B is out on a second try. Nobody's deposit appears anywhere in another runner's view.
  at('2026-12-09T00:10:00Z');
  assert.equal((await call('POST', `/api/rooms/${id}/start`, b)).status, 200);
  const seen = (await call('GET', `/api/rooms/${id}`, b)).body;
  assert.deepEqual(
    seen.board.runners.map((r) => [r.name, r.state]),
    [
      ['Bhavya', 'done'],
      ['Jainil', 'running'],
      ['Meera', 'not-started'],
    ],
  );
  for (const r of seen.board.runners) assert.deepEqual(Object.keys(r).sort(), ['id', 'me', 'minutes', 'name', 'nudged', 'state']);
  assert.equal(seen.board.runners[0].minutes, 30);
  assert.equal(seen.myToday.state, 'running');
  assert.equal(JSON.stringify(seen).includes('"deposit'), false);

  // Nudges: B nudges C (not started) once a day; not A (done), not themselves, not twice.
  const [ida, idb, idc] = seen.board.runners.map((r) => r.id);
  assert.match(idc, /^[a-f0-9]{12}$/);
  const nudge = await call('POST', `/api/rooms/${id}/nudge`, b, { to: idc });
  assert.equal(nudge.status, 200);
  assert.equal(nudge.body.board.runners[2].nudged, true);
  assert.equal((await call('POST', `/api/rooms/${id}/nudge`, b, { to: idc })).status, 409);
  assert.equal((await call('POST', `/api/rooms/${id}/nudge`, b, { to: ida })).status, 400);
  assert.equal((await call('POST', `/api/rooms/${id}/nudge`, b, { to: idb })).status, 400);
  assert.equal((await call('POST', `/api/rooms/${id}/nudge`, c, { to: idb })).status, 400); // B is out running
  assert.equal((await call('POST', `/api/rooms/${id}/nudge`, b, { to: 'ffffffffffff' })).status, 404);
  const cView = (await call('GET', `/api/rooms/${id}`, c)).body;
  assert.deepEqual(cView.nudgedBy, ['Jainil']);
  const cList = (await call('GET', '/api/rooms', c)).body;
  assert.deepEqual(cList.rooms[0].nudgedBy, ['Jainil']);
  assert.equal(cList.rooms[0].runDates.length, 7);
  at('2026-12-09T00:40:00Z');
  const late = await call('POST', `/api/rooms/${id}/runs`, b, {
    day: '2026-12-09',
    points: track(Date.parse('2026-12-09T00:10:30Z'), [[5050, 12]]),
    steps: 5200,
  });
  assert.equal(late.body.verdict, 'ok'); // started inside the window, finished after it: fine
  // Too late to start now.
  assert.equal((await call('POST', `/api/rooms/${id}/start`, c)).status, 400);

  // A runs the remaining 6 days, so A earns the full-week bonus. C is sick on the 10th and misses the rest.
  for (const day of ['2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15']) {
    assert.equal((await runDay(a, day)).body.ok, true, day);
  }
  // Sick days are 2 a month: C's second works, a third in December doesn't (checked in another room-free way).
  at('2026-12-12T20:00:00Z');
  assert.equal((await call('POST', `/api/rooms/${id}/sick`, c, { day: '2026-12-14' })).status, 200);
  assert.equal((await call('POST', `/api/rooms/${id}/sick`, c, { day: '2026-12-15' })).status, 400);
  assert.equal((await call('POST', `/api/rooms/${id}/sick`, c, { day: '2026-12-14', off: true })).status, 200);

  // Everything settles once each day's upload time (6 h after the window opens) is over.
  at('2026-12-16T06:00:00Z');
  const va = (await call('GET', `/api/rooms/${id}`, a)).body;
  assert.equal(va.myResults.length, 7);
  assert.ok(va.myResults.every((r) => r.status === 'done' && r.points === 10 && r.returned === 100 && r.kept === 0));
  assert.deepEqual(va.myBonusWeeks, [0]);
  assert.equal(va.myPoints, 90);
  assert.equal(va.myReturned, 700);
  assert.equal(va.myKept, 0);
  assert.equal(va.board, null);

  const vb = (await call('GET', `/api/rooms/${id}`, b)).body;
  assert.deepEqual(
    vb.myResults.map((r) => r.status),
    ['done', 'missed', 'missed', 'missed', 'missed', 'missed', 'missed'],
  );
  assert.equal(vb.myPoints, 10); // free runner: same 10 points for the same run
  assert.equal(vb.myKept, 0);

  // C: kept on 9, 11, 12 (cap of 3 for Mon 7–Sun 13), not on 13; new week: kept on 14 and 15. Sick on 10: returned.
  const vc = (await call('GET', `/api/rooms/${id}`, c)).body;
  assert.deepEqual(
    vc.myResults.map((r) => [r.day.slice(8), r.status, r.kept, r.returned]),
    [
      ['09', 'missed', 50, 0],
      ['10', 'sick', 0, 50],
      ['11', 'missed', 50, 0],
      ['12', 'missed', 50, 0],
      ['13', 'missed', 0, 50],
      ['14', 'missed', 50, 0],
      ['15', 'missed', 50, 0],
    ],
  );
  assert.equal(vc.myPoints, 0);
  assert.equal(vc.myKept, 250);

  // Points feed: stable ids, one per run plus the week bonus, so the phone adds each exactly once.
  const pts = (await call('GET', '/api/run-points', a)).body.items;
  assert.equal(pts.length, 8);
  assert.equal(new Set(pts.map((p) => p.id)).size, 8);
  assert.equal(pts.reduce((n, p) => n + p.points, 0), 90);
  assert.ok(pts.some((p) => p.id === `room:${id}:w0` && p.points === 20));
  // Settling again changes nothing.
  assert.equal((await call('GET', '/api/run-points', a)).body.items.length, 8);
  assert.equal((await call('GET', `/api/rooms/${id}`, c)).body.myKept, 250);

  // Streaks come with the rooms list: A ran 7 in a row and earned a shield; C never started one.
  const sa = (await call('GET', '/api/rooms', a)).body.streak;
  assert.equal(sa.current, 7);
  assert.equal(sa.best, 7);
  assert.equal(sa.shields, 1);
  assert.deepEqual(sa.badges, [7]);
  assert.equal(sa.nextBadge, 30);
  const sc = (await call('GET', '/api/rooms', c)).body.streak;
  assert.equal(sc.current, 0);
  assert.equal(sc.comeback, null);
});

test('streak: sick days keep it, shields save a miss, comeback brings it back', async () => {
  const { computeStreak } = await import('./streak.mjs');
  const r = (day, status) => ({ day: `2026-12-${String(day).padStart(2, '0')}`, status });
  const done = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => r(from + i, 'done'));

  assert.equal(computeStreak([...done(1, 3), r(4, 'sick'), ...done(5, 6)]).current, 5);

  // A miss breaks it: comeback needs the next 3 runs in a row.
  const broken = computeStreak([...done(1, 5), r(6, 'missed'), ...done(7, 8)]);
  assert.equal(broken.current, 2);
  assert.deepEqual(broken.comeback, { restores: 5, runsLeft: 1 });
  const back = computeStreak([...done(1, 5), r(6, 'missed'), ...done(7, 9)]);
  assert.equal(back.current, 8);
  assert.equal(back.comeback, null);
  assert.equal(back.best, 8);
  // A second miss during the comeback ends it.
  const lost = computeStreak([...done(1, 5), r(6, 'missed'), r(7, 'done'), r(8, 'missed'), ...done(9, 11)]);
  assert.equal(lost.current, 3);
  assert.equal(lost.comeback, null);
  assert.equal(lost.best, 5);

  // A full-week bonus that ended before the miss earns a shield that saves it.
  const saved = computeStreak([...done(1, 7), r(8, 'missed'), r(9, 'done')], ['2026-12-07']);
  assert.equal(saved.current, 8);
  assert.equal(saved.shields, 0);
  assert.equal(saved.shieldsUsed, 1);
  // A bonus week that ends after the miss doesn't help that miss.
  assert.equal(computeStreak([...done(1, 7), r(8, 'missed'), r(9, 'done')], ['2026-12-09']).current, 1);
  assert.equal(computeStreak([]).current, 0);
});
