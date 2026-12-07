// Group challenges (social, no money): create, join with a 6-letter code, leaderboard.
import { api } from './account.ts';

export type LeaderRow = { rank: number; name: string; today: number; total: number; daysMet: number; me: boolean };

export type GroupSummary = {
  id: string;
  code: string;
  name: string;
  goalSteps: number;
  days: number;
  startDate: string;
  endDate: string;
  status: 'upcoming' | 'active' | 'finished';
  dayNumber: number;
  isOwner: boolean;
  memberCount: number;
  myRank: number | null;
};

export type GroupDetail = Omit<GroupSummary, 'myRank'> & { leaderboard: LeaderRow[] };

export const listGroups = () => api<{ groups: GroupSummary[] }>('/api/groups').then((r) => r.groups);
export const getGroup = (id: string) => api<GroupDetail>(`/api/groups/${encodeURIComponent(id)}`);
export const createGroup = (input: { name: string; goalSteps: number; days: number; startDate?: string }) =>
  api<GroupDetail>('/api/groups', { method: 'POST', body: input });
export const joinGroup = (code: string) => api<GroupDetail>('/api/groups/join', { method: 'POST', body: { code } });
export const leaveGroup = (id: string) => api<{ ok: true }>(`/api/groups/${encodeURIComponent(id)}/leave`, { method: 'POST' });

export function statusLine(g: Pick<GroupSummary, 'status' | 'dayNumber' | 'days' | 'startDate'>): string {
  if (g.status === 'upcoming') return `Starts ${new Date(`${g.startDate}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
  if (g.status === 'finished') return 'Finished';
  return `Day ${g.dayNumber} of ${g.days}`;
}

export const inviteMessage = (g: Pick<GroupSummary, 'name' | 'code' | 'goalSteps' | 'days'>, appLink: string) =>
  `Join my Streakr group "${g.name}" 👟 ${g.goalSteps.toLocaleString('en-IN')} steps a day for ${g.days} days.\n` +
  `Invite code: ${g.code}\nApp: ${appLink}`;
