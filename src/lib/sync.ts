// Phone app → server: upload verified daily steps so they show on group leaderboards.
// (Web users' steps already reach the server through the Apple Shortcut.)
import { Platform } from 'react-native';
import { api } from './account.ts';
import { verifiedSteps, type DaySteps } from './rules.ts';

const lastSent = new Map<string, { steps: number; at: number }>();
const MIN_GAP_MS = 60_000;

/** Upload the most recent days (today and yesterday). Never throws; offline is fine. */
export async function uploadDays(days: DaySteps[]): Promise<void> {
  if (Platform.OS === 'web') return;
  for (const d of days.slice(-2)) {
    const steps = verifiedSteps(d);
    const prev = lastSent.get(d.date);
    if (prev && prev.steps === steps && Date.now() - prev.at < 10 * MIN_GAP_MS) continue;
    if (prev && Date.now() - prev.at < MIN_GAP_MS) continue;
    try {
      await api('/api/steps', {
        method: 'POST',
        body: {
          date: d.date,
          steps,
          calories: typeof d.activeKcal === 'number' ? Math.round(d.activeKcal) : undefined,
        },
      });
      lastSent.set(d.date, { steps, at: Date.now() });
    } catch {
      // Try again on the next refresh.
    }
  }
}
