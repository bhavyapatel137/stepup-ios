import type { DaySteps } from '../rules.ts';
import type { Vitals } from '../vitals.ts';

export type Availability =
  | { ok: true }
  | { ok: false; reason: string; canFix?: 'install' | 'update' | 'settings' };

export interface StepProvider {
  /** Shown in the app, e.g. "Apple Health" or "Health Connect". */
  name: string;
  availability(): Promise<Availability>;
  /** Ask the OS for read access to steps. Returns true if granted. */
  requestAccess(): Promise<boolean>;
  /** Steps for one local calendar day, with manual and suspicious steps split out. */
  getDay(date: Date): Promise<DaySteps>;
  /** Steps between two moments (used for workouts). null if this source can't tell. */
  getRange(start: Date, end: Date): Promise<number | null>;
  /** How often the Today screen should re-read data while open (ms). */
  refreshMs: number;
  /** Heart rate, resting HR, SpO₂ and sleep. null when this platform can't read them (web). */
  getVitals(): Promise<Vitals | null>;
  /** Open the OS screen where the user can fix access or install the health app. */
  openSettings(): void;
}

export function dayBounds(date: Date): { start: Date; end: Date } {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  const now = new Date();
  return { start, end: end > now ? now : end };
}
