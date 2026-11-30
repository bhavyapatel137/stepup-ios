/// <reference types="node" />
// Run with: npm test   (uses Node's built-in test runner, no extra installs)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canRedeem,
  canUseSickDay,
  classifySamples,
  daysToSettle,
  earnsWeekBonus,
  newChallenge,
  nextReward,
  POINTS_PER_DAY_MET,
  REWARDS,
  settleDay,
  SICK_DAYS_PER_MONTH,
  verifiedSteps,
  bestDay,
  dayCalories,
  DEFAULT_PROFILE,
  formatDuration,
  goalStreak,
  workoutKcal,
  type Challenge,
  type DaySteps,
} from './rules.ts';

const iso = (h: number, m: number) => new Date(2026, 10, 27, h, m).toISOString();

test('typed-in steps are never counted', () => {
  const r = classifySamples([
    { start: iso(7, 0), end: iso(7, 30), count: 3000, manual: false },
    { start: iso(8, 0), end: iso(8, 1), count: 5000, manual: true },
  ]);
  assert.equal(r.manual, 5000);
  assert.equal(verifiedSteps({ date: '2026-11-27', total: 8000, manual: r.manual, suspicious: r.suspicious, source: 't' }), 3000);
});

test('impossible pace is flagged, normal running is not', () => {
  const r = classifySamples([
    { start: iso(7, 0), end: iso(7, 10), count: 1800, manual: false }, // 180/min running: fine
    { start: iso(9, 0), end: iso(9, 2), count: 2000, manual: false }, // 1000/min: phone shaker
    { start: iso(10, 0), end: iso(10, 0), count: 20, manual: false }, // tiny sample: ignored
  ]);
  assert.equal(r.suspicious, 2000);
});

test('points do not depend on stake amount', () => {
  const free = newChallenge('a', 8000, 5, 0, '2026-11-23');
  const big = newChallenge('b', 8000, 5, 1000, '2026-11-23');
  assert.equal(settleDay(free, '2026-11-23', 9000).pointsAwarded, settleDay(big, '2026-11-23', 9000).pointsAwarded);
  assert.equal(settleDay(big, '2026-11-23', 9000).pointsAwarded, POINTS_PER_DAY_MET);
});

test('missed day forfeits only that day stake and gives no points', () => {
  const c = newChallenge('a', 8000, 5, 200, '2026-11-23');
  const s = settleDay(c, '2026-11-23', 7999);
  assert.deepEqual([s.status, s.pointsAwarded, s.stakeReturned, s.stakeForfeited], ['missed', 0, 0, 200]);
});

test('week bonus needs every non-sick day met', () => {
  const c: Challenge = newChallenge('a', 8000, 3, 0, '2026-11-23');
  c.days_status = { '2026-11-23': 'met', '2026-11-24': 'sick', '2026-11-25': 'met' };
  assert.equal(earnsWeekBonus(c), true);
  c.days_status['2026-11-25'] = 'missed';
  assert.equal(earnsWeekBonus(c), false);
  c.days_status = { '2026-11-23': 'sick', '2026-11-24': 'sick', '2026-11-25': 'sick' };
  assert.equal(earnsWeekBonus(c), false);
});

test('only finished days before today are settled', () => {
  const c = newChallenge('a', 8000, 5, 0, '2026-11-25');
  assert.deepEqual(daysToSettle(c, '2026-11-27'), ['2026-11-25', '2026-11-26']);
});

test('sick days are limited per month and only for today', () => {
  const today = '2026-11-27';
  const c = newChallenge('a', 8000, 5, 0, '2026-11-24');
  assert.equal(canUseSickDay([c], c, today, today), true);
  assert.equal(canUseSickDay([c], c, '2026-11-28', today), false);
  const used = newChallenge('b', 8000, 5, 0, '2026-11-10');
  for (let i = 0; i < SICK_DAYS_PER_MONTH; i++) used.days_status[`2026-11-1${i}`] = 'sick';
  assert.equal(canUseSickDay([c, used], c, today, today), false);
});

const day = (date: string, total: number, extra: Partial<DaySteps> = {}): DaySteps => ({
  date,
  total,
  manual: 0,
  suspicious: 0,
  source: 't',
  ...extra,
});

test('workout calories use MET × weight × hours', () => {
  assert.equal(workoutKcal('gym', 3600, 70), 350); // 5 MET
  assert.equal(workoutKcal('treadmill', 1800, 80), 280); // 7 MET, 30 min
  assert.equal(workoutKcal('yoga', 0, 70), 0);
  assert.equal(formatDuration(65), '01:05');
  assert.equal(formatDuration(3725), '1:02:05');
});

test('calories prefer measured health data, else estimate', () => {
  const p = { ...DEFAULT_PROFILE };
  assert.deepEqual(dayCalories(day('2026-11-27', 8000, { activeKcal: 420.4 }), p), { kcal: 420, measured: true });
  const est = dayCalories(day('2026-11-27', 8000, { activeKcal: null }), p);
  assert.equal(est.measured, false);
  assert.ok(est.kcal > 150 && est.kcal < 300, `estimate ${est.kcal}`);
});

test('streak keeps counting while today is still in progress', () => {
  const g = 8000;
  const days = [day('d1', 9000), day('d2', 3000), day('d3', 8500), day('d4', 10000), day('today', 2000)];
  assert.equal(goalStreak(days, g), 2); // today not done yet: d3 + d4
  days[4] = day('today', 8200);
  assert.equal(goalStreak(days, g), 3);
  assert.equal(bestDay(days)?.date, 'd4');
});

test('first reward is reachable in week one, out-of-stock is blocked', () => {
  assert.equal(nextReward(0)?.points, 50);
  const r = REWARDS[0];
  assert.equal(canRedeem(70, r, 5).ok, true);
  assert.equal(canRedeem(70, r, 0).ok, false);
  assert.equal(canRedeem(40, r, 5).ok, false);
});
