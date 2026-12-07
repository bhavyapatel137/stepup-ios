// Server-side check of a room run. The phone sends its raw GPS points; the server recomputes
// distance, time and pace itself and decides. Nothing the phone says about distance or pace is trusted.
//
// Points arrive packed like the phone stores them: [t (ms), lat, lon, accuracy m, mocked 0/1].
// Same maths as src/lib/gps.ts (kept in plain JS so the server needs no TypeScript).

/** Fixes less accurate than this are ignored. */
export const MAX_ACCURACY_M = 100;
/** Jumps faster than this are GPS glitches, not movement. */
export const TELEPORT_KMH = 200;
/** Any stretch of 60 s or more faster than this is a vehicle (3:00 min/km is 20 km/h). */
export const VEHICLE_KMH = 25;
/** Pace limits for the whole run, in seconds per km: 3:00 to 20:00 min/km. */
export const FASTEST_PACE_S = 3 * 60;
export const SLOWEST_PACE_S = 20 * 60;
/** GPS distance may fall this far short of the target and still count (tiny rounding between phone and server). */
export const DISTANCE_TOLERANCE = 0.99;
/** Fewer steps than this per km means the phone moved without running (bike, scooter, car). */
export const MIN_STEPS_PER_KM = 450;
/** More steps than this per minute is shaking, not running. */
export const MAX_CADENCE = 240;
export const MIN_POINTS = 10;
export const MAX_POINTS = 8000;

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

export function haversineM(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Packed arrays → point objects. Returns null when the payload is malformed. */
export function unpackPoints(raw) {
  if (!Array.isArray(raw) || raw.length > MAX_POINTS) return null;
  const out = [];
  for (const x of raw) {
    if (!Array.isArray(x) || x.length < 3) return null;
    const [t, lat, lon, acc, mocked] = x.map(Number);
    if (![t, lat, lon].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    out.push({ t, lat, lon, acc: Number.isFinite(acc) ? acc : null, mocked: mocked === 1 });
  }
  return out;
}

/** Sorted points without inaccurate fixes, duplicates or teleport glitches. */
export function cleanTrack(points) {
  const sorted = points.filter((p) => (p.acc ?? 0) <= MAX_ACCURACY_M).sort((a, b) => a.t - b.t);
  const out = [];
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

/** Distance along the track, ignoring jitter smaller than the fixes' accuracy (min 10 m). Same as the phone. */
export function pathDistanceM(points) {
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

/** Fastest speed over any stretch of at least 60 s, including gaps where GPS dropped out. */
export function maxSustainedKmh(pts, spanSec = 60) {
  let max = 0;
  let j = 0;
  for (let i = 1; i < pts.length; i++) {
    while (j + 1 < i && pts[i].t - pts[j + 1].t >= spanSec * 1000) j++;
    const span = (pts[i].t - pts[j].t) / 1000;
    if (span < spanSec) continue;
    // Straight-line distance can only under-count, so a fast result here is never a GPS-noise artefact.
    const straight = haversineM(pts[j], pts[i]);
    const along = pathDistanceM(pts.slice(j, i + 1));
    max = Math.max(max, (Math.max(straight, along) / span) * 3.6);
  }
  return max;
}

export const REASONS = {
  ok: 'Verified',
  'no-gps': 'Not enough GPS points. Keep location on and the phone with you for the whole run.',
  'fake-gps': 'A fake-location app was detected.',
  clock: "The run's times don't match when you tapped Start.",
  'too-short': 'Distance not covered.',
  'too-fast': 'Faster than 3:00 min/km, which is a vehicle, not a run.',
  'too-slow': 'Slower than 20:00 min/km.',
  vehicle: 'Part of the route was faster than anyone runs (vehicle?).',
  steps: "Your steps don't match the distance (phone moved without running?).",
};

/**
 * Decide one run.
 * @param {object} a
 * @param {object[]} a.points  unpacked points
 * @param {number|null} a.steps steps during the run from the phone's health store (null = not available)
 * @param {number} a.targetKm
 * @param {number} a.startedAt server time (ms) when the runner tapped Start
 * @param {number} a.receivedAt server time (ms) when the run arrived
 */
export function checkRun({ points, steps, targetKm, startedAt, receivedAt }) {
  const pts = cleanTrack(points);
  const base = { distanceM: 0, durationSec: 0, paceSec: null, maxKmh: 0, stepsChecked: false };
  if (points.some((p) => p.mocked)) return { ...base, verdict: 'fake-gps' };
  if (pts.length < MIN_POINTS) return { ...base, verdict: 'no-gps' };

  const first = pts[0].t;
  const last = pts[pts.length - 1].t;
  const distanceM = Math.round(pathDistanceM(pts));
  const durationSec = Math.round((last - first) / 1000);
  const paceSec = distanceM >= 100 ? Math.round(durationSec / (distanceM / 1000)) : null;
  const maxKmh = +maxSustainedKmh(pts).toFixed(1);
  const out = { ...base, distanceM, durationSec, paceSec, maxKmh };

  // The route must start after the Start tap (GPS may need a few minutes to lock on) and end before it was sent.
  if (first < startedAt - 3 * 60_000 || first > startedAt + 15 * 60_000 || last > receivedAt + 3 * 60_000) {
    return { ...out, verdict: 'clock' };
  }
  if (distanceM < targetKm * 1000 * DISTANCE_TOLERANCE) return { ...out, verdict: 'too-short' };
  if (paceSec !== null && paceSec < FASTEST_PACE_S) return { ...out, verdict: 'too-fast' };
  if (paceSec === null || paceSec > SLOWEST_PACE_S) return { ...out, verdict: 'too-slow' };
  if (maxKmh > VEHICLE_KMH) return { ...out, verdict: 'vehicle' };
  if (typeof steps === 'number' && steps > 0) {
    out.stepsChecked = true;
    const perKm = steps / (distanceM / 1000);
    const cadence = steps / (durationSec / 60);
    if (perKm < MIN_STEPS_PER_KM || cadence > MAX_CADENCE) return { ...out, verdict: 'steps' };
  }
  return { ...out, verdict: 'ok' };
}
