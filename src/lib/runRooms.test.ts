import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countdown, formatTime, MAX_UPLOAD_POINTS, maxPoints, nextRun, packRoute, runCount, stepTime, targetProgress } from './runRooms.ts';

test('formats start times', () => {
  assert.equal(formatTime(300), '5:00 AM');
  assert.equal(formatTime(390), '6:30 AM');
  assert.equal(formatTime(720), '12:00 PM');
  assert.equal(formatTime(1110), '6:30 PM');
});

test('time stepper stays between 4 AM and 9 PM', () => {
  assert.equal(stepTime(240, -15), 240);
  assert.equal(stepTime(1260, 15), 1260);
  assert.equal(stepTime(300, 15), 315);
});

test('next run skips closed windows and flags an open one', () => {
  const dates = ['2026-12-07', '2026-12-08'];
  const before = nextRun(dates, 300, new Date(2026, 11, 7, 4, 0));
  assert.equal(before?.day, '2026-12-07');
  assert.equal(before?.open, false);
  const during = nextRun(dates, 300, new Date(2026, 11, 7, 5, 30));
  assert.equal(during?.open, true);
  assert.equal(nextRun(dates, 300, new Date(2026, 11, 7, 6, 1))?.day, '2026-12-08');
  assert.equal(nextRun(dates, 300, new Date(2026, 11, 9)), null);
});

test('countdown text', () => {
  const now = new Date(2026, 11, 7, 3, 0);
  assert.equal(countdown(new Date(2026, 11, 7, 3, 45), now), 'in 45 min');
  assert.equal(countdown(new Date(2026, 11, 7, 5, 0), now), 'in 2 h 00 min');
  assert.equal(countdown(new Date(2026, 11, 10, 3, 0), now), 'in 3 days');
  assert.equal(countdown(now, now), 'now');
});

test('run counts and points are the same with or without a deposit', () => {
  assert.equal(runCount('weekdays', 1, '2026-12-07'), 5);
  assert.equal(runCount('weekends', 2, '2026-12-07'), 4);
  assert.equal(runCount('daily', 4, '2026-12-07'), 28);
  assert.equal(maxPoints(5, 1), 70); // ~70 points a week, as in the business model
});

test('room run upload: packs the route like the phone stores it, thins very long runs', () => {
  const pts = Array.from({ length: 10 }, (_, i) => ({ t: 1000 * i, lat: 23.0225 + i * 1e-4, lon: 72.5714, acc: 4.6, mocked: i === 3 }));
  const packed = packRoute(pts);
  assert.deepEqual(packed[0], [0, 23.0225, 72.5714, 5, 0]);
  assert.equal(packed[3][4], 1);
  const long = Array.from({ length: 20000 }, (_, i) => ({ t: i * 2000, lat: 23, lon: 72, acc: null }));
  const thin = packRoute(long);
  assert.equal(thin.length, MAX_UPLOAD_POINTS);
  assert.equal(thin[0][0], 0);
  assert.equal(thin[thin.length - 1][0], 19999 * 2000);
});

test('distance progress towards the room target', () => {
  assert.equal(targetProgress(2500, 5), 0.5);
  assert.equal(targetProgress(6000, 5), 1);
  assert.equal(targetProgress(-5, 5), 0);
});
