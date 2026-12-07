// Health vitals (heart rate, resting heart rate, blood oxygen, sleep).
// Pure helpers, no React Native imports, so they can be unit-tested.
// These come from a smartwatch/ring via Health Connect or Apple Health; phones alone don't measure them.
// Streakr is not a medical device: figures are for general wellness only.

export type Reading = { value: number; time: string }; // ISO time

export type Vitals = {
  /** Today's heart rate (bpm). */
  heartRate: { latest: Reading; min: number; avg: number; max: number; count: number } | null;
  /** Most recent resting heart rate in the last 7 days. */
  restingHr: Reading | null;
  /** Blood oxygen (SpO₂ %) in the last 24 hours. */
  spo2: { latest: Reading; min: number; avg: number; count: number } | null;
  /** Last night's sleep (window: yesterday 6 PM → today 2 PM). */
  sleep: { minutes: number; start: string; end: string } | null;
  source: string;
};

export const EMPTY_VITALS = (source: string): Vitals => ({ heartRate: null, restingHr: null, spo2: null, sleep: null, source });

const byTime = (a: Reading, b: Reading) => Date.parse(a.time) - Date.parse(b.time);

/** Summarise heart-rate readings; ignores impossible values. */
export function summarizeHeartRate(readings: Reading[]): Vitals['heartRate'] {
  const ok = readings.filter((r) => r.value >= 25 && r.value <= 250).sort(byTime);
  if (!ok.length) return null;
  const values = ok.map((r) => r.value);
  return {
    latest: ok[ok.length - 1],
    min: Math.round(Math.min(...values)),
    max: Math.round(Math.max(...values)),
    avg: Math.round(values.reduce((s, v) => s + v, 0) / values.length),
    count: ok.length,
  };
}

/** SpO₂ may arrive as a fraction (0.97) or a percentage (97). Returns a percentage. */
export function toPercent(v: number): number {
  return v <= 1.0001 ? v * 100 : v;
}

export function summarizeSpo2(readings: Reading[]): Vitals['spo2'] {
  const ok = readings
    .map((r) => ({ ...r, value: toPercent(r.value) }))
    .filter((r) => r.value >= 50 && r.value <= 100)
    .sort(byTime);
  if (!ok.length) return null;
  const values = ok.map((r) => r.value);
  return {
    latest: { ...ok[ok.length - 1], value: Math.round(ok[ok.length - 1].value) },
    min: Math.round(Math.min(...values)),
    avg: Math.round(values.reduce((s, v) => s + v, 0) / values.length),
    count: ok.length,
  };
}

export function latestReading(readings: Reading[]): Reading | null {
  return readings.length ? [...readings].sort(byTime)[readings.length - 1] : null;
}

/** Total minutes covered by possibly overlapping intervals (phone + watch can both record sleep). */
export function mergedMinutes(intervals: { start: string; end: string }[]): { minutes: number; start: string; end: string } | null {
  const spans = intervals
    .map((i) => [Date.parse(i.start), Date.parse(i.end)] as [number, number])
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .sort((a, b) => a[0] - b[0]);
  if (!spans.length) return null;
  let total = 0;
  let [cs, ce] = spans[0];
  for (const [s, e] of spans.slice(1)) {
    if (s <= ce) ce = Math.max(ce, e);
    else {
      total += ce - cs;
      [cs, ce] = [s, e];
    }
  }
  total += ce - cs;
  return {
    minutes: Math.round(total / 60000),
    start: new Date(spans[0][0]).toISOString(),
    end: new Date(Math.max(...spans.map((x) => x[1]))).toISOString(),
  };
}

/** Last night's window: yesterday 18:00 → today 14:00 (local time). */
export function sleepWindow(now = new Date()): { start: Date; end: Date } {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14);
  const start = new Date(end);
  start.setHours(start.getHours() - 20);
  return { start, end: end > now ? now : end };
}

export type Level = { label: string; tone: 'good' | 'ok' | 'warn' };

/** General wellness guidance only, not a diagnosis. */
export function spo2Level(pct: number): Level {
  if (pct >= 95) return { label: 'Normal range', tone: 'good' };
  if (pct >= 90) return { label: 'A bit low', tone: 'ok' };
  return { label: 'Low: check again, and see a doctor if it stays low', tone: 'warn' };
}

export function restingHrLevel(bpm: number): Level {
  if (bpm < 40) return { label: 'Very low: see a doctor if you feel unwell', tone: 'warn' };
  if (bpm <= 60) return { label: 'Athletic / low', tone: 'good' };
  if (bpm <= 100) return { label: 'Typical adult range', tone: 'good' };
  return { label: 'High at rest: see a doctor if it stays high', tone: 'warn' };
}

export function sleepLevel(minutes: number): Level {
  if (minutes >= 420) return { label: '7h+ recommended range', tone: 'good' };
  if (minutes >= 360) return { label: 'A little short', tone: 'ok' };
  return { label: 'Short night', tone: 'warn' };
}

export function formatSleep(minutes: number): string {
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}
