// Run rooms API (server: /api/rooms). See runRooms.ts for the rules and helpers.
import { api } from './account.ts';
import type { RunSchedule } from './runRooms.ts';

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
};

export type RoomDetail = RoomSummary & {
  runDates: string[];
  members: { name: string; me: boolean; host: boolean }[];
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

export const listRooms = () => api<{ rooms: RoomSummary[] }>('/api/rooms').then((r) => r.rooms);
export const getRoom = (id: string) => api<RoomDetail>(`/api/rooms/${encodeURIComponent(id)}`);
export const createRoom = (input: NewRoom) => api<RoomDetail>('/api/rooms', { method: 'POST', body: input });
export const joinRoom = (code: string, deposit: number) =>
  api<RoomDetail>('/api/rooms/join', { method: 'POST', body: { code, deposit } });
export const setRoomDeposit = (id: string, deposit: number) =>
  api<RoomDetail>(`/api/rooms/${encodeURIComponent(id)}/deposit`, { method: 'PATCH', body: { deposit } });
export const leaveRoom = (id: string) => api<{ ok: true }>(`/api/rooms/${encodeURIComponent(id)}/leave`, { method: 'POST' });
