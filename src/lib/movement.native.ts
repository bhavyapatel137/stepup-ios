// Location for the phone app. One background task feeds two things:
//  - the all-day movement check (low-power fixes every few minutes, if the user turned it on), and
//  - the route of a GPS workout (high-accuracy fixes every 2 s while the workout runs).
// The task must be defined at module load, so this file is imported from the root layout.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import type { GpsPoint } from './gps';
import { kmAlert, prepareKmAlerts } from './reminders';
import { addDays, dateKey } from './rules';
import { advanceKm, mmss, newKmTracker, type KmTracker } from './runStats';

const TASK = 'streakr-location';
const ON_KEY = 'streakr-movement-on';
const ROUTE_ON_KEY = 'streakr-route-on';
const ROUTE_KEY = 'streakr-route';
/** Km alert state for the route being recorded; absent = no alerts. */
const KM_KEY = 'streakr-route-km';
const dayKey = (d: string) => `streakr-gps-${d}`;
const KEEP_DAYS = 3;

export const movementSupported = true;

type Packed = [number, number, number, number, 0 | 1];
const pack = (p: GpsPoint): Packed => [p.t, +p.lat.toFixed(6), +p.lon.toFixed(6), Math.round(p.acc ?? 0), p.mocked ? 1 : 0];
const unpack = (x: Packed): GpsPoint => ({ t: x[0], lat: x[1], lon: x[2], acc: x[3], mocked: x[4] === 1 });

function toPoint(l: Location.LocationObject): GpsPoint {
  return { t: l.timestamp, lat: l.coords.latitude, lon: l.coords.longitude, acc: l.coords.accuracy ?? null, mocked: l.mocked === true };
}

// Writes are queued so overlapping task runs never lose points.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

async function append(key: string, pts: GpsPoint[]) {
  const raw = await AsyncStorage.getItem(key);
  const list: Packed[] = raw ? JSON.parse(raw) : [];
  list.push(...pts.map(pack));
  await AsyncStorage.setItem(key, JSON.stringify(list));
}

async function save(locations: Location.LocationObject[]) {
  const pts = locations.map(toPoint);
  const byDay = new Map<string, GpsPoint[]>();
  for (const p of pts) {
    const d = dateKey(new Date(p.t));
    byDay.set(d, [...(byDay.get(d) ?? []), p]);
  }
  for (const [d, list] of byDay) await append(dayKey(d), list);
  if ((await AsyncStorage.getItem(ROUTE_ON_KEY)) === '1') {
    await append(ROUTE_KEY, pts);
    await announceKm(pts).catch(() => {});
  }
}

type KmState = { tracker: KmTracker; targetKm: number | null };

const clock = (sec: number) =>
  sec >= 3600 ? `${Math.floor(sec / 3600)}:${mmss(sec % 3600).padStart(5, '0')}` : mmss(sec);

/** Runs in the location task, so it works with the screen locked: a notification at every full km. */
async function announceKm(pts: GpsPoint[]) {
  const raw = await AsyncStorage.getItem(KM_KEY);
  if (!raw) return;
  const st = JSON.parse(raw) as KmState;
  const { state, marks } = advanceKm(st.tracker, [...pts].sort((a, b) => a.t - b.t));
  await AsyncStorage.setItem(KM_KEY, JSON.stringify({ ...st, tracker: state }));
  const m = marks[marks.length - 1];
  if (!m) return;
  const left = st.targetKm ? st.targetKm - m.km : null;
  const tail = left === null ? 'Keep going!' : left > 0 ? `${left} km to go.` : 'Target reached! Open Streakr and tap Finish.';
  await kmAlert(`🏃 ${m.km} km · ${mmss(m.splitSec)}`, `That km took ${mmss(m.splitSec)}. Total ${clock(m.totalSec)}. ${tail}`);
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  await serial(() => save(data.locations));
});

async function startTask(highAccuracy: boolean) {
  await Location.startLocationUpdatesAsync(TASK, {
    accuracy: highAccuracy ? Location.Accuracy.BestForNavigation : Location.Accuracy.Balanced,
    timeInterval: highAccuracy ? 2000 : 3 * 60_000,
    distanceInterval: highAccuracy ? 3 : 0,
    deferredUpdatesInterval: highAccuracy ? 0 : 5 * 60_000,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.Fitness,
    showsBackgroundLocationIndicator: highAccuracy,
    foregroundService: {
      notificationTitle: highAccuracy ? 'Streakr: recording your route' : 'Streakr movement check',
      notificationBody: highAccuracy
        ? 'GPS is tracking distance and pace for this workout.'
        : 'Checking your steps come from real walking. Uses low-power location.',
      notificationColor: '#EA580C',
    },
  });
}

async function stopTask() {
  if (await Location.hasStartedLocationUpdatesAsync(TASK).catch(() => false)) await Location.stopLocationUpdatesAsync(TASK);
}

/** Ask for "Allow all the time" location. Returns an error message, or null when granted. */
async function askPermission(background: boolean): Promise<string | null> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (!fg.granted) return 'Location permission is off. Allow it in your phone settings to use GPS features.';
  if (!background) return null;
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (!bg.granted) return 'Choose "Allow all the time" for location so Streakr can check your steps while the app is closed.';
  return null;
}

export async function isMovementCheckOn(): Promise<boolean> {
  return (await AsyncStorage.getItem(ON_KEY)) === '1';
}

export async function enableMovementCheck(): Promise<string | null> {
  const err = await askPermission(true);
  if (err) return err;
  await AsyncStorage.setItem(ON_KEY, '1');
  if ((await AsyncStorage.getItem(ROUTE_ON_KEY)) !== '1') {
    await stopTask();
    await startTask(false);
  }
  return null;
}

export async function disableMovementCheck(): Promise<void> {
  await AsyncStorage.setItem(ON_KEY, '0');
  if ((await AsyncStorage.getItem(ROUTE_ON_KEY)) !== '1') await stopTask();
}

/** Restart the movement check after the phone rebooted or the app was updated. */
export async function resumeMovementCheck(): Promise<void> {
  try {
    if (!(await isMovementCheckOn()) || (await AsyncStorage.getItem(ROUTE_ON_KEY)) === '1') return;
    if (!(await Location.hasStartedLocationUpdatesAsync(TASK))) await startTask(false);
  } catch {
    // Permission was withdrawn: the Profile screen shows the switch as on but the check can't run.
  }
}

/** Location points recorded on a day (local date YYYY-MM-DD). Also deletes data older than 3 days. */
export async function loadPoints(day: string): Promise<GpsPoint[]> {
  const keys = await AsyncStorage.getAllKeys();
  const oldest = addDays(dateKey(new Date()), -KEEP_DAYS);
  const stale = keys.filter((k) => k.startsWith('streakr-gps-') && k.slice(12) < oldest);
  if (stale.length) await AsyncStorage.multiRemove(stale);
  const raw = await AsyncStorage.getItem(dayKey(day));
  return raw ? (JSON.parse(raw) as Packed[]).map(unpack) : [];
}

// ---------- Workout routes ----------

export type RouteOptions = { kmAlerts?: boolean; targetKm?: number };

export async function startRoute(opts: RouteOptions = {}): Promise<string | null> {
  const err = await askPermission(false);
  if (err) return err;
  await AsyncStorage.multiSet([
    [ROUTE_ON_KEY, '1'],
    [ROUTE_KEY, '[]'],
  ]);
  // Km alerts are a bonus: if notifications are off, the run still records.
  const alerts = opts.kmAlerts ? await prepareKmAlerts().catch(() => false) : false;
  if (alerts) {
    const st: KmState = { tracker: newKmTracker(), targetKm: opts.targetKm ?? null };
    await AsyncStorage.setItem(KM_KEY, JSON.stringify(st));
  } else {
    await AsyncStorage.removeItem(KM_KEY);
  }
  try {
    await stopTask();
    await startTask(true);
  } catch (e) {
    await AsyncStorage.setItem(ROUTE_ON_KEY, '0');
    return e instanceof Error ? e.message : String(e);
  }
  return null;
}

export async function readRoute(): Promise<GpsPoint[]> {
  const raw = await AsyncStorage.getItem(ROUTE_KEY);
  return raw ? (JSON.parse(raw) as Packed[]).map(unpack) : [];
}

export async function isRouteRecording(): Promise<boolean> {
  return (await AsyncStorage.getItem(ROUTE_ON_KEY)) === '1';
}

/** Stops recording, returns the route, and goes back to the low-power check if it is on. */
export async function stopRoute(): Promise<GpsPoint[]> {
  await serial(async () => {});
  const route = await readRoute();
  await AsyncStorage.multiSet([
    [ROUTE_ON_KEY, '0'],
    [ROUTE_KEY, '[]'],
  ]);
  await AsyncStorage.removeItem(KM_KEY);
  await stopTask().catch(() => {});
  if (await isMovementCheckOn()) await startTask(false).catch(() => {});
  return route;
}
