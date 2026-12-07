// Account = an anonymous 32-character code kept on this device, plus a display name on the server.
// The same code is used by the Apple Shortcut (web users) and to move to a new phone.
// Phone-number login (OTP) can replace this later without changing the server data model.
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { dateKey } from './rules.ts';

const KEY = 'stepup-sync-code';
const CODE_RE = /^[a-f0-9]{32}$/;

/** Website: same origin. Phone app: the Render server set in app.json → extra.apiUrl. */
export const API_BASE: string =
  Platform.OS === 'web' ? '' : String((Constants.expoConfig?.extra as { apiUrl?: string } | undefined)?.apiUrl ?? '');

async function readCode(): Promise<string | null> {
  try {
    if (Platform.OS === 'web') return globalThis.localStorage?.getItem(KEY) ?? null;
    return await AsyncStorage.getItem(KEY);
  } catch {
    return null;
  }
}

async function writeCode(code: string | null) {
  try {
    if (Platform.OS === 'web') {
      if (code) globalThis.localStorage?.setItem(KEY, code);
      else globalThis.localStorage?.removeItem(KEY);
    } else if (code) await AsyncStorage.setItem(KEY, code);
    else await AsyncStorage.removeItem(KEY);
  } catch {
    // Private browsing etc.: the code lasts for this visit only.
  }
}

let pending: Promise<string> | null = null;

/** The account code, creating an account on the server the first time. */
export function getAccountCode(): Promise<string> {
  if (!pending) {
    pending = (async () => {
      const existing = await readCode();
      if (existing && CODE_RE.test(existing)) return existing;
      const res = await fetch(`${API_BASE}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error('Could not reach the Streakr server. Check your internet connection.');
      const { token } = (await res.json()) as { token: string };
      await writeCode(token);
      return token;
    })().finally(() => {
      pending = null;
    });
  }
  return pending;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/** Calls the Streakr API with this device's account code. Adds the local date as `today`. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}, retried = false): Promise<T> {
  const code = await getAccountCode();
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${API_BASE}${path}${sep}today=${dateKey(new Date())}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bearer ${code}`, 'Content-Type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 401) {
    // The server no longer knows this code (e.g. its database was reset): start a fresh account once.
    if ((await readCode()) === code) await writeCode(null);
    if (!retried) return api<T>(path, init, true);
    throw new ApiError('Could not sign in to the Streakr server. Please try again.', 401);
  }
  if (!res.ok) throw new ApiError(data.error ?? 'Something went wrong. Please try again.', res.status);
  return data;
}

/** Switch this device to an existing account (e.g. moving to a new phone). */
export async function switchAccount(input: string): Promise<void> {
  const code = input.trim().toLowerCase();
  if (!CODE_RE.test(code)) throw new ApiError('An account code is 32 letters and numbers.', 400);
  const res = await fetch(`${API_BASE}/api/me`, { headers: { Authorization: `Bearer ${code}` } });
  if (!res.ok) throw new ApiError('That account code was not found.', res.status);
  await writeCode(code);
}

export const getMe = () => api<{ name: string }>('/api/me');
export const setMyName = (name: string) => api<{ name: string }>('/api/me', { method: 'PATCH', body: { name } });
