// Streakr server (Render).
// - Serves the web version of the app (built into ./dist by `expo export --platform web`).
// - Accounts: an anonymous account code (token) per user, with a display name.
// - Daily steps: sent by the Android/iPhone app, or by the Apple Shortcut for web users.
// - Group challenges: create/join with an invite code, live leaderboard. No money involved.
// - Run rooms: a group run at a set time (e.g. 5:00 a.m.) and distance (2–10 km), joined with a code.
//   Each member picks their own deposit per run (test mode, no real money). A deposit is only ever
//   returned to its owner or kept by the company; other members never see or receive it.
//   Room runs: Start opens only inside the room's window (server clock); the phone uploads raw GPS and the
//   server checks it (server/runcheck.mjs). Each run day then settles as done / missed / sick:
//   done = 10 points + deposit back, missed = deposit kept (max 3 a week), sick = deposit back (2 a month).
//   +20 points for a full week. Points are the same with or without a deposit.
// Storage: Postgres when DATABASE_URL is set (Render), otherwise in memory (local testing only).
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import pg from 'pg';
import { checkRun, REASONS, unpackPoints } from './runcheck.mjs';
import { computeStreak } from './streak.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, '..', 'dist');
const PORT = Number(process.env.PORT) || 3000;
const MAX_STEPS_PER_DAY = 100000;
const MAX_DAYS_BACK = 30;
const MAX_KCAL_PER_DAY = 10000;
const MAX_GROUPS_PER_USER = 20;
const MAX_MEMBERS_PER_GROUP = 200;
const MAX_ROOMS_PER_USER = 20;
const MAX_MEMBERS_PER_ROOM = 50;
export const ROOM_DISTANCES_KM = [2, 3, 4, 5, 10];
export const ROOM_DEPOSITS = [0, 50, 100, 200, 500, 1000];
export const ROOM_SCHEDULES = ['weekdays', 'daily', 'weekends'];
export const ROOM_WEEKS = [1, 2, 4];
const ROOM_EARLIEST_MIN = 4 * 60; // 4:00 a.m.
const ROOM_LATEST_MIN = 21 * 60; // 9:00 p.m.
/** Start your run within this many minutes of the room's start time. */
export const ROOM_START_WINDOW_MIN = 60;
/** A run can be uploaded until this long after its window opened (slow 10 km + no signal). Then the day settles. */
export const ROOM_UPLOAD_HOURS = 6;
export const POINTS_PER_RUN = 10;
export const WEEK_BONUS = 20;
export const SICK_DAYS_PER_MONTH = 2;
/** However many runs are missed, at most this many deposits are kept per calendar week (Mon–Sun). */
export const WEEKLY_KEEP_CAP = 3;
/** Rooms are in India time unless the creating phone says otherwise (minutes east of UTC). */
const DEFAULT_TZ_OFFSET = 330;

const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const newInviteCode = () =>
  Array.from(crypto.randomBytes(6), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');

// ---------- dates ----------
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86400000;
const parseDay = (s) => Date.parse(`${s}T00:00:00Z`);
export const addDays = (s, n) => new Date(parseDay(s) + n * DAY_MS).toISOString().slice(0, 10);

/** YYYY-MM-DD within the last MAX_DAYS_BACK days (1 day of slack for time zones). */
export function validDate(s, now = new Date(), { back = MAX_DAYS_BACK, ahead = 1 } = {}) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const t = parseDay(s);
  if (Number.isNaN(t)) return false;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return t <= today + ahead * DAY_MS && t >= today - back * DAY_MS;
}

// ---------- storage ----------
function memoryStore() {
  const users = new Map(); // h -> { name, created_at }
  const steps = new Map(); // `${h}|${day}` -> row
  const groups = new Map(); // id -> group
  const members = new Map(); // id -> Map(h -> joined_at)
  const rooms = new Map(); // id -> run room
  const roomMembers = new Map(); // id -> Map(h -> { deposit, joined_at })
  const runs = new Map(); // `${room}|${h}|${day}` -> run attempt
  const sick = new Map(); // `${room}|${h}|${day}` -> { room_id, h, day }
  const results = new Map(); // `${room}|${h}|${day}` -> settled result
  const bonuses = new Map(); // `${room}|${h}|${week}` -> week bonus
  const nudges = new Map(); // `${room}|${from}|${to}|${day}` -> nudge
  const k = (...a) => a.join('|');
  return {
    kind: 'memory',
    async init() {},
    async addUser(h, name) {
      users.set(h, { name, created_at: new Date().toISOString() });
    },
    async getUser(h) {
      return users.get(h) ?? null;
    },
    async setName(h, name) {
      const u = users.get(h);
      if (u) u.name = name;
    },
    async putSteps(h, date, total, manual, kcal) {
      const prev = steps.get(`${h}|${date}`);
      steps.set(`${h}|${date}`, { total, manual, active_kcal: kcal ?? prev?.active_kcal ?? null, updated_at: new Date().toISOString() });
    },
    async getSteps(h, date) {
      return steps.get(`${h}|${date}`) ?? null;
    },
    async stepsRange(hs, from, to) {
      const out = [];
      for (const [k, v] of steps) {
        const [h, day] = k.split('|');
        if (hs.includes(h) && day >= from && day <= to) out.push({ h, day, total: v.total });
      }
      return out;
    },
    async createGroup(g) {
      groups.set(g.id, { ...g, created_at: new Date().toISOString() });
      members.set(g.id, new Map());
    },
    async getGroup(id) {
      return groups.get(id) ?? null;
    },
    async findGroupByCode(code) {
      for (const g of groups.values()) if (g.code === code) return g;
      return null;
    },
    async addMember(id, h) {
      if (!members.get(id).has(h)) members.get(id).set(h, new Date().toISOString());
    },
    async removeMember(id, h) {
      members.get(id)?.delete(h);
    },
    async members(id) {
      return [...(members.get(id) ?? new Map()).keys()].map((h) => ({ h, name: users.get(h)?.name ?? '' }));
    },
    async groupsFor(h) {
      return [...groups.values()].filter((g) => members.get(g.id)?.has(h));
    },
    async createRoom(r) {
      rooms.set(r.id, { ...r, created_at: new Date().toISOString() });
      roomMembers.set(r.id, new Map());
    },
    async getRoom(id) {
      return rooms.get(id) ?? null;
    },
    async findRoomByCode(code) {
      for (const r of rooms.values()) if (r.code === code) return r;
      return null;
    },
    async addRoomMember(id, h, deposit) {
      const m = roomMembers.get(id);
      if (!m.has(h)) m.set(h, { deposit, joined_at: new Date().toISOString() });
    },
    async setRoomDeposit(id, h, deposit) {
      const row = roomMembers.get(id)?.get(h);
      if (row) row.deposit = deposit;
    },
    async removeRoomMember(id, h) {
      roomMembers.get(id)?.delete(h);
    },
    async roomMembers(id) {
      return [...(roomMembers.get(id) ?? new Map()).entries()].map(([h, v]) => ({
        h,
        name: users.get(h)?.name ?? '',
        deposit: v.deposit,
        joined_at: v.joined_at,
      }));
    },
    async roomsFor(h) {
      return [...rooms.values()].filter((r) => roomMembers.get(r.id)?.has(h)).reverse();
    },
    async getRun(id, h, day) {
      return runs.get(k(id, h, day)) ?? null;
    },
    async startRun(id, h, day, startedAt) {
      runs.set(k(id, h, day), { room_id: id, h, day, started_at: startedAt, finished_at: null, verdict: null, distance_m: null, duration_s: null, steps: null });
    },
    async finishRun(id, h, day, f) {
      const r = runs.get(k(id, h, day));
      if (r) Object.assign(r, f);
    },
    async roomRuns(id) {
      return [...runs.values()].filter((r) => r.room_id === id);
    },
    async addSick(id, h, day) {
      sick.set(k(id, h, day), { room_id: id, h, day });
    },
    async removeSick(id, h, day) {
      sick.delete(k(id, h, day));
    },
    async roomSick(id) {
      return [...sick.values()].filter((r) => r.room_id === id);
    },
    async sickBetween(h, from, to) {
      return [...sick.values()].filter((r) => r.h === h && r.day >= from && r.day <= to);
    },
    async addResults(rows) {
      for (const r of rows) if (!results.has(k(r.room_id, r.h, r.day))) results.set(k(r.room_id, r.h, r.day), { ...r });
    },
    async roomResults(id) {
      return [...results.values()].filter((r) => r.room_id === id);
    },
    async userResults(h) {
      return [...results.values()].filter((r) => r.h === h);
    },
    async keptCount(h, from, to) {
      return [...results.values()].filter((r) => r.h === h && r.kept > 0 && r.day >= from && r.day <= to).length;
    },
    async addBonus(id, h, week, points) {
      if (!bonuses.has(k(id, h, week))) bonuses.set(k(id, h, week), { room_id: id, h, week, points });
    },
    async roomBonuses(id) {
      return [...bonuses.values()].filter((b) => b.room_id === id);
    },
    async userBonuses(h) {
      return [...bonuses.values()].filter((b) => b.h === h);
    },
    async addNudge(id, from, to, day) {
      const key = k(id, from, to, day);
      if (nudges.has(key)) return false;
      nudges.set(key, { room_id: id, from_h: from, to_h: to, day });
      return true;
    },
    async roomNudges(id, day) {
      return [...nudges.values()].filter((n) => n.room_id === id && n.day === day);
    },
  };
}

const SCHEMA = `
        CREATE TABLE IF NOT EXISTS users (
          token_hash TEXT PRIMARY KEY,
          name TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS daily_steps (
          token_hash TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          day DATE NOT NULL,
          total INTEGER NOT NULL,
          manual INTEGER NOT NULL DEFAULT 0,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (token_hash, day)
        );
        ALTER TABLE daily_steps ADD COLUMN IF NOT EXISTS active_kcal INTEGER;
        CREATE TABLE IF NOT EXISTS groups (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          goal_steps INTEGER NOT NULL,
          days INTEGER NOT NULL,
          start_date DATE NOT NULL,
          created_by TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS group_members (
          group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (group_id, token_hash)
        );
        CREATE TABLE IF NOT EXISTS run_rooms (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          start_min INTEGER NOT NULL,
          distance_km INTEGER NOT NULL,
          schedule TEXT NOT NULL,
          weeks INTEGER NOT NULL,
          start_date DATE NOT NULL,
          created_by TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS run_room_members (
          room_id TEXT NOT NULL REFERENCES run_rooms(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          deposit_test INTEGER NOT NULL DEFAULT 0,
          joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (room_id, token_hash)
        );
        ALTER TABLE run_rooms ADD COLUMN IF NOT EXISTS tz_offset_min INTEGER NOT NULL DEFAULT 330;
        CREATE TABLE IF NOT EXISTS run_room_runs (
          room_id TEXT NOT NULL REFERENCES run_rooms(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          day DATE NOT NULL,
          started_at TIMESTAMPTZ NOT NULL,
          finished_at TIMESTAMPTZ,
          verdict TEXT,
          distance_m INTEGER,
          duration_s INTEGER,
          steps INTEGER,
          PRIMARY KEY (room_id, token_hash, day)
        );
        CREATE TABLE IF NOT EXISTS run_sick_days (
          room_id TEXT NOT NULL REFERENCES run_rooms(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          day DATE NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (room_id, token_hash, day)
        );
        CREATE TABLE IF NOT EXISTS run_room_results (
          room_id TEXT NOT NULL REFERENCES run_rooms(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          day DATE NOT NULL,
          status TEXT NOT NULL,
          points INTEGER NOT NULL,
          deposit INTEGER NOT NULL,
          returned INTEGER NOT NULL,
          kept INTEGER NOT NULL,
          settled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (room_id, token_hash, day)
        );
        CREATE TABLE IF NOT EXISTS run_nudges (
          room_id TEXT NOT NULL REFERENCES run_rooms(id) ON DELETE CASCADE,
          from_hash TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          to_hash TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          day DATE NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (room_id, from_hash, to_hash, day)
        );
        CREATE TABLE IF NOT EXISTS run_room_bonuses (
          room_id TEXT NOT NULL REFERENCES run_rooms(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL REFERENCES users(token_hash) ON DELETE CASCADE,
          week INTEGER NOT NULL,
          points INTEGER NOT NULL,
          settled_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (room_id, token_hash, week)
        );`;

function pgStore(url) {
  const pool = new pg.Pool({
    connectionString: url,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
  });
  const q = (text, params) => pool.query(text, params);
  const GROUP_COLS = `id, code, name, goal_steps, days, to_char(start_date, 'YYYY-MM-DD') AS start_date, created_by`;
  const ROOM_COLS = `id, code, name, start_min, distance_km, schedule, weeks, to_char(start_date, 'YYYY-MM-DD') AS start_date, created_by, tz_offset_min`;
  const DAY = (col) => `to_char(${col}, 'YYYY-MM-DD') AS ${col}`;
  const RUN_COLS = `room_id, token_hash AS h, ${DAY('day')}, started_at, finished_at, verdict, distance_m, duration_s, steps`;
  const RESULT_COLS = `room_id, token_hash AS h, ${DAY('day')}, status, points, deposit, returned, kept`;
  return {
    kind: 'postgres',
    async init() {
      // A lock so two servers starting at once (e.g. during a deploy) don't race creating tables.
      const c = await pool.connect();
      try {
        await c.query('SELECT pg_advisory_lock(727274)');
        await c.query(SCHEMA);
      } finally {
        await c.query('SELECT pg_advisory_unlock(727274)').catch(() => {});
        c.release();
      }
    },
    async addUser(h, name) {
      await q('INSERT INTO users (token_hash, name) VALUES ($1, $2)', [h, name]);
    },
    async getUser(h) {
      return (await q('SELECT name, created_at FROM users WHERE token_hash = $1', [h])).rows[0] ?? null;
    },
    async setName(h, name) {
      await q('UPDATE users SET name = $2 WHERE token_hash = $1', [h, name]);
    },
    async putSteps(h, date, total, manual, kcal) {
      await q(
        `INSERT INTO daily_steps (token_hash, day, total, manual, active_kcal) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (token_hash, day) DO UPDATE SET total = EXCLUDED.total, manual = EXCLUDED.manual,
           active_kcal = COALESCE(EXCLUDED.active_kcal, daily_steps.active_kcal), updated_at = now()`,
        [h, date, total, manual, kcal ?? null],
      );
    },
    async getSteps(h, date) {
      return (
        (await q(`SELECT total, manual, active_kcal, updated_at FROM daily_steps WHERE token_hash = $1 AND day = $2`, [h, date]))
          .rows[0] ?? null
      );
    },
    async stepsRange(hs, from, to) {
      if (!hs.length) return [];
      const r = await q(
        `SELECT token_hash AS h, to_char(day, 'YYYY-MM-DD') AS day, total FROM daily_steps
         WHERE token_hash = ANY($1) AND day BETWEEN $2 AND $3`,
        [hs, from, to],
      );
      return r.rows;
    },
    async createGroup(g) {
      await q(
        `INSERT INTO groups (id, code, name, goal_steps, days, start_date, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [g.id, g.code, g.name, g.goal_steps, g.days, g.start_date, g.created_by],
      );
    },
    async getGroup(id) {
      return (await q(`SELECT ${GROUP_COLS} FROM groups WHERE id = $1`, [id])).rows[0] ?? null;
    },
    async findGroupByCode(code) {
      return (await q(`SELECT ${GROUP_COLS} FROM groups WHERE code = $1`, [code])).rows[0] ?? null;
    },
    async addMember(id, h) {
      await q('INSERT INTO group_members (group_id, token_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, h]);
    },
    async removeMember(id, h) {
      await q('DELETE FROM group_members WHERE group_id = $1 AND token_hash = $2', [id, h]);
    },
    async members(id) {
      const r = await q(
        `SELECT m.token_hash AS h, COALESCE(u.name, '') AS name FROM group_members m
         JOIN users u ON u.token_hash = m.token_hash WHERE m.group_id = $1`,
        [id],
      );
      return r.rows;
    },
    async groupsFor(h) {
      const r = await q(
        `SELECT g.id, g.code, g.name, g.goal_steps, g.days, to_char(g.start_date, 'YYYY-MM-DD') AS start_date, g.created_by
         FROM groups g JOIN group_members m ON m.group_id = g.id
         WHERE m.token_hash = $1 ORDER BY g.created_at DESC`,
        [h],
      );
      return r.rows;
    },
    async createRoom(r) {
      await q(
        `INSERT INTO run_rooms (id, code, name, start_min, distance_km, schedule, weeks, start_date, created_by, tz_offset_min)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [r.id, r.code, r.name, r.start_min, r.distance_km, r.schedule, r.weeks, r.start_date, r.created_by, r.tz_offset_min],
      );
    },
    async getRoom(id) {
      return (await q(`SELECT ${ROOM_COLS} FROM run_rooms WHERE id = $1`, [id])).rows[0] ?? null;
    },
    async findRoomByCode(code) {
      return (await q(`SELECT ${ROOM_COLS} FROM run_rooms WHERE code = $1`, [code])).rows[0] ?? null;
    },
    async addRoomMember(id, h, deposit) {
      await q(
        'INSERT INTO run_room_members (room_id, token_hash, deposit_test) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
        [id, h, deposit],
      );
    },
    async setRoomDeposit(id, h, deposit) {
      await q('UPDATE run_room_members SET deposit_test = $3 WHERE room_id = $1 AND token_hash = $2', [id, h, deposit]);
    },
    async removeRoomMember(id, h) {
      await q('DELETE FROM run_room_members WHERE room_id = $1 AND token_hash = $2', [id, h]);
    },
    async roomMembers(id) {
      const r = await q(
        `SELECT m.token_hash AS h, COALESCE(u.name, '') AS name, m.deposit_test AS deposit, m.joined_at
         FROM run_room_members m JOIN users u ON u.token_hash = m.token_hash
         WHERE m.room_id = $1 ORDER BY m.joined_at`,
        [id],
      );
      return r.rows;
    },
    async roomsFor(h) {
      const r = await q(
        `SELECT r.id, r.code, r.name, r.start_min, r.distance_km, r.schedule, r.weeks,
           to_char(r.start_date, 'YYYY-MM-DD') AS start_date, r.created_by, r.tz_offset_min
         FROM run_rooms r JOIN run_room_members m ON m.room_id = r.id
         WHERE m.token_hash = $1 ORDER BY r.created_at DESC`,
        [h],
      );
      return r.rows;
    },
    async getRun(id, h, day) {
      return (await q(`SELECT ${RUN_COLS} FROM run_room_runs WHERE room_id = $1 AND token_hash = $2 AND day = $3`, [id, h, day])).rows[0] ?? null;
    },
    async startRun(id, h, day, startedAt) {
      await q(
        `INSERT INTO run_room_runs (room_id, token_hash, day, started_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (room_id, token_hash, day) DO UPDATE SET started_at = EXCLUDED.started_at, finished_at = NULL,
           verdict = NULL, distance_m = NULL, duration_s = NULL, steps = NULL`,
        [id, h, day, new Date(startedAt)],
      );
    },
    async finishRun(id, h, day, f) {
      await q(
        `UPDATE run_room_runs SET finished_at = $4, verdict = $5, distance_m = $6, duration_s = $7, steps = $8
         WHERE room_id = $1 AND token_hash = $2 AND day = $3`,
        [id, h, day, new Date(f.finished_at), f.verdict, f.distance_m, f.duration_s, f.steps],
      );
    },
    async roomRuns(id) {
      return (await q(`SELECT ${RUN_COLS} FROM run_room_runs WHERE room_id = $1`, [id])).rows;
    },
    async addSick(id, h, day) {
      await q('INSERT INTO run_sick_days (room_id, token_hash, day) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [id, h, day]);
    },
    async removeSick(id, h, day) {
      await q('DELETE FROM run_sick_days WHERE room_id = $1 AND token_hash = $2 AND day = $3', [id, h, day]);
    },
    async roomSick(id) {
      return (await q(`SELECT room_id, token_hash AS h, ${DAY('day')} FROM run_sick_days WHERE room_id = $1`, [id])).rows;
    },
    async sickBetween(h, from, to) {
      return (
        await q(`SELECT room_id, token_hash AS h, ${DAY('day')} FROM run_sick_days WHERE token_hash = $1 AND day BETWEEN $2 AND $3`, [h, from, to])
      ).rows;
    },
    async addResults(rows) {
      for (const r of rows) {
        await q(
          `INSERT INTO run_room_results (room_id, token_hash, day, status, points, deposit, returned, kept)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
          [r.room_id, r.h, r.day, r.status, r.points, r.deposit, r.returned, r.kept],
        );
      }
    },
    async roomResults(id) {
      return (await q(`SELECT ${RESULT_COLS} FROM run_room_results WHERE room_id = $1`, [id])).rows;
    },
    async userResults(h) {
      return (await q(`SELECT ${RESULT_COLS} FROM run_room_results WHERE token_hash = $1`, [h])).rows;
    },
    async keptCount(h, from, to) {
      const r = await q('SELECT count(*)::int AS n FROM run_room_results WHERE token_hash = $1 AND kept > 0 AND day BETWEEN $2 AND $3', [h, from, to]);
      return r.rows[0].n;
    },
    async addBonus(id, h, week, points) {
      await q('INSERT INTO run_room_bonuses (room_id, token_hash, week, points) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [id, h, week, points]);
    },
    async roomBonuses(id) {
      return (await q('SELECT room_id, token_hash AS h, week, points FROM run_room_bonuses WHERE room_id = $1', [id])).rows;
    },
    async userBonuses(h) {
      return (await q('SELECT room_id, token_hash AS h, week, points FROM run_room_bonuses WHERE token_hash = $1', [h])).rows;
    },
    async addNudge(id, from, to, day) {
      const r = await q(
        'INSERT INTO run_nudges (room_id, from_hash, to_hash, day) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [id, from, to, day],
      );
      return r.rowCount === 1;
    },
    async roomNudges(id, day) {
      return (
        await q(`SELECT room_id, from_hash AS from_h, to_hash AS to_h, ${DAY('day')} FROM run_nudges WHERE room_id = $1 AND day = $2`, [id, day])
      ).rows;
    },
  };
}

const store = process.env.DATABASE_URL ? pgStore(process.env.DATABASE_URL) : memoryStore();

// ---------- validation ----------
/** Shortcuts may send numbers as strings, with decimals or with commas. */
export function toSteps(v) {
  if (v === undefined || v === null || v === '') return 0;
  const n = Number(String(v).replace(/,/g, '').trim());
  if (!Number.isFinite(n) || n < 0 || n > MAX_STEPS_PER_DAY) return NaN;
  return Math.round(n);
}

/**
 * Pulls the first number out of text such as "5,432 steps", "5432.0 count" or "312.6 kcal".
 * Shortcuts often add units when a value is placed in a URL. Returns NaN when there is none.
 */
export function firstNumber(v) {
  if (v === undefined || v === null) return NaN;
  const m = String(v)
    .replace(/(\d)[,\s](?=\d{3}\b)/g, '$1')
    .match(/\d+(\.\d+)?/);
  return m ? Number(m[0]) : NaN;
}

/**
 * Step counts are whole numbers, so "1.234" (phones set to European formats) means 1234, not 1.
 * Also accepts "7,654 steps", "12 345" and "8001.0".
 */
export function stepsNumber(v) {
  if (v === undefined || v === null) return NaN;
  const t = String(v).trim();
  if (/^\d{1,3}(\.\d{3})+(\D.*)?$/.test(t)) return Number(t.replace(/\.(?=\d{3})/g, '').match(/\d+/)[0]);
  return firstNumber(t);
}

/** Today's date in the given time zone (default India), for senders that don't send a date. */
export function todayIn(timeZone = process.env.DEFAULT_TZ || 'Asia/Kolkata', now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Calories may also arrive as text like "412.7", "1,204" or "300 kcal". */
export function toKcal(v) {
  const n = Number(String(v).replace(/,/g, '').replace(/kcal/i, '').trim());
  if (!Number.isFinite(n) || n < 0 || n > MAX_KCAL_PER_DAY) return NaN;
  return Math.round(n);
}

const cleanName = (v) =>
  String(v ?? '')
    .replace(/[\u0000-\u001f<>]/g, '')
    .trim()
    .slice(0, 30);

function tokenFrom(req) {
  const auth = req.get('authorization') || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  return typeof req.body?.token === 'string' ? req.body.token.trim() : '';
}

async function requireUser(req, res) {
  const token = tokenFrom(req).toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(token)) {
    res.status(401).json({ error: 'Missing or invalid account code.' });
    return null;
  }
  const h = hash(token);
  if (!(await store.getUser(h))) {
    res.status(401).json({ error: 'Unknown account code. Open Streakr and copy your code again.' });
    return null;
  }
  return h;
}

/** Wraps async route handlers so errors reach the error middleware. */
const route = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// ---------- leaderboard ----------
/**
 * Builds the leaderboard for a group as of `today` (the viewer's local date).
 * Ranking: days goal met, then total steps in the challenge window.
 */
export function buildLeaderboard(group, memberList, rows, today, viewerHash) {
  const end = addDays(group.start_date, group.days - 1);
  const lastCounted = today < end ? today : end;
  const byUser = new Map(memberList.map((m) => [m.h, { name: m.name || 'Runner', total: 0, today: 0, daysMet: 0 }]));
  for (const r of rows) {
    const u = byUser.get(r.h);
    if (!u || r.day < group.start_date || r.day > lastCounted) continue;
    u.total += r.total;
    if (r.total >= group.goal_steps) u.daysMet += 1;
    if (r.day === today) u.today = r.total;
  }
  const status = today < group.start_date ? 'upcoming' : today > end ? 'finished' : 'active';
  const dayNumber = status === 'upcoming' ? 0 : Math.min(group.days, Math.round((parseDay(lastCounted) - parseDay(group.start_date)) / DAY_MS) + 1);
  const leaderboard = [...byUser.entries()]
    .map(([h, u]) => ({ ...u, me: h === viewerHash }))
    .sort((a, b) => b.daysMet - a.daysMet || b.total - a.total || a.name.localeCompare(b.name))
    .map((u, i) => ({ rank: i + 1, ...u }));
  return {
    id: group.id,
    code: group.code,
    name: group.name,
    goalSteps: group.goal_steps,
    days: group.days,
    startDate: group.start_date,
    endDate: end,
    status,
    dayNumber,
    isOwner: group.created_by === viewerHash,
    memberCount: leaderboard.length,
    leaderboard,
  };
}

function viewerToday(req) {
  const t = String(req.query.today ?? req.body?.today ?? '');
  return validDate(t) ? t : new Date().toISOString().slice(0, 10);
}

async function groupView(group, h, today) {
  const memberList = await store.members(group.id);
  const end = addDays(group.start_date, group.days - 1);
  const rows = await store.stepsRange(
    memberList.map((m) => m.h),
    group.start_date,
    end,
  );
  return buildLeaderboard(group, memberList, rows, today, h);
}

// ---------- run rooms ----------
const weekday = (day) => new Date(parseDay(day)).getUTCDay(); // 0 = Sunday
export function onSchedule(schedule, day) {
  const wd = weekday(day);
  if (schedule === 'daily') return true;
  if (schedule === 'weekends') return wd === 0 || wd === 6;
  return wd >= 1 && wd <= 5; // weekdays
}

/** All run dates of a room (YYYY-MM-DD), in order. */
export function roomRunDates(room) {
  const out = [];
  for (let i = 0; i < room.weeks * 7; i++) {
    const d = addDays(room.start_date, i);
    if (onSchedule(room.schedule, d)) out.push(d);
  }
  return out;
}

// ----- room run times (server clock) -----
const MIN_MS = 60_000;
const tzOf = (room) => (Number.isFinite(room.tz_offset_min) ? room.tz_offset_min : DEFAULT_TZ_OFFSET);
/** The room's local date at server time `now` (ms). */
export const roomLocalDay = (room, now) => new Date(now + tzOf(room) * MIN_MS).toISOString().slice(0, 10);
/** Server time (ms) when the run window of `day` opens. */
export const windowOpens = (room, day) => parseDay(day) + (room.start_min - tzOf(room)) * MIN_MS;
export const windowCloses = (room, day) => windowOpens(room, day) + ROOM_START_WINDOW_MIN * MIN_MS;
/** After this the day can no longer take an upload and is settled. */
export const settlesAt = (room, day) => windowOpens(room, day) + ROOM_UPLOAD_HOURS * 60 * MIN_MS;
const mondayOf = (day) => addDays(day, -((weekday(day) + 6) % 7));
const monthOf = (day) => [`${day.slice(0, 7)}-01`, `${day.slice(0, 7)}-31`];

/**
 * Settle every run day of a room whose upload time is over, for every member who had joined by then.
 * done = verified run: 10 points + deposit back. sick = deposit back. missed = deposit kept, but never more
 * than WEEKLY_KEEP_CAP deposits per runner per calendar week. Week bonus: every run day that week done or
 * sick (at least one done) = +20. Results are written once and never change.
 */
export async function settleRoom(room, now = Date.now()) {
  const dates = roomRunDates(room);
  const due = dates.filter((d) => settlesAt(room, d) <= now);
  if (!due.length) return;
  const [members, runs, sickRows, results, bonuses] = await Promise.all([
    store.roomMembers(room.id),
    store.roomRuns(room.id),
    store.roomSick(room.id),
    store.roomResults(room.id),
    store.roomBonuses(room.id),
  ]);
  const key = (h, d) => `${h}|${d}`;
  const have = new Map(results.map((r) => [key(r.h, r.day), r]));
  const ok = new Set(runs.filter((r) => r.verdict === 'ok').map((r) => key(r.h, r.day)));
  const ill = new Set(sickRows.map((r) => key(r.h, r.day)));
  const fresh = [];
  for (const d of due) {
    for (const m of members) {
      if (have.has(key(m.h, d))) continue;
      if (new Date(m.joined_at).getTime() > windowCloses(room, d)) continue; // joined after that run
      const status = ok.has(key(m.h, d)) ? 'done' : ill.has(key(m.h, d)) ? 'sick' : 'missed';
      const deposit = m.deposit ?? 0;
      const row = { room_id: room.id, h: m.h, day: d, status, deposit, points: 0, returned: 0, kept: 0 };
      if (status === 'done') {
        row.points = POINTS_PER_RUN;
        row.returned = deposit;
      } else if (status === 'sick') {
        row.returned = deposit;
      } else if (deposit > 0) {
        const mon = mondayOf(d);
        const sun = addDays(mon, 6);
        const keptThisWeek =
          (await store.keptCount(m.h, mon, sun)) + fresh.filter((r) => r.h === m.h && r.kept > 0 && r.day >= mon && r.day <= sun).length;
        if (keptThisWeek >= WEEKLY_KEEP_CAP) row.returned = deposit;
        else row.kept = deposit;
      }
      fresh.push(row);
      have.set(key(m.h, d), row);
    }
  }
  if (fresh.length) await store.addResults(fresh);

  const hasBonus = new Set(bonuses.map((b) => `${b.h}|${b.week}`));
  for (let w = 0; w < room.weeks; w++) {
    const from = addDays(room.start_date, w * 7);
    const to = addDays(from, 6);
    const weekDates = dates.filter((d) => d >= from && d <= to);
    if (!weekDates.length || !weekDates.every((d) => due.includes(d))) continue;
    for (const m of members) {
      if (hasBonus.has(`${m.h}|${w}`)) continue;
      const rs = weekDates.map((d) => have.get(key(m.h, d)));
      if (rs.every((r) => r && (r.status === 'done' || r.status === 'sick')) && rs.some((r) => r.status === 'done')) {
        await store.addBonus(room.id, m.h, w, WEEK_BONUS);
      }
    }
  }
}

/** A runner's id inside one room: lets the app point at a runner (nudge) without revealing their account. */
export const memberId = (room, h) => crypto.createHash('sha256').update(`${room.id}:${h}`).digest('hex').slice(0, 12);

/** What each runner is doing on a run day, for the room's today board. No deposits, ever. */
export function boardState(run, isSick, now) {
  if (run?.verdict === 'ok') return 'done';
  if (isSick) return 'sick';
  if (run && !run.verdict && now - new Date(run.started_at).getTime() < 4 * 60 * MIN_MS) return 'running';
  if (run?.verdict) return 'retry';
  return 'not-started';
}

/** Room as the viewer sees it. Only the viewer's own deposit is ever included. */
export function roomView(room, memberList, today, viewerHash) {
  const dates = roomRunDates(room);
  const last = dates[dates.length - 1] ?? room.start_date;
  const status = today < room.start_date ? 'upcoming' : today > last ? 'finished' : 'active';
  const me = memberList.find((m) => m.h === viewerHash);
  return {
    id: room.id,
    code: room.code,
    name: room.name,
    startMin: room.start_min,
    distanceKm: room.distance_km,
    schedule: room.schedule,
    weeks: room.weeks,
    startDate: room.start_date,
    endDate: last,
    runDates: dates,
    status,
    runsDone: dates.filter((d) => d < today).length,
    isOwner: room.created_by === viewerHash,
    memberCount: memberList.length,
    myDeposit: me ? me.deposit : null,
    members: memberList.map((m) => ({ name: m.name || 'Runner', me: m.h === viewerHash, host: m.h === room.created_by })),
  };
}

const toDeposit = (v) => {
  const n = Math.round(Number(v ?? 0));
  return ROOM_DEPOSITS.includes(n) ? n : NaN;
};
const depositError = `Deposit must be one of: ${ROOM_DEPOSITS.map((d) => (d ? `₹${d}` : 'Free')).join(', ')}.`;

/**
 * Room view plus the live run parts: run window (server clock), today board, the viewer's own results,
 * points, test deposits and sick days. Settles finished days first.
 */
async function fullRoomView(room, h, today, now = Date.now()) {
  await settleRoom(room, now);
  const [memberList, runs, sickRows, results, bonuses] = await Promise.all([
    store.roomMembers(room.id),
    store.roomRuns(room.id),
    store.roomSick(room.id),
    store.roomResults(room.id),
    store.roomBonuses(room.id),
  ]);
  const view = roomView(room, memberList, today, h);
  const dates = view.runDates;
  const localDay = roomLocalDay(room, now);
  // The run day the board shows: today's run, until it settles.
  const boardDay = dates.includes(localDay) && settlesAt(room, localDay) > now ? localDay : null;
  const runOf = (mh, d) => runs.find((r) => r.h === mh && r.day === d);
  const sickOf = (mh, d) => sickRows.some((r) => r.h === mh && r.day === d);
  const order = { done: 0, running: 1, retry: 2, 'not-started': 3, sick: 4 };
  const nudges = boardDay ? await store.roomNudges(room.id, boardDay) : [];
  const nameOf = new Map(memberList.map((m) => [m.h, m.name || 'Runner']));
  const board = boardDay
    ? memberList
        .map((m) => {
          const run = runOf(m.h, boardDay);
          const state = boardState(run, sickOf(m.h, boardDay), now);
          return {
            id: memberId(room, m.h),
            name: m.name || 'Runner',
            me: m.h === h,
            state,
            minutes: state === 'done' && run.duration_s ? Math.round(run.duration_s / 60) : null,
            nudged: nudges.some((n) => n.from_h === h && n.to_h === m.h),
          };
        })
        .sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name))
    : [];
  const mine = results.filter((r) => r.h === h).sort((a, b) => a.day.localeCompare(b.day));
  const myBonuses = bonuses.filter((b) => b.h === h);
  const [m1, m2] = monthOf(localDay);
  const sickUsed = (await store.sickBetween(h, m1, m2)).length;
  const myRun = boardDay ? runOf(h, boardDay) : null;
  const next = dates.find((d) => windowCloses(room, d) > now) ?? null;
  return {
    ...view,
    window: next
      ? { day: next, opens: new Date(windowOpens(room, next)).toISOString(), closes: new Date(windowCloses(room, next)).toISOString(), open: windowOpens(room, next) <= now }
      : null,
    board: boardDay ? { day: boardDay, runners: board } : null,
    myToday: boardDay
      ? {
          day: boardDay,
          state: boardState(myRun, sickOf(h, boardDay), now),
          verdict: myRun?.verdict ?? null,
          reason: myRun?.verdict && myRun.verdict !== 'ok' ? REASONS[myRun.verdict] ?? myRun.verdict : null,
          distanceM: myRun?.distance_m ?? null,
          durationSec: myRun?.duration_s ?? null,
        }
      : null,
    nudgedBy: nudges.filter((n) => n.to_h === h && nameOf.has(n.from_h)).map((n) => nameOf.get(n.from_h)),
    myResults: mine.map(({ day, status, points, returned, kept }) => ({ day, status, points, returned, kept })),
    myPoints: mine.reduce((n, r) => n + r.points, 0) + myBonuses.reduce((n, b) => n + b.points, 0),
    myBonusWeeks: myBonuses.map((b) => b.week).sort(),
    myReturned: mine.reduce((n, r) => n + r.returned, 0),
    myKept: mine.reduce((n, r) => n + r.kept, 0),
    mySickDays: sickRows.filter((r) => r.h === h).map((r) => r.day).sort(),
    sickLeft: Math.max(0, SICK_DAYS_PER_MONTH - sickUsed),
  };
}

/** Today's state in a room for the rooms list (no board or member list). Run dates stay for reminders. */
function listState(full) {
  const { members, board, myResults, ...r } = full;
  return r;
}

/** The viewer's run streak across all their rooms (server/streak.mjs). */
async function streakFor(h, rooms) {
  const starts = new Map(rooms.map((r) => [r.id, r.start_date]));
  const bonusEnds = (await store.userBonuses(h))
    .filter((b) => starts.has(b.room_id))
    .map((b) => addDays(starts.get(b.room_id), b.week * 7 + 6));
  return computeStreak(await store.userResults(h), bonusEnds);
}

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
// Uploaded room runs carry raw GPS (up to a few thousand points); everything else is small.
const smallJson = express.json({ limit: '20kb' });
const runJson = express.json({ limit: '600kb' });
const RUN_UPLOAD = /^\/api\/rooms\/[^/]+\/runs$/;
app.use((req, res, next) => (RUN_UPLOAD.test(req.path) ? runJson : smallJson)(req, res, next));
app.use(express.urlencoded({ extended: false, limit: '20kb' })); // Shortcuts sometimes send form bodies
// The Android/iPhone app calls the API from a different origin than the website.
app.use('/api', (req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/api/health', (_req, res) => res.json({ ok: true, store: store.kind }));

app.post(
  '/api/register',
  route(async (req, res) => {
    const token = crypto.randomBytes(16).toString('hex');
    await store.addUser(hash(token), cleanName(req.body?.name));
    res.status(201).json({ token });
  }),
);

app.get(
  '/api/me',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const u = await store.getUser(h);
    res.json({ name: u?.name ?? '' });
  }),
);

app.patch(
  '/api/me',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const name = cleanName(req.body?.name);
    if (name.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters.' });
    await store.setName(h, name);
    res.json({ name });
  }),
);

// From the app or the Apple Shortcut: { token, date: "YYYY-MM-DD", steps, calories?, manual? }
app.post(
  '/api/steps',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const { date } = req.body ?? {};
    const total = toSteps(req.body?.steps);
    const manual = toSteps(req.body?.manual);
    const rawKcal = req.body?.calories;
    const kcal = rawKcal === undefined || rawKcal === null || rawKcal === '' ? null : toKcal(rawKcal);
    if (!validDate(date)) return res.status(400).json({ error: 'date must be YYYY-MM-DD within the last 30 days.' });
    if (Number.isNaN(total) || Number.isNaN(manual)) {
      return res.status(400).json({ error: `steps must be a number from 0 to ${MAX_STEPS_PER_DAY}.` });
    }
    if (Number.isNaN(kcal)) return res.status(400).json({ error: `calories must be a number from 0 to ${MAX_KCAL_PER_DAY}.` });
    await store.putSteps(h, date, total, Math.min(manual, total), kcal);
    res.json({ ok: true, date, steps: total, calories: kcal });
  }),
);

app.get(
  '/api/steps',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const date = String(req.query.date ?? '');
    if (!validDate(date)) return res.status(400).json({ error: 'Invalid date.' });
    const row = await store.getSteps(h, date);
    res.json({
      date,
      total: row?.total ?? 0,
      manual: row?.manual ?? 0,
      suspicious: 0,
      activeKcal: row?.active_kcal ?? null,
      source: 'Apple Health (Shortcut)',
      updatedAt: row?.updated_at ?? null,
    });
  }),
);

// Simple sync link for the easy iPhone Shortcut (3 actions, no form):
//   https://<host>/api/quick/<account code>?steps=<Statistics Result>[&calories=..][&date=YYYY-MM-DD]
// GET or POST. Always replies 200 in plain text: on any other status Shortcuts shows its own vague
// error instead of this message, and the message is what tells people how to fix their Shortcut.
const FIX_LINK =
  'Open Streakr from its Home Screen icon → Profile → Open iPhone setup → Copy my sync link, then paste it again into "Get Contents of URL".';
const FIX_NUMBER =
  'In "Get Contents of URL", tap at the very end of the link (just after steps=) and choose "Statistics Result" from the bar above the keyboard. It must appear as a blue bubble, not typed words.';

app.all(
  ['/api/quick/:code', '/api/quick/:code/:steps'],
  route(async (req, res) => {
    const say = (text) => res.status(200).type('text/plain; charset=utf-8').send(text);
    let raw = String(req.params.code ?? '');
    try {
      raw = decodeURIComponent(raw);
    } catch {
      // keep as is
    }
    const code = raw.toLowerCase().match(/[a-f0-9]{32}/)?.[0];
    if (!code) return say(`❌ Streakr: this sync link is not complete. ${FIX_LINK}`);
    const h = hash(code);
    if (!(await store.getUser(h))) return say(`❌ Streakr: this sync link belongs to an old or unknown account. ${FIX_LINK}`);

    const src = { ...req.body, ...req.query };
    // The number may have landed somewhere other than steps= (after the code, or glued to "steps").
    let given = src.steps;
    if (given === undefined || String(given).trim() === '') {
      given =
        req.params.steps ??
        Object.entries(req.query)
          .filter(([k]) => !['calories', 'date'].includes(k))
          .map(([k, v]) => `${k} ${v}`)
          .find((x) => /\d/.test(x));
    }
    const steps = stepsNumber(given);
    if (!Number.isFinite(steps)) {
      if (given !== undefined && /[a-z]/i.test(String(given))) {
        return say(`❌ Streakr: the link has the words "${String(given).slice(0, 30)}" instead of your step number. ${FIX_NUMBER}`);
      }
      return say(
        `❌ Streakr: the link reached Streakr but had no step number. ${FIX_NUMBER} If you have no steps yet today, walk a little and try again.`,
      );
    }
    if (steps < 0 || steps > MAX_STEPS_PER_DAY) {
      return say(`❌ Streakr: ${Math.round(steps).toLocaleString('en-IN')} steps is more than one day can have. Check step 1 uses "Start Date is Today".`);
    }
    const kcalRaw = firstNumber(src.calories);
    const kcal = Number.isFinite(kcalRaw) && kcalRaw >= 0 && kcalRaw <= MAX_KCAL_PER_DAY ? Math.round(kcalRaw) : null;
    const date = typeof src.date === 'string' && validDate(src.date) ? src.date : todayIn();

    await store.putSteps(h, date, Math.round(steps), 0, kcal);
    return say(`✅ Streakr: ${Math.round(steps).toLocaleString('en-IN')} steps saved for ${date}. Open Streakr and pull down on Today to see them.`);
  }),
);

// ----- groups -----
app.get(
  '/api/groups',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const today = viewerToday(req);
    const list = await store.groupsFor(h);
    const views = await Promise.all(list.map((g) => groupView(g, h, today)));
    res.json({
      groups: views.map(({ leaderboard, ...g }) => ({ ...g, myRank: leaderboard.find((m) => m.me)?.rank ?? null })),
    });
  }),
);

app.post(
  '/api/groups',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const today = viewerToday(req);
    const name = cleanName(req.body?.name);
    const goal = Math.round(Number(req.body?.goalSteps));
    const days = Math.round(Number(req.body?.days));
    const start = String(req.body?.startDate ?? today);
    if (name.length < 2) return res.status(400).json({ error: 'Group name must be at least 2 characters.' });
    if (!(goal >= 1000 && goal <= 50000)) return res.status(400).json({ error: 'Daily goal must be 1,000–50,000 steps.' });
    if (!(days >= 1 && days <= 30)) return res.status(400).json({ error: 'Length must be 1–30 days.' });
    if (!validDate(start, new Date(), { back: 1, ahead: 14 })) {
      return res.status(400).json({ error: 'Start date must be today or within the next 14 days.' });
    }
    if ((await store.groupsFor(h)).length >= MAX_GROUPS_PER_USER) {
      return res.status(400).json({ error: `You can be in at most ${MAX_GROUPS_PER_USER} groups.` });
    }
    let code = newInviteCode();
    while (await store.findGroupByCode(code)) code = newInviteCode();
    const group = { id: crypto.randomBytes(8).toString('hex'), code, name, goal_steps: goal, days, start_date: start, created_by: h };
    await store.createGroup(group);
    await store.addMember(group.id, h);
    res.status(201).json(await groupView(group, h, today));
  }),
);

app.post(
  '/api/groups/join',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const code = String(req.body?.code ?? '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const group = code.length === 6 ? await store.findGroupByCode(code) : null;
    if (!group) return res.status(404).json({ error: 'No group with that invite code.' });
    const memberList = await store.members(group.id);
    if (!memberList.some((m) => m.h === h)) {
      if (memberList.length >= MAX_MEMBERS_PER_GROUP) return res.status(400).json({ error: 'This group is full.' });
      if ((await store.groupsFor(h)).length >= MAX_GROUPS_PER_USER) {
        return res.status(400).json({ error: `You can be in at most ${MAX_GROUPS_PER_USER} groups.` });
      }
      await store.addMember(group.id, h);
    }
    res.json(await groupView(group, h, viewerToday(req)));
  }),
);

app.get(
  '/api/groups/:id',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const group = await store.getGroup(String(req.params.id));
    const isMember = group && (await store.members(group.id)).some((m) => m.h === h);
    if (!group || !isMember) return res.status(404).json({ error: 'Group not found.' });
    res.json(await groupView(group, h, viewerToday(req)));
  }),
);

app.post(
  '/api/groups/:id/leave',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    await store.removeMember(String(req.params.id), h);
    res.json({ ok: true });
  }),
);

// ----- run rooms -----
app.get(
  '/api/rooms',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const today = viewerToday(req);
    const list = await store.roomsFor(h);
    const views = await Promise.all(list.map((r) => fullRoomView(r, h, today)));
    res.json({ rooms: views.map(listState), streak: await streakFor(h, list) });
  }),
);

app.post(
  '/api/rooms',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const today = viewerToday(req);
    const b = req.body ?? {};
    const name = cleanName(b.name);
    const startMin = Math.round(Number(b.startMin));
    const distanceKm = Math.round(Number(b.distanceKm));
    const weeks = Math.round(Number(b.weeks));
    const schedule = String(b.schedule ?? '');
    const start = String(b.startDate ?? today);
    const deposit = toDeposit(b.deposit);
    const tz = Math.round(Number(b.tzOffsetMin ?? DEFAULT_TZ_OFFSET));
    if (name.length < 2) return res.status(400).json({ error: 'Room name must be at least 2 characters.' });
    if (!(startMin >= ROOM_EARLIEST_MIN && startMin <= ROOM_LATEST_MIN && startMin % 15 === 0)) {
      return res.status(400).json({ error: 'Start time must be between 4:00 a.m. and 9:00 p.m., in 15-minute steps.' });
    }
    if (!ROOM_DISTANCES_KM.includes(distanceKm)) {
      return res.status(400).json({ error: `Distance must be ${ROOM_DISTANCES_KM.join(', ')} km.` });
    }
    if (!ROOM_SCHEDULES.includes(schedule)) return res.status(400).json({ error: 'Pick weekdays, every day or weekends.' });
    if (!ROOM_WEEKS.includes(weeks)) return res.status(400).json({ error: `Length must be ${ROOM_WEEKS.join(', ')} weeks.` });
    if (!validDate(start, new Date(), { back: 1, ahead: 14 })) {
      return res.status(400).json({ error: 'Start date must be today or within the next 14 days.' });
    }
    if (Number.isNaN(deposit)) return res.status(400).json({ error: depositError });
    if ((await store.roomsFor(h)).length >= MAX_ROOMS_PER_USER) {
      return res.status(400).json({ error: `You can be in at most ${MAX_ROOMS_PER_USER} run rooms.` });
    }
    const room = {
      id: crypto.randomBytes(8).toString('hex'),
      code: '',
      name,
      start_min: startMin,
      distance_km: distanceKm,
      schedule,
      weeks,
      start_date: start,
      created_by: h,
      tz_offset_min: tz >= -720 && tz <= 840 ? tz : DEFAULT_TZ_OFFSET,
    };
    if (roomRunDates(room).length === 0) return res.status(400).json({ error: 'That schedule has no run days.' });
    let code = newInviteCode();
    while ((await store.findRoomByCode(code)) || (await store.findGroupByCode(code))) code = newInviteCode();
    room.code = code;
    await store.createRoom(room);
    await store.addRoomMember(room.id, h, deposit);
    res.status(201).json(await fullRoomView(room, h, today));
  }),
);

app.post(
  '/api/rooms/join',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const today = viewerToday(req);
    const code = String(req.body?.code ?? '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const deposit = toDeposit(req.body?.deposit);
    if (Number.isNaN(deposit)) return res.status(400).json({ error: depositError });
    const room = code.length === 6 ? await store.findRoomByCode(code) : null;
    if (!room) return res.status(404).json({ error: 'No run room with that code.' });
    const memberList = await store.roomMembers(room.id);
    if (!memberList.some((m) => m.h === h)) {
      const view = roomView(room, memberList, today, h);
      if (view.status === 'finished') return res.status(400).json({ error: 'This run room has already finished.' });
      if (memberList.length >= MAX_MEMBERS_PER_ROOM) return res.status(400).json({ error: 'This run room is full.' });
      if ((await store.roomsFor(h)).length >= MAX_ROOMS_PER_USER) {
        return res.status(400).json({ error: `You can be in at most ${MAX_ROOMS_PER_USER} run rooms.` });
      }
      await store.addRoomMember(room.id, h, deposit);
    }
    res.json(await fullRoomView(room, h, today));
  }),
);

app.get(
  '/api/rooms/:id',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const room = await store.getRoom(String(req.params.id));
    const memberList = room ? await store.roomMembers(room.id) : [];
    if (!room || !memberList.some((m) => m.h === h)) return res.status(404).json({ error: 'Run room not found.' });
    res.json(await fullRoomView(room, h, viewerToday(req)));
  }),
);

/** The room, if the viewer is a member; otherwise sends 404 and returns null. */
async function memberRoom(req, res, h) {
  const room = await store.getRoom(String(req.params.id));
  const memberList = room ? await store.roomMembers(room.id) : [];
  if (!room || !memberList.some((m) => m.h === h)) {
    res.status(404).json({ error: 'Run room not found.' });
    return null;
  }
  return room;
}

// Tap Start: allowed only inside today's run window, by the server's clock. Records the start time.
app.post(
  '/api/rooms/:id/start',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const room = await memberRoom(req, res, h);
    if (!room) return;
    const now = Date.now();
    const day = roomLocalDay(room, now);
    if (!roomRunDates(room).includes(day)) return res.status(400).json({ error: 'There is no run in this room today.' });
    if (now < windowOpens(room, day)) return res.status(400).json({ error: 'The run window has not opened yet.' });
    if (now > windowCloses(room, day)) return res.status(400).json({ error: "Today's run window has closed." });
    if ((await store.roomSick(room.id)).some((r) => r.h === h && r.day === day)) {
      return res.status(400).json({ error: "You've taken today as a sick day. Remove it first to run." });
    }
    const prev = await store.getRun(room.id, h, day);
    if (prev?.verdict === 'ok') return res.status(409).json({ error: "You've already finished today's run ✓" });
    await store.startRun(room.id, h, day, now);
    res.json({ day, startedAt: new Date(now).toISOString(), targetKm: room.distance_km, closes: new Date(windowCloses(room, day)).toISOString() });
  }),
);

// Upload a finished run: raw GPS points + steps. The server measures and decides (server/runcheck.mjs).
app.post(
  '/api/rooms/:id/runs',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const room = await memberRoom(req, res, h);
    if (!room) return;
    const now = Date.now();
    const day = String(req.body?.day ?? '');
    const run = DATE_RE.test(day) ? await store.getRun(room.id, h, day) : null;
    if (!run) return res.status(400).json({ error: 'No started run found for that day. Tap Start in the room first.' });
    if (run.verdict) return res.status(409).json({ error: 'This run was already checked.', verdict: run.verdict });
    if (now > settlesAt(room, day)) return res.status(400).json({ error: 'Too late to upload this run; the day has been settled.' });
    const points = unpackPoints(req.body?.points);
    if (!points) return res.status(400).json({ error: 'The GPS data could not be read.' });
    const rawSteps = req.body?.steps;
    const steps = rawSteps === null || rawSteps === undefined ? null : Math.max(0, Math.min(100000, Math.round(Number(rawSteps)) || 0));
    const result = checkRun({ points, steps, targetKm: room.distance_km, startedAt: new Date(run.started_at).getTime(), receivedAt: now });
    await store.finishRun(room.id, h, day, {
      finished_at: now,
      verdict: result.verdict,
      distance_m: result.distanceM,
      duration_s: result.durationSec,
      steps,
    });
    const canRetry = result.verdict !== 'ok' && now <= windowCloses(room, day);
    res.json({
      ok: result.verdict === 'ok',
      verdict: result.verdict,
      reason: REASONS[result.verdict],
      distanceM: result.distanceM,
      durationSec: result.durationSec,
      paceSec: result.paceSec,
      stepsChecked: result.stepsChecked,
      canRetry,
    });
  }),
);

// Nudge a runner who hasn't started today's run: once per runner per day. They see it when they open the app.
app.post(
  '/api/rooms/:id/nudge',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const room = await memberRoom(req, res, h);
    if (!room) return;
    const now = Date.now();
    const day = roomLocalDay(room, now);
    if (!roomRunDates(room).includes(day) || now > windowCloses(room, day)) {
      return res.status(400).json({ error: 'Nudges work on a run day, until the run window closes.' });
    }
    const target = (await store.roomMembers(room.id)).find((m) => memberId(room, m.h) === String(req.body?.to ?? ''));
    if (!target) return res.status(404).json({ error: 'That runner is not in this room.' });
    if (target.h === h) return res.status(400).json({ error: "You can't nudge yourself." });
    const run = await store.getRun(room.id, target.h, day);
    const sickToday = (await store.roomSick(room.id)).some((r) => r.h === target.h && r.day === day);
    if (run?.verdict === 'ok' || sickToday) return res.status(400).json({ error: 'They are done or resting today.' });
    if (run && !run.verdict) return res.status(400).json({ error: "They're out running right now." });
    if (!(await store.addNudge(room.id, h, target.h, day))) return res.status(409).json({ error: 'You already nudged them today.' });
    res.json(await fullRoomView(room, h, viewerToday(req), now));
  }),
);

// Sick day: for a run that hasn't closed yet, 2 a month across all rooms. Can be removed before the window opens.
app.post(
  '/api/rooms/:id/sick',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const room = await memberRoom(req, res, h);
    if (!room) return;
    const now = Date.now();
    const day = String(req.body?.day ?? '');
    if (!roomRunDates(room).includes(day)) return res.status(400).json({ error: 'That is not a run day in this room.' });
    if (req.body?.off) {
      if (now >= windowOpens(room, day)) return res.status(400).json({ error: 'The run window has opened; the sick day stays.' });
      await store.removeSick(room.id, h, day);
      return res.json(await fullRoomView(room, h, viewerToday(req), now));
    }
    if (now > windowCloses(room, day)) return res.status(400).json({ error: 'That run window has already closed.' });
    if ((await store.getRun(room.id, h, day))?.verdict === 'ok') return res.status(400).json({ error: 'You already ran that day ✓' });
    const [m1, m2] = monthOf(day);
    const used = await store.sickBetween(h, m1, m2);
    if (!used.some((r) => r.room_id === room.id && r.day === day) && used.length >= SICK_DAYS_PER_MONTH) {
      return res.status(400).json({ error: `You've used both sick days for this month (${SICK_DAYS_PER_MONTH} a month).` });
    }
    await store.addSick(room.id, h, day);
    res.json(await fullRoomView(room, h, viewerToday(req), now));
  }),
);

// Points earned in run rooms, with stable ids so the phone can add each to its points balance exactly once.
app.get(
  '/api/run-points',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const rooms = await store.roomsFor(h);
    for (const r of rooms) await settleRoom(r);
    const names = new Map(rooms.map((r) => [r.id, r.name]));
    const items = [
      ...(await store.userResults(h))
        .filter((r) => r.points > 0)
        .map((r) => ({ id: `room:${r.room_id}:${r.day}`, points: r.points, reason: `Run done · ${names.get(r.room_id) ?? 'run room'} · ${r.day}` })),
      ...(await store.userBonuses(h)).map((b) => ({
        id: `room:${b.room_id}:w${b.week}`,
        points: b.points,
        reason: `Full week bonus · ${names.get(b.room_id) ?? 'run room'}`,
      })),
    ];
    res.json({ items });
  }),
);

// Change your own deposit. Allowed only before the room's first run day.
app.patch(
  '/api/rooms/:id/deposit',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    const today = viewerToday(req);
    const room = await store.getRoom(String(req.params.id));
    const memberList = room ? await store.roomMembers(room.id) : [];
    if (!room || !memberList.some((m) => m.h === h)) return res.status(404).json({ error: 'Run room not found.' });
    const deposit = toDeposit(req.body?.deposit);
    if (Number.isNaN(deposit)) return res.status(400).json({ error: depositError });
    if (today >= room.start_date) return res.status(400).json({ error: 'Deposits are locked once the room has started.' });
    await store.setRoomDeposit(room.id, h, deposit);
    res.json(await fullRoomView(room, h, today));
  }),
);

app.post(
  '/api/rooms/:id/leave',
  route(async (req, res) => {
    const h = await requireUser(req, res);
    if (!h) return;
    await store.removeRoomMember(String(req.params.id), h);
    res.json({ ok: true });
  }),
);

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// Web app (single-page): static files, then index.html for any other path.
app.use(express.static(DIST, { index: false, maxAge: '1h' }));
app.get(/.*/, (_req, res) => res.sendFile(path.join(DIST, 'index.html')));

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  store
    .init()
    .then(() => app.listen(PORT, () => console.log(`Streakr server on :${PORT} (${store.kind} storage)`)))
    .catch((e) => {
      console.error('Startup failed', e);
      process.exit(1);
    });
}

export { app, store };
