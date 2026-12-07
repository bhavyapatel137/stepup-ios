// Run rooms API (server: /api/rooms). See runRooms.ts for the rules and helpers.
import { api } from './account.ts';
import type { RunSchedule } from './runRooms.ts';

/** What a runner is doing on today's run: shown on the room's today board. */
export type BoardState = 'done' | 'running' | 'retry' | 'not-started' | 'sick';
export type RunVerdict = 'ok' | 'no-gps' | 'fake-gps' | 'clock' | 'too-short' | 'too-fast' | 'too-slow' | 'vehicle' | 'steps';
export type ResultStatus = 'done' | 'missed' | 'sick';

export type RoomSummary = {
  id: string;
  code: string;
  name: string;
  startMin: number;
  distanceKm: number;
  schedule: RunSchedule;
  weeks: number;
  startDate: string;
  endDate: string;
  status: 'upcoming' | 'active' | 'finished';
  runsDone: number;
  isOwner: boolean;
  memberCount: number;
  /** Your own deposit per run (test mode). Other members' deposits are never sent to the app. */
  myDeposit: number | null;
  /** Next run window that hasn't closed, by the server's clock. */
  window: { day: string; opens: string; closes: string; open: boolean } | null;
  /** Your state on today's run (null when there is no run today or it has settled). */
  myToday: {
    day: string;
    state: BoardState;
    verdict: RunVerdict | null;
    reason: string | null;
    distanceM: number | null;
    durationSec: number | null;
  } | null;
  myPoints: number;
  myBonusWeeks: number[];
  /** Test-mode deposits returned to you and kept, over settled runs. */
  myReturned: number;
  myKept: number;
  mySickDays: string[];
  /** Sick days left this month, across all rooms. */
  sickLeft: number;
  runDates: string[];
  /** Names of runners who nudged you for today's run. */
  nudgedBy: string[];
};

export type BoardRunner = {
  /** The runner's id inside this room (for nudges). Not their account. */
  id: string;
  name: string;
  me: boolean;
  state: BoardState;
  minutes: number | null;
  /** You already nudged them today. */
  nudged: boolean;
};

export type RoomDetail = RoomSummary & {
  members: { name: string; me: boolean; host: boolean }[];
  board: { day: string; runners: BoardRunner[] } | null;
  myResults: { day: string; status: ResultStatus; points: number; returned: number; kept: number }[];
};

export type NewRoom = {
  name: string;
  startMin: number;
  distanceKm: number;
  schedule: RunSchedule;
  weeks: number;
  startDate: string;
  deposit: number;
};

export type RunResult = {
  ok: boolean;
  verdict: RunVerdict;
  reason: string;
  distanceM: number;
  durationSec: number;
  paceSec: number | null;
  stepsChecked: boolean;
  canRetry: boolean;
};

/** A finished room run waiting to upload: packed GPS points like the phone stores them. */
export type RunUpload = {
  roomId: string;
  roomName: string;
  day: string;
  points: [number, number, number, number, 0 | 1][];
  steps: number | null;
};

/** Run streak across all rooms (worked out on the server from settled runs). */
export type Streak = {
  current: number;
  best: number;
  /** Rest shields: each saves one missed run's streak (never the deposit). One per full week. */
  shields: number;
  shieldsUsed: number;
  /** After a break: finish `runsLeft` more runs in a row and the old streak (`restores`) comes back. */
  comeback: { restores: number; runsLeft: number } | null;
  badges: number[];
  nextBadge: number | null;
};

export const listRooms = () => api<{ rooms: RoomSummary[]; streak?: Streak }>('/api/rooms');
export const getRoom = (id: string) => api<RoomDetail>(`/api/rooms/${encodeURIComponent(id)}`);
export const createRoom = (input: NewRoom) =>
  api<RoomDetail>('/api/rooms', { method: 'POST', body: { ...input, tzOffsetMin: -new Date().getTimezoneOffset() } });
export const joinRoom = (code: string, deposit: number) =>
  api<RoomDetail>('/api/rooms/join', { method: 'POST', body: { code, deposit } });
export const setRoomDeposit = (id: string, deposit: number) =>
  api<RoomDetail>(`/api/rooms/${encodeURIComponent(id)}/deposit`, { method: 'PATCH', body: { deposit } });
export const leaveRoom = (id: string) => api<{ ok: true }>(`/api/rooms/${encodeURIComponent(id)}/leave`, { method: 'POST' });

/** Tap Start: the server checks the run window by its own clock and notes the start time. */
export const startRoomRun = (id: string) =>
  api<{ day: string; startedAt: string; targetKm: number; closes: string }>(`/api/rooms/${encodeURIComponent(id)}/start`, {
    method: 'POST',
  });
export const uploadRoomRun = (u: RunUpload) =>
  api<RunResult>(`/api/rooms/${encodeURIComponent(u.roomId)}/runs`, { method: 'POST', body: { day: u.day, points: u.points, steps: u.steps } });
/** Nudge a runner who hasn't started today's run (once per runner per day). */
export const nudgeRunner = (id: string, to: string) =>
  api<RoomDetail>(`/api/rooms/${encodeURIComponent(id)}/nudge`, { method: 'POST', body: { to } });
export const setSickDay = (id: string, day: string, off = false) =>
  api<RoomDetail>(`/api/rooms/${encodeURIComponent(id)}/sick`, { method: 'POST', body: { day, off } });
/** Points earned in rooms, each with a stable id so it is added to the points balance once. */
export const getRunPoints = () => api<{ items: { id: string; points: number; reason: string }[] }>('/api/run-points').then((r) => r.items);
