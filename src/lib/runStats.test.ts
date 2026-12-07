import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trackStats, type GpsPoint } from './gps.ts';
import type { LedgerEntry, Workout } from './rules.ts';
import {
  advanceKm,
  bestStretch,
  clockTime,
  kmSplits,
  mmss,
  newKmTracker,
  personalBests,
  runShareText,
  runTotals,
  weekStart,
  wrapped,
  wrappedText,
} from './runStats.ts';

const LAT = 23.03;
const LON = 72.58;

/** A straight route north, one fix every `everySec`, with a pace (sec per km) for each leg of `legKm` km. */
function route(t0: number, paces: number[], legKm = 1, everySec = 2, tailM = 0): GpsPoint[] {
  const pts: GpsPoint[] = [];
  let t = t0;
  let m = 0;
  pts.push({ t, lat: LAT, lon: LON, acc: 5 });
  for (const pace of paces) {
    const speed = 1000 / pace; // m/s
    const legEnd = m + legKm * 1000;
    while (m < legEnd - 1e-6) {
      const dt = Math.min(everySec, (legEnd - m) / speed);
      t += dt * 1000;
      m += speed * dt;
      pts.push({ t: Math.round(t), lat: LAT + m / 111_195, lon: LON, acc: 5 });
    }
  }
  // GPS loses the last few metres (steps under 10 m wait for the next fix), so real runs go a little past the line.
  if (tailM) pts.push({ t: Math.round(t + (tailM / (1000 / paces[paces.length - 1])) * 1000), lat: LAT + (m + tailM) / 111_195, lon: LON, acc: 5 });
  return pts;
}

const T0 = Date.UTC(2026, 11, 8, 0, 45); // 6:15 AM in India

test('km splits follow the pace of each km and add up to the GPS distance', () => {
  const pts = route(T0, [330, 300, 360], 1, 2, 20);
  const r = kmSplits(pts);
  assert.equal(r.splits.length, 3);
  r.splits.forEach((s, i) => assert.ok(Math.abs(s - [330, 300, 360][i]) <= 2, `split ${i + 1} = ${s}`));
  assert.ok(Math.abs(r.distanceM - trackStats(pts).distanceM) < 0.01, 'same distance as trackStats');
  assert.ok(r.currentM < 25);
});

test('a half-finished km shows how far and how long into it', () => {
  const pts = route(T0, [300, 300], 0.75); // 1.5 km at 5:00 /km
  const r = kmSplits(pts);
  assert.equal(r.splits.length, 1);
  assert.ok(Math.abs(r.currentM - 500) < 5, `current ${r.currentM}`);
  assert.ok(Math.abs(r.currentSec - 150) <= 2, `current sec ${r.currentSec}`);
});

test('live tracker gives the same marks fed in batches, and skips glitches', () => {
  const pts = route(T0, [320, 310], 1, 2, 20);
  // A wild fix in the middle (5 km away) must be ignored.
  pts.splice(200, 0, { t: pts[199].t + 500, lat: LAT + 0.05, lon: LON, acc: 5 });
  let st = newKmTracker();
  const marks = [];
  for (let i = 0; i < pts.length; i += 7) {
    const r = advanceKm(st, pts.slice(i, i + 7));
    st = r.state;
    marks.push(...r.marks);
  }
  assert.deepEqual(
    marks.map((m) => m.km),
    [1, 2],
  );
  assert.ok(Math.abs(marks[0].splitSec - 320) <= 2);
  assert.ok(Math.abs(marks[1].totalSec - 630) <= 3);
  assert.deepEqual(st.splits, kmSplits(pts).splits);
});

test('best stretch and formatting', () => {
  assert.equal(bestStretch([300, 290, 310, 280, 300, 295], 5), 1475);
  assert.equal(bestStretch([300, 290], 5), null);
  assert.equal(bestStretch([300, 290, 310], 1), 290);
  assert.equal(mmss(331.4), '5:31');
  assert.equal(clockTime(5 * 60 + 48), '5:48 AM');
  assert.equal(clockTime(0), '12:00 AM');
  assert.equal(clockTime(13 * 60 + 5), '1:05 PM');
});

const run = (start: string, km: number, sec: number, extra: Partial<Workout> = {}): Workout => ({
  id: start,
  type: 'run',
  start,
  end: start,
  activeSec: sec,
  steps: 0,
  kcal: 0,
  distanceM: km * 1000,
  verdict: 'ok',
  ...extra,
});

test('totals and personal bests count only GPS-verified runs', () => {
  const ws: Workout[] = [
    run('2026-12-01T00:50:00Z', 5, 1600, { splits: [330, 320, 310, 325, 315] }),
    run('2026-12-03T00:20:00Z', 3, 960, { splits: [320, 315, 325] }),
    run('2026-12-04T00:30:00Z', 10, 2000, { verdict: 'vehicle', splits: [200, 200, 200, 200, 200] }),
    { ...run('2026-12-05T00:30:00Z', 2, 900), type: 'walk' },
  ];
  const t = runTotals(ws);
  assert.equal(t.runs, 2);
  assert.equal(t.km, 8);
  assert.equal(t.sec, 2560);
  assert.equal(t.paceSec, 320);
  const b = personalBests(ws);
  assert.equal(b.longestKm?.value, 5);
  assert.equal(b.fastestKm?.value, 310);
  assert.equal(b.fastest5k?.value, 1600);
  assert.equal(b.bestPace?.value, 320);
  assert.ok(b.earliest);
});

test('weeks start on Monday', () => {
  const mon = weekStart(new Date(2026, 11, 10, 7)); // Thu 10 Dec 2026
  assert.equal(mon.getDay(), 1);
  assert.equal(mon.getDate(), 7);
  assert.equal(weekStart(new Date(2026, 11, 13, 22)).getDate(), 7); // Sunday belongs to the same week
});

test('Wrapped covers one month, adds earned points only, and never mentions money', () => {
  const ws: Workout[] = [
    run(new Date(2026, 11, 1, 6, 20).toISOString(), 5, 1600, { splits: [330, 320, 310, 325, 315] }),
    run(new Date(2026, 11, 8, 5, 48).toISOString(), 3, 960),
    run(new Date(2026, 11, 15, 6, 5).toISOString(), 4, 1300),
    run(new Date(2026, 10, 28, 5, 0).toISOString(), 8, 2600), // November: not in December's Wrapped
  ];
  const ledger: LedgerEntry[] = [
    { id: 'a', at: new Date(2026, 11, 2).toISOString(), delta: 10, reason: 'run' },
    { id: 'b', at: new Date(2026, 11, 9).toISOString(), delta: 30, reason: 'run + week' },
    { id: 'c', at: new Date(2026, 11, 10).toISOString(), delta: -50, reason: 'Redeemed' },
    { id: 'd', at: new Date(2026, 10, 20).toISOString(), delta: 10, reason: 'Nov' },
  ];
  const w = wrapped(ws, ledger, { kind: 'month', year: 2026, month: 11 });
  assert.equal(w.totals.runs, 3);
  assert.equal(w.totals.km, 12);
  assert.equal(w.points, 40);
  assert.equal(w.bests.earliest?.value, 5 * 60 + 48);
  assert.equal(w.favouriteDay, 'Tuesday');
  const text = wrappedText(w, 9, 'https://example.test');
  assert.match(text, /December 2026/);
  assert.match(text, /3 runs · 12\.0 km/);
  assert.match(text, /Earliest start: 5:48 AM/);
  assert.match(text, /Fastest km: 5:10/);
  assert.match(text, /Best streak: 9 runs/);
  assert.match(text, /Points earned: 40/);
  assert.doesNotMatch(text, /₹|deposit|money|cash/i);
  const year = wrapped(ws, ledger, { kind: 'year', year: 2026 });
  assert.equal(year.totals.runs, 4);
  // A tie between weekdays names no favourite.
  const thursdays = [3, 10].map((d) => run(new Date(2026, 11, d, 6).toISOString(), 3, 960));
  const tie = wrapped([...ws.slice(0, 2), ...thursdays], [], { kind: 'month', year: 2026, month: 11 });
  assert.equal(tie.favouriteDay, null);
});

test('run share text has distance, pace and splits', () => {
  const text = runShareText(run('2026-12-01T00:50:00Z', 3, 960, { splits: [320, 315, 325] }), 'https://example.test');
  assert.match(text, /Ran 3\.00 km in 16:00 \(5:20 \/km\)/);
  assert.match(text, /Splits: 5:20 · 5:15 · 5:25/);
});
