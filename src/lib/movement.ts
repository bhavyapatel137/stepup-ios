// Web version. Browsers can't run location in the background, so the all-day movement check is
// phone-app only. Workout routes work while the page stays open (iPhone users: keep the screen on).
// Uses the browser's geolocation API directly: expo-location's web watcher matches events by the
// browser's watch id instead of its own, so later watches can silently stop.
import type { GpsPoint } from './gps';

export const movementSupported = false;

export async function isMovementCheckOn(): Promise<boolean> {
  return false;
}
export async function enableMovementCheck(): Promise<string | null> {
  return 'The all-day movement check needs the Streakr phone app.';
}
export async function disableMovementCheck(): Promise<void> {}
export async function resumeMovementCheck(): Promise<void> {}
export async function loadPoints(_day: string): Promise<GpsPoint[]> {
  return [];
}

let route: GpsPoint[] = [];
let watchId: number | null = null;

export type RouteOptions = { kmAlerts?: boolean; targetKm?: number };

/** Km alerts need the phone app (notifications from the location task); the web ignores them. */
export async function startRoute(_opts: RouteOptions = {}): Promise<string | null> {
  const geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
  if (!geo) return 'This browser has no location access.';
  if (watchId !== null) geo.clearWatch(watchId);
  route = [];
  return new Promise((resolve) => {
    let answered = false;
    watchId = geo.watchPosition(
      (pos) => {
        route.push({ t: pos.timestamp, lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy ?? null });
        if (!answered) {
          answered = true;
          resolve(null);
        }
      },
      (err) => {
        if (answered) return;
        answered = true;
        resolve(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission is off. Allow it for this site in your browser settings.'
            : null, // no fix yet; keep watching
        );
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 },
    );
    // Don't hold up the workout start while the first fix arrives.
    setTimeout(() => {
      if (!answered) {
        answered = true;
        resolve(null);
      }
    }, 3000);
  });
}

export async function readRoute(): Promise<GpsPoint[]> {
  return [...route];
}

export async function isRouteRecording(): Promise<boolean> {
  return watchId !== null;
}

export async function stopRoute(): Promise<GpsPoint[]> {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  const r = route;
  route = [];
  return r;
}
