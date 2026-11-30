// Web (iPhone Safari / Home Screen app) step source.
// An Apple Shortcut on the iPhone reads Apple Health and posts daily steps to
// our server; this provider reads them back using the account code.
import { router } from 'expo-router';
import { api, getAccountCode } from '../account.ts';
import { dateKey } from '../rules.ts';
import { dayBounds, type StepProvider } from './types.ts';

export const provider: StepProvider = {
  name: 'Apple Health (via Shortcut)',
  // Steps only change when the Shortcut runs, so a 30-second check is plenty.
  refreshMs: 30_000,

  async getVitals() {
    return null; // health vitals need the phone app
  },

  async getRange() {
    return null; // The Shortcut sends daily totals only.
  },

  async availability() {
    return { ok: true };
  },

  async requestAccess() {
    await getAccountCode();
    router.push('/setup');
    return true;
  },

  async getDay(date) {
    const key = dateKey(dayBounds(date).start);
    const d = await api<{
      total: number;
      manual: number;
      suspicious: number;
      source: string;
      activeKcal: number | null;
    }>(`/api/steps?date=${key}`);
    return { date: key, total: d.total, manual: d.manual, suspicious: d.suspicious, source: d.source, activeKcal: d.activeKcal };
  },

  openSettings() {
    router.push('/setup');
  },
};
