// Streakr server (Render).
// - Serves the web version of the app (built into ./dist by `expo export --platform web`).
// - Accounts: an anonymous account code (token) per user, with a display name.
// - Daily steps: sent by the Android/iPhone app, or by the Apple Shortcut for web users.
// - Group challenges: create/join with an invite code, live leaderboard. No money involved.
// - Run rooms: a group run at a set time (e.g. 5:00 a.m.) and distance (2–10 km), joined with a code.
//   Each member picks their own deposit per run (test mode, no real money). A deposit is only ever
//   returned to its owner or kept by the company; other members never see or receive it.
// Storage: Postgres when DATABASE_URL is set (Render), otherwise in memory (local testing only).
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import pg from 'pg';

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
        );`;

function pgStore(url) {
  const pool = new pg.Pool({
    connectionString: url,
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: false },
  });
  const q = (text, params) => pool.query(text, params);
  const GROUP_COLS = `id, code, name, goal_steps, days, to_char(start_date, 'YYYY-MM-DD') AS start_date, created_by`;
  const ROOM_COLS = `id, code, name, start_min, distance_km, schedule, weeks, to_char(start_date, 'YYYY-MM-DD') AS start_date, created_by`;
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
        `INSERT INTO run_rooms (id, code, name, start_min, distance_km, schedule, weeks, start_date, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [r.id, r.code, r.name, r.start_min, r.distance_km, r.schedule, r.weeks, r.start_date, r.created_by],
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
           to_char(r.start_date, 'YYYY-MM-DD') AS start_date, r.created_by
         FROM run_rooms r JOIN run_room_members m ON m.room_id = r.id
         WHERE m.token_hash = $1 ORDER BY r.created_at DESC`,
        [h],
      );
      return r.rows;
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

async function loadRoomView(room, h, today) {
  return roomView(room, await store.roomMembers(room.id), today, h);
}

// ---------- app ----------
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '20kb' }));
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
    const views = await Promise.all(list.map((r) => loadRoomView(r, h, today)));
    res.json({ rooms: views.map(({ members, runDates, ...r }) => r) });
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
    };
    if (roomRunDates(room).length === 0) return res.status(400).json({ error: 'That schedule has no run days.' });
    let code = newInviteCode();
    while ((await store.findRoomByCode(code)) || (await store.findGroupByCode(code))) code = newInviteCode();
    room.code = code;
    await store.createRoom(room);
    await store.addRoomMember(room.id, h, deposit);
    res.status(201).json(await loadRoomView(room, h, today));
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
    res.json(await loadRoomView(room, h, today));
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
    res.json(roomView(room, memberList, viewerToday(req), h));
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
    res.json(await loadRoomView(room, h, today));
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
