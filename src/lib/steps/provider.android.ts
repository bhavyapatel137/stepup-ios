// Android: Health Connect.
// Health Connect's aggregate query de-duplicates steps written by several apps
// (phone, Samsung Health, Fitbit, smartwatch), so it is the most accurate total.
// On Android 14+ Health Connect is built in; on Android 9–13 it is a Play Store app.
import { Linking } from 'react-native';
import {
  aggregateRecord,
  getSdkStatus,
  initialize,
  openHealthConnectSettings,
  readRecords,
  requestPermission,
  getGrantedPermissions,
  RecordingMethod,
  SdkAvailabilityStatus,
  SleepStageType,
} from 'react-native-health-connect';
import { classifySamples, dateKey, type StepSample } from '../rules.ts';
import { latestReading, mergedMinutes, sleepWindow, summarizeHeartRate, summarizeSpo2 } from '../vitals.ts';
import { dayBounds, type StepProvider } from './types.ts';

let ready = false;
async function ensureInit() {
  if (!ready) ready = await initialize();
  return ready;
}

const range = (start: Date, end: Date) => ({
  operator: 'between' as const,
  startTime: start.toISOString(),
  endTime: end.toISOString(),
});

/** Runs a read; returns [] when that data type isn't allowed or available. */
async function safe<T>(fn: () => Promise<T[]>): Promise<T[]> {
  try {
    return await fn();
  } catch {
    return [];
  }
}

export const provider: StepProvider = {
  name: 'Health Connect',
  refreshMs: 15_000,

  async getVitals() {
    await ensureInit();
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const weekAgo = new Date(now.getTime() - 7 * 86400000);
    const dayAgo = new Date(now.getTime() - 86400000);
    const sw = sleepWindow(now);

    const [hr, resting, spo2, sleep] = await Promise.all([
      safe(async () =>
        (await readRecords('HeartRate', { timeRangeFilter: range(dayStart, now), pageSize: 500 })).records.flatMap((r) =>
          r.samples.map((x) => ({ value: x.beatsPerMinute, time: x.time })),
        ),
      ),
      safe(async () =>
        (await readRecords('RestingHeartRate', { timeRangeFilter: range(weekAgo, now), pageSize: 100 })).records.map((r) => ({
          value: r.beatsPerMinute,
          time: r.time,
        })),
      ),
      safe(async () =>
        (await readRecords('OxygenSaturation', { timeRangeFilter: range(dayAgo, now), pageSize: 500 })).records.map((r) => ({
          value: r.percentage,
          time: r.time,
        })),
      ),
      safe(async () =>
        (await readRecords('SleepSession', { timeRangeFilter: range(sw.start, sw.end), pageSize: 50 })).records.flatMap((r) => {
          // Count only asleep stages when the device records stages; otherwise the whole session.
          const asleep = (r.stages ?? []).filter(
            (st) => st.stage !== SleepStageType.AWAKE && st.stage !== SleepStageType.OUT_OF_BED,
          );
          return asleep.length
            ? asleep.map((st) => ({ start: st.startTime, end: st.endTime }))
            : [{ start: r.startTime, end: r.endTime }];
        }),
      ),
    ]);

    return {
      heartRate: summarizeHeartRate(hr),
      restingHr: latestReading(resting),
      spo2: summarizeSpo2(spo2),
      sleep: mergedMinutes(sleep),
      source: 'Health Connect',
    };
  },

  async getRange(start, end) {
    await ensureInit();
    const agg = await aggregateRecord({
      recordType: 'Steps',
      timeRangeFilter: { operator: 'between', startTime: start.toISOString(), endTime: end.toISOString() },
    });
    return Math.round(agg.COUNT_TOTAL ?? 0);
  },

  async availability() {
    const status = await getSdkStatus();
    if (status === SdkAvailabilityStatus.SDK_AVAILABLE) return { ok: true };
    if (status === SdkAvailabilityStatus.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
      return { ok: false, reason: 'Health Connect needs an update from the Play Store.', canFix: 'update' };
    }
    return { ok: false, reason: 'Health Connect is not installed on this phone.', canFix: 'install' };
  },

  async requestAccess() {
    if (!(await ensureInit())) return false;
    await requestPermission([
      { accessType: 'read', recordType: 'Steps' },
      { accessType: 'read', recordType: 'ActiveCaloriesBurned' },
      { accessType: 'read', recordType: 'HeartRate' },
      { accessType: 'read', recordType: 'RestingHeartRate' },
      { accessType: 'read', recordType: 'OxygenSaturation' },
      { accessType: 'read', recordType: 'SleepSession' },
    ]);
    const granted = await getGrantedPermissions();
    return granted.some((p) => 'recordType' in p && p.recordType === 'Steps' && p.accessType === 'read');
  },

  async getDay(date) {
    await ensureInit();
    const { start, end } = dayBounds(date);
    const timeRangeFilter = {
      operator: 'between' as const,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
    };

    const agg = await aggregateRecord({ recordType: 'Steps', timeRangeFilter });
    const total = agg.COUNT_TOTAL ?? 0;

    const samples: StepSample[] = [];
    let pageToken: string | undefined;
    do {
      const page = await readRecords('Steps', { timeRangeFilter, pageSize: 1000, pageToken });
      for (const r of page.records) {
        samples.push({
          start: r.startTime,
          end: r.endTime,
          count: r.count,
          manual: r.metadata?.recordingMethod === RecordingMethod.RECORDING_METHOD_MANUAL_ENTRY,
        });
      }
      pageToken = page.pageToken || undefined;
    } while (pageToken);

    const { manual, suspicious } = classifySamples(samples);
    let activeKcal: number | null = null;
    try {
      const e = await aggregateRecord({ recordType: 'ActiveCaloriesBurned', timeRangeFilter });
      activeKcal = e.ACTIVE_CALORIES_TOTAL?.inKilocalories ?? 0;
    } catch {
      // Calorie permission not granted: the app falls back to its own estimate.
    }

    return { date: dateKey(start), total, manual, suspicious, source: 'Health Connect', activeKcal, samples };
  },

  openSettings() {
    try {
      openHealthConnectSettings();
    } catch {
      Linking.openURL('market://details?id=com.google.android.apps.healthdata');
    }
  },
};
