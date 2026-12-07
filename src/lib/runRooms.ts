// Run rooms: a group run at a set time and distance, joined with a 6-letter code.
// Pure TypeScript (no React Native imports) so it can be tested with `npm test`.
//
// Guardrails (same as rules.ts): each member's deposit is their own and test-mode only.
// Finish the run: deposit back + points. Miss it: the company keeps that run's deposit.
// Deposits never go to other members, and points are the same with or without a deposit.
import type { BoardState, ResultStatus } from './rooms.ts';
import { POINTS_PER_DAY_MET, WEEK_BONUS } from './rules.ts';

export const RUN_DISTANCES_KM = [2, 3, 4, 5, 10] as const;
export const RUN_DEPOSITS = [0, 50, 100, 200, 500, 1000] as const;
export const RUN_WEEKS = [1, 2, 4] as const;
export type RunSchedule = 'weekdays' | 'daily' | 'weekends';
export const RUN_SCHEDULES: { id: RunSchedule; label: string }[] = [
  { id: 'weekdays', label: 'Mon–Fri' },
  { id: 'daily', label: 'Every day' },
  { id: 'weekends', label: 'Sat–Sun' },
];
/** You can start your run any time in this window after the room's start time. */
export const START_WINDOW_MIN = 60;
export const EARLIEST_START_MIN = 4 * 60;
export const LATEST_START_MIN = 21 * 60;
export const START_STEP_MIN = 15;
export const DEFAULT_START_MIN = 5 * 60;
export const QUICK_TIMES = [5 * 60, 5 * 60 + 30, 6 * 60, 6 * 60 + 30, 7 * 60, 18 * 60, 19 * 60];

/** 300 → "5:00 AM", 1110 → "6:30 PM". */
export function formatTime(min: number): string {
  const h24 = Math.floor(min / 60) % 24;
  const m = min % 60;
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${h24 < 12 ? 'AM' : 'PM'}`;
}

export function stepTime(min: number, delta: number): number {
  return Math.min(LATEST_START_MIN, Math.max(EARLIEST_START_MIN, min + delta));
}

const parseDay = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** Local Date when a run on `day` starts. */
export function runStart(day: string, startMin: number): Date {
  const d = parseDay(day);
  d.setMinutes(startMin);
  return d;
}

export type NextRun = { day: string; start: Date; end: Date; open: boolean };

/** The next run that hasn't closed yet (open = its start window is running now). */
export function nextRun(runDates: string[], startMin: number, now: Date): NextRun | null {
  for (const day of runDates) {
    const start = runStart(day, startMin);
    const end = new Date(start.getTime() + START_WINDOW_MIN * 60000);
    if (end > now) return { day, start, end, open: start <= now };
  }
  return null;
}

/** "in 2 h 05 min", "in 3 days", "now". */
export function countdown(to: Date, now: Date): string {
  const min = Math.ceil((to.getTime() - now.getTime()) / 60000);
  if (min <= 0) return 'now';
  if (min < 60) return `in ${min} min`;
  if (min < 24 * 60) return `in ${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
  const days = Math.round(min / (24 * 60));
  return `in ${days} ${days === 1 ? 'day' : 'days'}`;
}

export function scheduleLabel(s: RunSchedule): string {
  return RUN_SCHEDULES.find((x) => x.id === s)?.label ?? s;
}

/** Points for finishing every run: 10 a run + 20 bonus per completed week. Same for free and deposit runners. */
export function maxPoints(runs: number, weeks: number): number {
  return runs * POINTS_PER_DAY_MET + weeks * WEEK_BONUS;
}

export function depositLabel(v: number): string {
  return v === 0 ? 'Free' : `₹${v.toLocaleString('en-IN')}`;
}

/** Number of runs a schedule gives, for the create form's summary (before the server has the dates). */
export function runCount(schedule: RunSchedule, weeks: number, startDay: string): number {
  let n = 0;
  const d = parseDay(startDay);
  for (let i = 0; i < weeks * 7; i++) {
    const wd = d.getDay();
    if (schedule === 'daily' || (schedule === 'weekends' ? wd === 0 || wd === 6 : wd >= 1 && wd <= 5)) n++;
    d.setDate(d.getDate() + 1);
  }
  return n;
}

// ---------- Room runs (Start, upload, results) ----------

export const BOARD_TEXT: Record<BoardState, { icon: string; label: string }> = {
  done: { icon: '✅', label: 'Done' },
  running: { icon: '🏃', label: 'Running now' },
  retry: { icon: '↻', label: 'Not verified, can retry' },
  'not-started': { icon: '○', label: 'Not started' },
  sick: { icon: '🤒', label: 'Sick day' },
};

export const RESULT_TEXT: Record<ResultStatus, { icon: string; label: string }> = {
  done: { icon: '✅', label: 'Done' },
  missed: { icon: '✗', label: 'Missed' },
  sick: { icon: '🤒', label: 'Sick day' },
};

/** Most GPS points sent for one run (2-second fixes cover 4 hours). */
export const MAX_UPLOAD_POINTS = 7000;

type Packed = [number, number, number, number, 0 | 1];
/** Pack a route for upload, evenly thinned if it is very long (always keeps first and last). */
export function packRoute(points: { t: number; lat: number; lon: number; acc: number | null; mocked?: boolean }[]): Packed[] {
  let pts = points;
  if (pts.length > MAX_UPLOAD_POINTS) {
    const step = (pts.length - 1) / (MAX_UPLOAD_POINTS - 1);
    pts = Array.from({ length: MAX_UPLOAD_POINTS }, (_, i) => points[Math.round(i * step)]);
  }
  return pts.map((p) => [p.t, +p.lat.toFixed(6), +p.lon.toFixed(6), Math.round(p.acc ?? 0), p.mocked ? 1 : 0]);
}

/** 0 to 1 progress towards the room's distance. */
export function targetProgress(distanceM: number, km: number): number {
  return Math.max(0, Math.min(1, distanceM / (km * 1000)));
}

// ---------- Run reminders (local notifications, no server push needed) ----------

export const EVENING_REMINDER_HOUR = 20;
export const BEFORE_RUN_MIN = 30;
/** Android keeps a limited number of alarms per app; a week ahead is plenty (the plan is redone on every app open). */
export const MAX_REMINDERS = 40;

export type ReminderItem = { id: string; at: number; title: string; body: string };

type ReminderRoom = {
  id: string;
  name: string;
  startMin: number;
  distanceKm: number;
  runDates: string[];
  mySickDays: string[];
  myToday: { day: string; state: BoardState } | null;
};

/** Reminders for upcoming room runs: 8 PM the evening before, and 30 minutes before the window opens. */
export function reminderPlan(rooms: ReminderRoom[], now: Date, days = 7): ReminderItem[] {
  const out: ReminderItem[] = [];
  const until = now.getTime() + days * 86400000;
  for (const r of rooms) {
    for (const day of r.runDates) {
      const start = runStart(day, r.startMin);
      if (start.getTime() <= now.getTime() || start.getTime() > until) continue;
      if (r.mySickDays.includes(day)) continue;
      if (r.myToday?.day === day && (r.myToday.state === 'done' || r.myToday.state === 'sick')) continue;
      const time = formatTime(r.startMin);
      const eve = parseDay(day);
      eve.setDate(eve.getDate() - 1);
      eve.setHours(EVENING_REMINDER_HOUR, 0, 0, 0);
      if (eve.getTime() > now.getTime() && eve.getTime() < start.getTime()) {
        out.push({
          id: `room:${r.id}:${day}:eve`,
          at: eve.getTime(),
          title: `Tomorrow ${time}: ${r.distanceKm} km 🏃`,
          body: `${r.name}. Lay out your shoes tonight. Start opens at ${time} for ${START_WINDOW_MIN} minutes.`,
        });
      }
      const pre = start.getTime() - BEFORE_RUN_MIN * 60000;
      if (pre > now.getTime()) {
        out.push({
          id: `room:${r.id}:${day}:pre`,
          at: pre,
          title: `${r.name} starts in ${BEFORE_RUN_MIN} min`,
          body: `${r.distanceKm} km. Start opens at ${time} and closes at ${formatTime(r.startMin + START_WINDOW_MIN)}.`,
        });
      }
    }
  }
  return out.sort((a, b) => a.at - b.at).slice(0, MAX_REMINDERS);
}
