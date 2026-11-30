// Fallback for web / unsupported platforms. Metro picks provider.ios.ts or
// provider.android.ts on phones; this file only keeps TypeScript and web happy.
import { dateKey } from '../rules.ts';
import type { StepProvider } from './types.ts';

export const provider: StepProvider = {
  name: 'Not supported',
  refreshMs: 60_000,
  async getVitals() {
    return null; // health vitals need the phone app
  },

  async getRange() {
    return null;
  },
  async availability() {
    return { ok: false, reason: 'Step counting works only in the Android or iPhone app.' };
  },
  async requestAccess() {
    return false;
  },
  async getDay(date) {
    return { date: dateKey(date), total: 0, manual: 0, suspicious: 0, source: 'none' };
  },
  openSettings() {},
};
