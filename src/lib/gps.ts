// GPS anti-cheat and route maths. Pure TypeScript (unit-tested in gps.test.ts).
//
// Idea: steps must come with matching movement.
//  - Steps while the phone moves faster than any walker or runner  -> vehicle ride (auto, bike, bus). Excluded.
//  - Steps while location says the phone barely moved               -> shaking, or indoor walking. Allowed up to a
//    daily allowance (people do walk at home and in offices), the rest excluded. Treadmill/gym workouts are exempt.
//  - Steps while a fake-GPS app is active                           -> excluded.
// Windows with no location data are not judged ("unchecked").
import type { StepSample } from './rules.ts';

export type GpsPoint = {
  t: number; // ms since epoch
  lat: number;
  lon: number;
  /** Horizontal accuracy in metres (null = unknown). */
  acc: number | null;
  mocked?: boolean;
};

/** Points less accurate than this are ignored. */
export const MAX_ACCURACY_M = 100;
/** Jumps faster than this are GPS glitches, not movement. */
export const TELEPORT_KMH = 200;
/** Sustained speed above this is a vehicle; nobody walks or jogs at it. */
export const VEHICLE_KMH = 20;
/** Steps a day that may come from barely-moving windows (home, office, kitchen). */
export const STATIONARY_ALLOWANCE = 4000;
/** If GPS distance is below this share of the distance the steps imply, the window counts as stationary. */
export const STATIONARY_RATIO = 0.25;
export const WINDOW_MIN = 10;
/** A walking/running workout with fewer metres per step than this was not walking. */
export const MIN_M_PER_STEP = 0.2;

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Sorted, de-duplicated points without inaccurate fixes or teleport glitches. Mocked points are kept (they are evidence). */
export function cleanTrack(points: GpsPoint[]): GpsPoint[] {
  const sorted = points
    .filter((p) => (p.acc ?? 0) <= MAX_ACCURACY_M && Number.isFinite(p.lat) && Number.isFinite(p.lon))
    .sort((a, b) => a.t - b.t);
  const out: GpsPoint[] = [];
  for (const p of sorted) {
    const prev = out[out.length - 1];
    if (prev) {
      if (p.t === prev.t) continue;
      const kmh = (haversineM(prev, p) / ((p.t - prev.t) / 1000)) * 3.6;
      if (kmh > TELEPORT_KMH) continue;
    }
    out.push(p);
  }
  return out;
}

/**
 * Distance along the track, ignoring GPS jitter: a step is only counted once the phone has moved
 * further from the last anchor than the fixes' accuracy (min 10 m).
 */
export function pathDistanceM(points: GpsPoint[]): number {
  if (points.length < 2) return 0;
  let anchor = points[0];
  let d = 0;
  for (const p of points.slice(1)) {
    const step = haversineM(anchor, p);
    const noise = Math.max(10, Math.max(anchor.acc ?? 0, p.acc ?? 0) * 0.5);
    if (step > noise) {
      d += step;
      anchor = p;
    }
  }
  return d;
}

export type TrackStats = { distanceM: number; durationSec: number; avgKmh: number; maxKmh: number; mocked: boolean };

/** Max speed is measured over stretches of at least 30 s so single noisy fixes don't spike it. */
export function trackStats(raw: GpsPoint[]): TrackStats {
  const pts = cleanTrack(raw);
  const mocked = raw.some((p) => p.mocked);
  if (pts.length < 2) return { distanceM: 0, durationSec: 0, avgKmh: 0, maxKmh: 0, mocked };
  const distanceM = pathDistanceM(pts);
  const durationSec = (pts[pts.length - 1].t - pts[0].t) / 1000;
  let maxKmh = 0;
  let j = 0;
  for (let i = 1; i < pts.length; i++) {
    while (j < i && pts[i].t - pts[j + 1].t >= 30_000) j++;
    const span = (pts[i].t - pts[j].t) / 1000;
    if (span >= 30) maxKmh = Math.max(maxKmh, (pathDistanceM(pts.slice(j, i + 1)) / span) * 3.6);
  }
  const avgKmh = durationSec > 0 ? (distanceM / durationSec) * 3.6 : 0;
  return { distanceM, durationSec, avgKmh, maxKmh, mocked };
}

// ---------- Daily check ----------

export type GpsDayCheck = {
  /** Steps in windows that had location data. */
  checked: number;
  vehicle: number;
  /** Steps in windows where the phone barely moved (before the allowance). */
  stationary: number;
  fakeGps: number;
  /** Steps removed from the day after the stationary allowance. */
  excluded: number;
};

/** Steps of each sample that fall inside [from, to), assuming steps are spread evenly over the sample. */
function stepsIn(samples: StepSample[], from: number, to: number): number {
  let n = 0;
  for (const s of samples) {
    if (s.manual) continue;
    const a = Date.parse(s.start);
    const b = Date.parse(s.end);
    const overlap = Math.min(b, to) - Math.max(a, from);
    if (overlap <= 0) continue;
    n += b > a ? (s.count * overlap) / (b - a) : s.count;
  }
  return n;
}

/**
 * Compare a day's step samples with that day's location points.
 * `exempt` = time ranges (e.g. treadmill or gym workouts) where standing still is expected.
 * `dayTotal` = the health store's de-duplicated total: phone and watch samples can overlap, so
 * window counts are scaled down to it.
 */
export function checkDay(
  samples: StepSample[],
  rawPoints: GpsPoint[],
  dayTotal: number,
  strideM: number,
  exempt: { start: number; end: number }[] = [],
): GpsDayCheck {
  const result: GpsDayCheck = { checked: 0, vehicle: 0, stationary: 0, fakeGps: 0, excluded: 0 };
  const real = samples.filter((s) => !s.manual);
  if (!real.length || !rawPoints.length) return result;
  const pts = cleanTrack(rawPoints);
  const mockedPts = rawPoints.filter((p) => p.mocked);

  const dayStart = Math.min(...real.map((s) => Date.parse(s.start)));
  const dayEnd = Math.max(...real.map((s) => Date.parse(s.end)));
  const rawSum = stepsIn(real, dayStart, dayEnd + 1);
  const scale = rawSum > dayTotal && rawSum > 0 ? dayTotal / rawSum : 1;
  const W = WINDOW_MIN * 60_000;
  const pad = 5 * 60_000;

  for (let from = Math.floor(dayStart / W) * W; from < dayEnd; from += W) {
    const to = from + W;
    const steps = stepsIn(real, from, to) * scale;
    if (steps < 1) continue;
    if (mockedPts.some((p) => p.t >= from - pad && p.t < to + pad)) {
      result.fakeGps += steps;
      result.checked += steps;
      continue;
    }
    const near = pts.filter((p) => p.t >= from - pad && p.t < to + pad);
    if (near.length < 2) continue; // no data: unchecked
    result.checked += steps;
    const span = (near[near.length - 1].t - near[0].t) / 1000;
    const path = pathDistanceM(near);
    const kmh = span >= 120 ? (path / span) * 3.6 : 0;
    if (kmh >= VEHICLE_KMH) {
      result.vehicle += steps;
      continue;
    }
    const isExempt = exempt.some((e) => e.start < to && e.end > from);
    // Only judge stillness when the steps would have moved the phone clearly beyond GPS noise.
    if (!isExempt && steps >= 200 && path < STATIONARY_RATIO * steps * strideM) result.stationary += steps;
  }

  const round = (n: number) => Math.round(n);
  result.checked = round(result.checked);
  result.vehicle = round(result.vehicle);
  result.stationary = round(result.stationary);
  result.fakeGps = round(result.fakeGps);
  result.excluded = result.vehicle + result.fakeGps + Math.max(0, result.stationary - STATIONARY_ALLOWANCE);
  return result;
}

// ---------- Workouts ----------

export type WorkoutVerdict = 'ok' | 'shaking' | 'vehicle' | 'fake-gps' | 'no-gps';

/** For GPS-tracked walks, runs and rides: do the steps and the speed make sense? */
export function workoutVerdict(type: string, steps: number, stats: TrackStats, gpsPoints: number): WorkoutVerdict {
  if (stats.mocked) return 'fake-gps';
  if (gpsPoints < 3 || stats.durationSec < 60) return 'no-gps';
  const vehicleLimit = type === 'cycling' ? 45 : VEHICLE_KMH;
  if (stats.avgKmh >= vehicleLimit) return 'vehicle';
  if ((type === 'walk' || type === 'run') && steps >= 300 && stats.distanceM < steps * MIN_M_PER_STEP) return 'shaking';
  return 'ok';
}

export const VERDICT_TEXT: Record<WorkoutVerdict, string> = {
  ok: 'GPS verified',
  shaking: 'Steps without movement (phone shaking?)',
  vehicle: 'Too fast for this activity (vehicle?)',
  'fake-gps': 'Fake GPS app detected',
  'no-gps': 'No GPS signal',
};

/** Keep at most `max` points, evenly spaced (always keeps first and last). For storing routes. */
export function simplify<T>(points: T[], max = 300): T[] {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  return Array.from({ length: max }, (_, i) => points[Math.round(i * step)]);
}

/** min/km, e.g. "6:05". */
export function formatPace(distanceM: number, seconds: number): string {
  if (distanceM < 50 || seconds <= 0) return '–';
  const secPerKm = seconds / (distanceM / 1000);
  if (secPerKm > 60 * 60) return '–';
  const m = Math.floor(secPerKm / 60);
  const s = Math.round(secPerKm % 60);
  return `${m}:${String(s === 60 ? 0 : s).padStart(2, '0')}`;
}
