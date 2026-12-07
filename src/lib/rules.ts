// Business rules for Streakr. Pure TypeScript, no React Native imports,
// so it can be unit-tested with `npm test` (Node's built-in test runner).
//
// Guardrails carried over from the Project Run planning chat (to be confirmed
// by a lawyer before real money goes live):
//  - Points are fixed in advance and never depend on stake amount or forfeits.
//  - Free (no-stake) users earn exactly the same points as staked users.
//  - Forfeited stakes are kept by the company and never reach other users.
//  - Points are earned only by walking; never bought, cashed out or transferred.

export const POINTS_PER_DAY_MET = 10;
export const WEEK_BONUS = 20;
export const SICK_DAYS_PER_MONTH = 2;
/** Sustained step rate above this (steps per minute) is treated as suspicious. */
export const MAX_PLAUSIBLE_CADENCE = 250;
/** Ignore cadence checks on tiny samples, which are noisy. */
export const MIN_STEPS_FOR_CADENCE_CHECK = 100;

export const GOAL_OPTIONS = [6000, 8000, 10000] as const;
export const DAY_OPTIONS = [5, 7] as const;
export const STAKE_OPTIONS = [0, 50, 100, 200, 500, 1000] as const;

// ---------- Steps ----------

export type StepSample = {
  start: string; // ISO
  end: string; // ISO
  count: number;
  /** True when the user typed the steps in by hand (Health app / Health Connect). */
  manual: boolean;
};

export type DaySteps = {
  date: string; // YYYY-MM-DD (local)
  /** De-duplicated total from the OS health store (phone + watch merged). */
  total: number;
  /** Steps entered by hand. Never counted towards challenges. */
  manual: number;
  /** Steps in samples with an impossible cadence. Never counted. */
  suspicious: number;
  source: string;
  /** Active calories burned from the health store (kcal). null = not available. */
  activeKcal?: number | null;
  /** Raw samples, kept so the GPS movement check can look at when steps happened. Not stored. */
  samples?: StepSample[];
  /** Steps removed by the GPS movement check (vehicle rides, phone shaking, fake GPS). */
  gpsExcluded?: number;
  gps?: import('./gps.ts').GpsDayCheck;
};

export function cadencePerMinute(s: StepSample): number {
  const minutes = (Date.parse(s.end) - Date.parse(s.start)) / 60000;
  if (minutes <= 0) return s.count >= MIN_STEPS_FOR_CADENCE_CHECK ? Infinity : 0;
  return s.count / minutes;
}

export function classifySamples(samples: StepSample[]): { manual: number; suspicious: number } {
  let manual = 0;
  let suspicious = 0;
  for (const s of samples) {
    if (s.manual) {
      manual += s.count;
    } else if (s.count >= MIN_STEPS_FOR_CADENCE_CHECK && cadencePerMinute(s) > MAX_PLAUSIBLE_CADENCE) {
      suspicious += s.count;
    }
  }
  return { manual, suspicious };
}

export function verifiedSteps(d: DaySteps): number {
  return Math.max(0, Math.round(d.total - d.manual - d.suspicious - (d.gpsExcluded ?? 0)));
}

// ---------- Estimates (display only, never used to decide a challenge) ----------

export type Profile = {
  heightCm: number;
  weightKg: number;
  stepGoal: number;
  kcalGoal: number;
  /** Hour of the daily walk reminder (0–23), or null when off. */
  reminderHour: number | null;
  /** Run room reminders: the evening before and 30 minutes before each run. */
  runReminders: boolean;
  /** A notification with the split at every km of a GPS walk or run (phone app). */
  kmAlerts: boolean;
};
export const DEFAULT_PROFILE: Profile = { heightCm: 170, weightKg: 70, stepGoal: 8000, kcalGoal: 400, reminderHour: null, runReminders: true, kmAlerts: true };

export function estimateDistanceKm(steps: number, p: Profile): number {
  const strideM = (p.heightCm * 0.415) / 100;
  return (steps * strideM) / 1000;
}

/** Rough walking estimate: ~0.5 kcal per kg per km. */
export function estimateCalories(steps: number, p: Profile): number {
  return Math.round(0.5 * p.weightKg * estimateDistanceKm(steps, p));
}

/** Calories for the day: the health store's active energy when it has any, else our estimate. */
export function dayCalories(d: DaySteps | null | undefined, p: Profile): { kcal: number; measured: boolean } {
  if (!d) return { kcal: 0, measured: false };
  if (typeof d.activeKcal === 'number' && d.activeKcal > 0) return { kcal: Math.round(d.activeKcal), measured: true };
  return { kcal: estimateCalories(verifiedSteps(d), p), measured: false };
}

// ---------- Workouts (gym, treadmill, etc.) ----------

export type WorkoutType = 'gym' | 'treadmill' | 'walk' | 'run' | 'cycling' | 'hiit' | 'yoga' | 'other';

/** Typical MET values (Compendium of Physical Activities, rounded). Estimates only. */
export const WORKOUT_TYPES: { id: WorkoutType; label: string; emoji: string; met: number }[] = [
  { id: 'gym', label: 'Gym / weights', emoji: '🏋️', met: 5 },
  { id: 'treadmill', label: 'Treadmill', emoji: '🏃', met: 7 },
  { id: 'walk', label: 'Walk', emoji: '🚶', met: 3.5 },
  { id: 'run', label: 'Run', emoji: '🏃‍♂️', met: 9 },
  { id: 'cycling', label: 'Cycling', emoji: '🚴', met: 7 },
  { id: 'hiit', label: 'HIIT', emoji: '🔥', met: 8 },
  { id: 'yoga', label: 'Yoga', emoji: '🧘', met: 2.5 },
  { id: 'other', label: 'Other', emoji: '💪', met: 4 },
];

export type Workout = {
  id: string;
  type: WorkoutType;
  start: string; // ISO
  end: string; // ISO
  /** Seconds actually exercised (pauses excluded). */
  activeSec: number;
  steps: number;
  kcal: number;
  /** GPS-tracked workouts (walk, run, cycling) only. */
  distanceM?: number;
  avgKmh?: number;
  maxKmh?: number;
  /** Simplified route as [lat, lon] pairs. */
  route?: [number, number][];
  /** Seconds for each full km (walks and runs). */
  splits?: number[];
  verdict?: import('./gps.ts').WorkoutVerdict;
};

/** Workouts that record a GPS route. */
export const GPS_WORKOUTS: WorkoutType[] = ['walk', 'run', 'cycling'];
/** Workouts where the phone can stay in one place while steps are counted. */
export const STATIONARY_WORKOUTS: WorkoutType[] = ['treadmill', 'gym', 'hiit', 'yoga', 'other'];

export function metFor(type: WorkoutType): number {
  return WORKOUT_TYPES.find((w) => w.id === type)?.met ?? 4;
}

/** kcal = MET × body weight (kg) × hours. */
export function workoutKcal(type: WorkoutType, activeSec: number, weightKg: number): number {
  return Math.max(0, Math.round(metFor(type) * weightKg * (activeSec / 3600)));
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(r).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// ---------- Stats ----------

/**
 * Days in a row the goal was hit, counting back from today. Today counts if
 * already hit; if not hit yet, the streak from yesterday is kept (not broken).
 * `days` must be consecutive and end with today.
 */
export function goalStreak(days: DaySteps[], goal: number): number {
  let i = days.length - 1;
  if (i >= 0 && verifiedSteps(days[i]) < goal) i--; // today still in progress
  let n = 0;
  for (; i >= 0 && verifiedSteps(days[i]) >= goal; i--) n++;
  return n;
}

export function bestDay(days: DaySteps[]): DaySteps | undefined {
  return days.reduce<DaySteps | undefined>((b, d) => (!b || verifiedSteps(d) > verifiedSteps(b) ? d : b), undefined);
}

// ---------- Dates ----------

export function dateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function parseKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(key: string, n: number): string {
  const d = parseKey(key);
  d.setDate(d.getDate() + n);
  return dateKey(d);
}

// ---------- Challenges ----------

export type DayStatus = 'pending' | 'met' | 'missed' | 'sick';

export type Challenge = {
  id: string;
  goalSteps: number;
  startDate: string; // YYYY-MM-DD
  days: number;
  /** Stake per day in rupees. 0 = free. TEST MODE ONLY until legal sign-off. */
  stakePerDay: number;
  days_status: Record<string, DayStatus>;
  bonusAwarded: boolean;
};

export function challengeDates(c: Pick<Challenge, 'startDate' | 'days'>): string[] {
  return Array.from({ length: c.days }, (_, i) => addDays(c.startDate, i));
}

export function newChallenge(id: string, goalSteps: number, days: number, stakePerDay: number, startDate: string): Challenge {
  const days_status: Record<string, DayStatus> = {};
  for (const d of challengeDates({ startDate, days })) days_status[d] = 'pending';
  return { id, goalSteps, startDate, days, stakePerDay, days_status, bonusAwarded: false };
}

export function isFinished(c: Challenge): boolean {
  return Object.values(c.days_status).every((s) => s !== 'pending');
}

/** Week bonus: every non-sick day was met, and at least one day was met. */
export function earnsWeekBonus(c: Challenge): boolean {
  const statuses = Object.values(c.days_status);
  return isFinished(c) && statuses.includes('met') && statuses.every((s) => s === 'met' || s === 'sick');
}

export type Settlement = {
  date: string;
  status: Exclude<DayStatus, 'pending'>;
  pointsAwarded: number;
  stakeReturned: number;
  stakeForfeited: number;
};

/** Decide one finished day. Points never depend on the stake. */
export function settleDay(c: Challenge, date: string, verified: number): Settlement {
  const met = verified >= c.goalSteps;
  return {
    date,
    status: met ? 'met' : 'missed',
    pointsAwarded: met ? POINTS_PER_DAY_MET : 0,
    stakeReturned: met ? c.stakePerDay : 0,
    stakeForfeited: met ? 0 : c.stakePerDay,
  };
}

/** Days that have fully ended (before today) and still need a result. */
export function daysToSettle(c: Challenge, todayKey: string): string[] {
  return challengeDates(c).filter((d) => d < todayKey && c.days_status[d] === 'pending');
}

export function sickDaysUsedInMonth(challenges: Challenge[], monthKey: string): number {
  let n = 0;
  for (const c of challenges) {
    for (const [d, s] of Object.entries(c.days_status)) if (s === 'sick' && d.startsWith(monthKey)) n++;
  }
  return n;
}

export function canUseSickDay(challenges: Challenge[], c: Challenge, date: string, todayKey: string): boolean {
  if (c.days_status[date] !== 'pending') return false;
  if (date !== todayKey) return false; // only for today, before the day ends
  return sickDaysUsedInMonth(challenges, date.slice(0, 7)) < SICK_DAYS_PER_MONTH;
}

// ---------- Points and rewards ----------

export type LedgerEntry = { id: string; at: string; delta: number; reason: string };

export function balance(ledger: LedgerEntry[]): number {
  return ledger.reduce((sum, e) => sum + e.delta, 0);
}

export type Reward = { id: string; title: string; brand: string; points: number };

export const REWARDS: Reward[] = [
  { id: 'amz10', title: '₹10 Amazon Pay gift card', brand: 'Amazon Pay', points: 50 },
  { id: 'gp10', title: '₹10 Google Play code', brand: 'Google Play', points: 50 },
  { id: 'amz25', title: '₹25 Amazon Pay gift card', brand: 'Amazon Pay', points: 100 },
  { id: 'swg50', title: '₹50 Swiggy voucher', brand: 'Swiggy', points: 200 },
  { id: 'zom100', title: '₹100 Zomato gift card', brand: 'Zomato', points: 400 },
];

export function nextReward(points: number): Reward | undefined {
  return [...REWARDS].sort((a, b) => a.points - b.points).find((r) => r.points > points);
}

export type RedeemCheck = { ok: true } | { ok: false; reason: string };

export function canRedeem(points: number, reward: Reward, stockLeft: number): RedeemCheck {
  if (stockLeft <= 0) return { ok: false, reason: 'Out of stock right now' };
  if (points < reward.points) return { ok: false, reason: `Need ${reward.points - points} more points` };
  return { ok: true };
}
