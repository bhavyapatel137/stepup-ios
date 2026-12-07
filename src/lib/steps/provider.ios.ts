// iPhone: Apple Health (HealthKit).
// HealthKit's statistics query merges iPhone + Apple Watch steps without double
// counting, which is the most accurate total available on iOS.
import { Linking } from 'react-native';
import {
  isHealthDataAvailable,
  queryCategorySamples,
  queryQuantitySamples,
  queryStatisticsForQuantity,
  requestAuthorization,
} from '@kingstinct/react-native-healthkit';
import { classifySamples, dateKey, type StepSample } from '../rules.ts';
import { latestReading, mergedMinutes, sleepWindow, summarizeHeartRate, summarizeSpo2, type Reading } from '../vitals.ts';
import { dayBounds, type StepProvider } from './types.ts';

const STEPS = 'HKQuantityTypeIdentifierStepCount' as const;
const ENERGY = 'HKQuantityTypeIdentifierActiveEnergyBurned' as const;
const HEART = 'HKQuantityTypeIdentifierHeartRate' as const;
const RESTING = 'HKQuantityTypeIdentifierRestingHeartRate' as const;
const OXYGEN = 'HKQuantityTypeIdentifierOxygenSaturation' as const;
const SLEEP = 'HKCategoryTypeIdentifierSleepAnalysis' as const;
// HealthKit sleep values: 0 in bed, 2 awake; 1, 3, 4, 5 are asleep (unspecified, core, deep, REM).
const ASLEEP_VALUES = new Set([1, 3, 4, 5]);

async function safe<T>(fn: () => Promise<T[]>): Promise<T[]> {
  try {
    return await fn();
  } catch {
    return [];
  }
}

const toReading = (s: { quantity: number; startDate: Date | string }): Reading => ({
  value: s.quantity,
  time: new Date(s.startDate).toISOString(),
});

export const provider: StepProvider = {
  name: 'Apple Health',
  refreshMs: 15_000,

  async getVitals() {
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekAgo = new Date(now.getTime() - 7 * 86400000);
    const dayAgo = new Date(now.getTime() - 86400000);
    const sw = sleepWindow(now);
    const between = (startDate: Date, endDate: Date) => ({ filter: { date: { startDate, endDate } }, limit: 0 });

    const [hr, resting, spo2, sleep] = await Promise.all([
      safe(async () => (await queryQuantitySamples(HEART, { ...between(dayStart, now), unit: 'count/min' })).map(toReading)),
      safe(async () => (await queryQuantitySamples(RESTING, { ...between(weekAgo, now), unit: 'count/min' })).map(toReading)),
      safe(async () => (await queryQuantitySamples(OXYGEN, { ...between(dayAgo, now), unit: '%' })).map(toReading)),
      safe(async () =>
        (await queryCategorySamples(SLEEP, between(sw.start, sw.end)))
          .filter((s) => ASLEEP_VALUES.has(Number(s.value)))
          .map((s) => ({ start: new Date(s.startDate).toISOString(), end: new Date(s.endDate).toISOString() })),
      ),
    ]);

    return {
      heartRate: summarizeHeartRate(hr),
      restingHr: latestReading(resting),
      spo2: summarizeSpo2(spo2),
      sleep: mergedMinutes(sleep),
      source: 'Apple Health',
    };
  },

  async getRange(start, end) {
    const stats = await queryStatisticsForQuantity(STEPS, ['cumulativeSum'], {
      filter: { date: { startDate: start, endDate: end } },
      unit: 'count',
    });
    return Math.round(stats.sumQuantity?.quantity ?? 0);
  },

  async availability() {
    return isHealthDataAvailable()
      ? { ok: true }
      : { ok: false, reason: 'Apple Health is not available on this device.' };
  },

  async requestAccess() {
    // iOS never tells apps whether read access was denied; it just returns no data.
    return requestAuthorization({ toRead: [STEPS, ENERGY, HEART, RESTING, OXYGEN, SLEEP] });
  },

  async getDay(date) {
    const { start, end } = dayBounds(date);
    const filter = { date: { startDate: start, endDate: end } };

    const stats = await queryStatisticsForQuantity(STEPS, ['cumulativeSum'], { filter, unit: 'count' });
    const total = stats.sumQuantity?.quantity ?? 0;

    const raw = await queryQuantitySamples(STEPS, { filter, limit: 0, unit: 'count' });
    const samples: StepSample[] = raw.map((s) => ({
      start: new Date(s.startDate).toISOString(),
      end: new Date(s.endDate).toISOString(),
      count: s.quantity,
      manual: (s.metadata as { HKWasUserEntered?: boolean } | undefined)?.HKWasUserEntered === true,
    }));
    const { manual, suspicious } = classifySamples(samples);

    let activeKcal: number | null = null;
    try {
      const e = await queryStatisticsForQuantity(ENERGY, ['cumulativeSum'], { filter, unit: 'kcal' });
      activeKcal = e.sumQuantity?.quantity ?? 0;
    } catch {
      // No calorie access: the app falls back to its own estimate.
    }

    return { date: dateKey(start), total, manual, suspicious, source: 'Apple Health', activeKcal, samples };
  },

  openSettings() {
    // Health permissions live in Settings > Health > Data Access & Devices.
    Linking.openSettings();
  },
};
