import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkDay,
  cleanTrack,
  formatPace,
  haversineM,
  STATIONARY_ALLOWANCE,
  trackStats,
  workoutVerdict,
  type GpsPoint,
} from './gps.ts';
import type { StepSample } from './rules.ts';

const T0 = Date.parse('2026-12-03T08:00:00Z');
const MIN = 60_000;
// Ahmedabad; 0.001° latitude ≈ 111 m.
const LAT = 23.03;
const LON = 72.58;

/** Points every `everySec` for `minutes`, moving north at `kmh`. */
function track(startMs: number, minutes: number, kmh: number, everySec = 30, extra: Partial<GpsPoint> = {}): GpsPoint[] {
  const pts: GpsPoint[] = [];
  for (let s = 0; s <= minutes * 60; s += everySec) {
    const metres = (kmh / 3.6) * s;
    pts.push({ t: startMs + s * 1000, lat: LAT + metres / 111_195, lon: LON, acc: 8, ...extra });
  }
  return pts;
}

const sample = (startMs: number, minutes: number, count: number, manual = false): StepSample => ({
  start: new Date(startMs).toISOString(),
  end: new Date(startMs + minutes * MIN).toISOString(),
  count,
  manual,
});

test('haversine distance is right', () => {
  const d = haversineM({ lat: LAT, lon: LON }, { lat: LAT + 0.01, lon: LON });
  assert.ok(Math.abs(d - 1112) < 5, `got ${d}`);
});

test('inaccurate fixes and teleports are dropped', () => {
  const pts = track(T0, 2, 5);
  pts.splice(2, 0, { t: pts[1].t + 1, lat: LAT + 1, lon: LON, acc: 5 }); // 111 km in 1 ms
  pts.push({ t: pts[pts.length - 1].t + 1000, lat: LAT, lon: LON, acc: 500 });
  const clean = cleanTrack(pts);
  assert.equal(clean.length, track(T0, 2, 5).length);
});

test('a 5 km/h walk measures about right and jitter adds nothing when still', () => {
  const walk = trackStats(track(T0, 30, 5));
  assert.ok(Math.abs(walk.distanceM - 2500) < 150, `distance ${walk.distanceM}`);
  assert.ok(walk.avgKmh > 4.5 && walk.avgKmh < 5.5);

  const still: GpsPoint[] = Array.from({ length: 60 }, (_, i) => ({
    t: T0 + i * 30_000,
    lat: LAT + (i % 2 ? 0.00004 : -0.00004), // ±4 m jitter
    lon: LON,
    acc: 10,
  }));
  assert.equal(trackStats(still).distanceM, 0);
});

test('walking steps with matching movement are all kept', () => {
  const samples = [sample(T0, 60, 6000)];
  const r = checkDay(samples, track(T0, 60, 5), 6000, 0.7);
  assert.equal(r.excluded, 0);
  assert.equal(r.vehicle, 0);
  assert.equal(r.stationary, 0);
  assert.ok(r.checked > 5900);
});

test('steps counted during a vehicle ride are removed', () => {
  const samples = [sample(T0, 30, 1500)];
  const r = checkDay(samples, track(T0, 30, 35), 1500, 0.7);
  assert.ok(r.vehicle > 1400, `vehicle ${r.vehicle}`);
  assert.equal(r.excluded, r.vehicle);
});

test('shaking the phone in place: allowance kept, rest removed', () => {
  const samples = [sample(T0, 120, 12000)]; // 12k "steps" without moving
  const still = track(T0, 120, 0);
  const r = checkDay(samples, still, 12000, 0.7);
  assert.ok(r.stationary > 11900);
  assert.equal(r.excluded, r.stationary - STATIONARY_ALLOWANCE);
});

test('treadmill workouts are exempt from the stillness check', () => {
  const samples = [sample(T0, 60, 6000)];
  const r = checkDay(samples, track(T0, 60, 0), 6000, 0.7, [{ start: T0, end: T0 + 60 * MIN }]);
  assert.equal(r.stationary, 0);
  assert.equal(r.excluded, 0);
});

test('fake GPS apps are caught and windows without GPS are not judged', () => {
  const samples = [sample(T0, 20, 2000), sample(T0 + 120 * MIN, 20, 2000)];
  const r = checkDay(samples, track(T0, 20, 5, 30, { mocked: true }), 4000, 0.7);
  assert.ok(r.fakeGps > 1900);
  assert.ok(r.checked < 2100, 'second walk had no GPS, so it is unchecked');
});

test('manual steps are ignored and overlapping phone+watch samples are scaled to the total', () => {
  const samples = [sample(T0, 30, 1500), sample(T0, 30, 1500), sample(T0, 30, 999, true)];
  const r = checkDay(samples, track(T0, 30, 35), 1500, 0.7);
  assert.ok(r.vehicle <= 1500 && r.vehicle > 1400, `vehicle ${r.vehicle}`);
});

test('workout verdicts', () => {
  const walk = trackStats(track(T0, 20, 5));
  assert.equal(workoutVerdict('walk', 2000, walk, 41), 'ok');
  assert.equal(workoutVerdict('walk', 2000, trackStats(track(T0, 20, 0)), 41), 'shaking');
  assert.equal(workoutVerdict('run', 3000, trackStats(track(T0, 20, 40)), 41), 'vehicle');
  assert.equal(workoutVerdict('cycling', 0, trackStats(track(T0, 20, 25)), 41), 'ok');
  assert.equal(workoutVerdict('walk', 2000, trackStats(track(T0, 20, 5, 30, { mocked: true })), 41), 'fake-gps');
  assert.equal(workoutVerdict('walk', 2000, trackStats([]), 0), 'no-gps');
});

test('pace format', () => {
  assert.equal(formatPace(1000, 365), '6:05');
  assert.equal(formatPace(10, 60), '–');
});
