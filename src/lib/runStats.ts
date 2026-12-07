// Km splits, running totals, personal bests and the monthly "Wrapped" recap. Pure TypeScript (runStats.test.ts).
//
// Distances use exactly the same rules as gps.ts (cleanTrack + pathDistanceM), so the splits add up to the km the
// app shows. Split times come from GPS timestamps, so a pause inside a km counts towards that km.
import { haversineM, MAX_ACCURACY_M, TELEPORT_KMH, type GpsPoint } from './gps.ts';
import type { LedgerEntry, Workout } from './rules.ts';

// ---------- Km splits ----------

export type KmTracker = {
  /** Last accepted fix (for the glitch check). */
  prev: GpsPoint | null;
  /** Last fix that counted towards the distance. */
  anchor: GpsPoint | null;
  startT: number | null;
  distanceM: number;
  /** Seconds for each full km so far. */
  splits: number[];
  /** When the last km mark was crossed (ms). */
  lastMarkT: number | null;
};

export type KmMark = { km: number; splitSec: number; totalSec: number };

export const newKmTracker = (): KmTracker => ({ prev: null, anchor: null, startT: null, distanceM: 0, splits: [], lastMarkT: null });

/**
 * Feeds fixes (in time order) into the tracker and returns the km marks crossed on the way.
 * Used live by the background location task (km alerts) and after the run (saved splits).
 */
export function advanceKm(st: KmTracker, points: GpsPoint[]): { state: KmTracker; marks: KmMark[] } {
  let { prev, anchor, startT, distanceM, lastMarkT } = st;
  const splits = [...st.splits];
  const marks: KmMark[] = [];
  for (const p of points) {
    if ((p.acc ?? 0) > MAX_ACCURACY_M || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
    if (prev) {
      if (p.t <= prev.t) continue;
      if ((haversineM(prev, p) / ((p.t - prev.t) / 1000)) * 3.6 > TELEPORT_KMH) continue;
    }
    prev = p;
    if (!anchor) {
      anchor = p;
      startT = p.t;
      lastMarkT = p.t;
      continue;
    }
    const step = haversineM(anchor, p);
    const noise = Math.max(10, Math.max(anchor.acc ?? 0, p.acc ?? 0) * 0.5);
    if (step <= noise) continue;
    const before = distanceM;
    distanceM += step;
    while (distanceM >= (splits.length + 1) * 1000) {
      const mark = (splits.length + 1) * 1000;
      const crossT = anchor.t + ((mark - before) / step) * (p.t - anchor.t);
      const splitSec = Math.round((crossT - (lastMarkT ?? crossT)) / 1000);
      splits.push(splitSec);
      lastMarkT = crossT;
      marks.push({ km: splits.length, splitSec, totalSec: Math.round((crossT - (startT ?? crossT)) / 1000) });
    }
    anchor = p;
  }
  return { state: { prev, anchor, startT, distanceM, splits, lastMarkT }, marks };
}

/** Splits for a whole route, plus how far into the current km the runner is. */
export function kmSplits(points: GpsPoint[]): { splits: number[]; distanceM: number; currentM: number; currentSec: number } {
  const sorted = [...points].sort((a, b) => a.t - b.t);
  const { state } = advanceKm(newKmTracker(), sorted);
  const lastT = state.prev?.t ?? 0;
  return {
    splits: state.splits,
    distanceM: state.distanceM,
    currentM: state.distanceM - state.splits.length * 1000,
    currentSec: state.lastMarkT !== null ? Math.max(0, Math.round((lastT - state.lastMarkT) / 1000)) : 0,
  };
}

/** 5:42 style, for a split or a pace in seconds per km. */
export function mmss(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Fastest stretch of `n` whole km in a row, in seconds (e.g. n = 5 for a 5 km best). */
export function bestStretch(splits: number[] | undefined, n: number): number | null {
  if (!splits || splits.length < n || n < 1) return null;
  let sum = splits.slice(0, n).reduce((a, b) => a + b, 0);
  let best = sum;
  for (let i = n; i < splits.length; i++) {
    sum += splits[i] - splits[i - n];
    best = Math.min(best, sum);
  }
  return best;
}

// ---------- Totals and bests ----------

/** Runs that count for stats: GPS-verified runs of at least 200 m. */
export function countedRuns(ws: Workout[]): Workout[] {
  return ws.filter((w) => w.type === 'run' && w.verdict === 'ok' && (w.distanceM ?? 0) >= 200);
}

export type RunTotals = { runs: number; km: number; sec: number; paceSec: number | null; days: number };

export function runTotals(ws: Workout[]): RunTotals {
  const runs = countedRuns(ws);
  const m = runs.reduce((a, w) => a + (w.distanceM ?? 0), 0);
  const sec = runs.reduce((a, w) => a + w.activeSec, 0);
  const days = new Set(runs.map((w) => localDay(new Date(w.start)))).size;
  return { runs: runs.length, km: m / 1000, sec, paceSec: m >= 200 ? sec / (m / 1000) : null, days };
}

export type Best = { value: number; at: string };
export type Bests = {
  longestKm: Best | null;
  fastestKm: Best | null;
  fastest5k: Best | null;
  /** Best average pace on a run of at least 1 km, seconds per km. */
  bestPace: Best | null;
  /** Earliest start, minutes after midnight (local time). */
  earliest: Best | null;
};

export function personalBests(ws: Workout[]): Bests {
  const out: Bests = { longestKm: null, fastestKm: null, fastest5k: null, bestPace: null, earliest: null };
  const better = (cur: Best | null, value: number | null, at: string, higher = false): Best | null =>
    value === null || !Number.isFinite(value) ? cur : !cur || (higher ? value > cur.value : value < cur.value) ? { value, at } : cur;
  for (const w of countedRuns(ws)) {
    const km = (w.distanceM ?? 0) / 1000;
    const d = new Date(w.start);
    out.longestKm = better(out.longestKm, km, w.start, true);
    out.fastestKm = better(out.fastestKm, bestStretch(w.splits, 1), w.start);
    out.fastest5k = better(out.fastest5k, bestStretch(w.splits, 5), w.start);
    if (km >= 1) out.bestPace = better(out.bestPace, w.activeSec / km, w.start);
    out.earliest = better(out.earliest, d.getHours() * 60 + d.getMinutes(), w.start);
  }
  return out;
}

// ---------- Periods ----------

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Monday 00:00 of the week `now` is in, local time. */
export function weekStart(now: Date): Date {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

export const inRange = (ws: Workout[], from: Date, to: Date) =>
  ws.filter((w) => {
    const t = Date.parse(w.start);
    return t >= from.getTime() && t < to.getTime();
  });

export type WrapPeriod = { kind: 'month'; year: number; month: number } | { kind: 'year'; year: number };

export function periodBounds(p: WrapPeriod): [Date, Date] {
  return p.kind === 'month'
    ? [new Date(p.year, p.month, 1), new Date(p.year, p.month + 1, 1)]
    : [new Date(p.year, 0, 1), new Date(p.year + 1, 0, 1)];
}

export function periodLabel(p: WrapPeriod): string {
  return p.kind === 'year'
    ? String(p.year)
    : new Date(p.year, p.month, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

// ---------- Wrapped ----------

export type Wrapped = {
  label: string;
  totals: RunTotals;
  bests: Bests;
  points: number;
  /** The weekday with the most runs, e.g. "Tuesday". */
  favouriteDay: string | null;
};

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function wrapped(ws: Workout[], ledger: LedgerEntry[], p: WrapPeriod): Wrapped {
  const [from, to] = periodBounds(p);
  const runs = countedRuns(inRange(ws, from, to));
  const byDay = new Array(7).fill(0) as number[];
  for (const w of runs) byDay[new Date(w.start).getDay()]++;
  const top = Math.max(...byDay);
  const points = ledger
    .filter((e) => e.delta > 0 && Date.parse(e.at) >= from.getTime() && Date.parse(e.at) < to.getTime())
    .reduce((a, e) => a + e.delta, 0);
  return {
    label: periodLabel(p),
    totals: runTotals(runs),
    bests: personalBests(runs),
    points,
    // Only when one weekday clearly leads (at least 2 runs, no tie).
    favouriteDay: top >= 2 && byDay.filter((n) => n === top).length === 1 ? WEEKDAYS[byDay.indexOf(top)] : null,
  };
}

export function clockTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

export function hoursMinutes(sec: number): string {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** The text that goes to WhatsApp. Points only: never money, deposits or anyone else's results. */
export function wrappedText(w: Wrapped, bestStreak: number | null, link: string): string {
  const t = w.totals;
  const lines = [`My ${w.label} on Streakr 🏃`, `${t.runs} ${t.runs === 1 ? 'run' : 'runs'} · ${t.km.toFixed(1)} km · ${hoursMinutes(t.sec)}`];
  if (w.bests.earliest) lines.push(`Earliest start: ${clockTime(w.bests.earliest.value)}`);
  if (w.bests.longestKm) lines.push(`Longest run: ${w.bests.longestKm.value.toFixed(2)} km`);
  if (w.bests.fastestKm) lines.push(`Fastest km: ${mmss(w.bests.fastestKm.value)}`);
  if (bestStreak) lines.push(`Best streak: ${bestStreak} ${bestStreak === 1 ? 'run' : 'runs'} 🔥`);
  if (w.points > 0) lines.push(`Points earned: ${w.points}`);
  lines.push(`Run with me: ${link}`);
  return lines.join('\n');
}

/** Share text for one run. */
export function runShareText(w: Workout, link: string): string {
  const km = (w.distanceM ?? 0) / 1000;
  const verb = w.type === 'walk' ? 'Walked' : w.type === 'cycling' ? 'Rode' : 'Ran';
  const emoji = w.type === 'walk' ? '🚶' : w.type === 'cycling' ? '🚴' : '🏃';
  const pace = km >= 0.2 ? (w.type === 'cycling' ? ` (${((km / w.activeSec) * 3600).toFixed(1)} km/h)` : ` (${mmss(w.activeSec / km)} /km)`) : '';
  const lines = [`${verb} ${km.toFixed(2)} km in ${hoursMinutesSeconds(w.activeSec)}${pace} on Streakr ${emoji}`];
  if (w.splits?.length) lines.push(`Splits: ${w.splits.map(mmss).join(' · ')}`);
  lines.push(`Run with me: ${link}`);
  return lines.join('\n');
}

function hoursMinutesSeconds(sec: number): string {
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  return h ? `${h}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : mmss(s);
}
