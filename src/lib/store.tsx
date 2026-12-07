// App state saved on the phone (AsyncStorage). A real launch needs a server so
// challenges, stakes and points cannot be edited on the device — see README.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  balance,
  canRedeem,
  canUseSickDay,
  dateKey,
  daysToSettle,
  DEFAULT_PROFILE,
  earnsWeekBonus,
  estimateDistanceKm,
  GPS_WORKOUTS,
  newChallenge,
  STATIONARY_WORKOUTS,
  parseKey,
  REWARDS,
  settleDay,
  verifiedSteps,
  WEEK_BONUS,
  type Challenge,
  type DaySteps,
  type LedgerEntry,
  type Profile,
  type Workout,
  type WorkoutType,
  workoutKcal,
} from './rules.ts';
import { checkDay, simplify, trackStats, workoutVerdict, type GpsPoint } from './gps';
import { ApiError } from './account';
import { loadPoints } from './movement';
import { getRunPoints, uploadRoomRun, type RunResult, type RunUpload } from './rooms';
import { packRoute } from './runRooms';
import { kmSplits } from './runStats';
import { provider } from './steps/provider';

export type ActiveWorkout = {
  type: WorkoutType;
  startedAt: string; // ISO
  /** Total seconds spent paused so far. */
  pausedSec: number;
  /** Set while paused. */
  pausedAt: string | null;
  /** Set when this is a run for a run room: uploaded to the server for checking when it ends. */
  room?: RoomRun;
};

export type RoomRun = { id: string; name: string; day: string; km: number };

/** Outcome of sending a room run: the server's verdict, a refusal, or kept on the phone to retry. */
export type SendOutcome = { kind: 'checked'; result: RunResult } | { kind: 'refused'; error: string } | { kind: 'queued' };

/** Seconds actually exercised so far (pauses excluded). */
export function activeSeconds(w: ActiveWorkout, now = Date.now()): number {
  const end = w.pausedAt ? Date.parse(w.pausedAt) : now;
  return Math.max(0, (end - Date.parse(w.startedAt)) / 1000 - w.pausedSec);
}

type Redemption = { id: string; at: string; rewardId: string; code: string };
type MoneyEntry = { id: string; at: string; amount: number; kind: 'stake' | 'returned' | 'forfeited' };

type State = {
  profile: Profile;
  challenges: Challenge[];
  ledger: LedgerEntry[];
  redemptions: Redemption[];
  money: MoneyEntry[]; // TEST MODE: no real payments
  stock: Record<string, number>; // demo gift-card stock per reward
  accessAsked: boolean;
  workouts: Workout[];
  activeWorkout: ActiveWorkout | null;
  /** Finished room runs not yet accepted by the server (no signal etc.). Retried automatically. */
  pendingRuns: RunUpload[];
};

const KEY = 'stepup-state-v1';
const initial: State = {
  profile: DEFAULT_PROFILE,
  challenges: [],
  ledger: [],
  redemptions: [],
  money: [],
  stock: Object.fromEntries(REWARDS.map((r) => [r.id, 20])),
  accessAsked: false,
  workouts: [],
  activeWorkout: null,
  pendingRuns: [],
};

const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

type Ctx = {
  state: State;
  loaded: boolean;
  points: number;
  setProfile(p: Profile): void;
  markAccessAsked(): void;
  createChallenge(goal: number, days: number, stake: number): void;
  takeSickDay(challengeId: string): string | null;
  settlePastDays(): Promise<number>;
  redeem(rewardId: string): string | null;
  fetchDay(date: Date): Promise<DaySteps>;
  startWorkout(type: WorkoutType, room?: RoomRun): void;
  pauseWorkout(): void;
  resumeWorkout(): void;
  /**
   * Saves the workout. liveSteps is used when the health store can't give a figure.
   * For a room run it also queues the upload and returns it; send it with sendRoomRun.
   */
  finishWorkout(liveSteps: number, route?: GpsPoint[]): Promise<{ workout: Workout; upload: RunUpload | null } | null>;
  /** Upload a finished room run for the server to check. Kept on the phone if there is no signal. */
  sendRoomRun(u: RunUpload): Promise<SendOutcome>;
  /** Retry room runs that couldn't be sent earlier. */
  retryRoomRuns(): Promise<void>;
  /** Add points earned in run rooms (settled on the server) to the points balance, each once. Returns what was new. */
  syncRoomPoints(): Promise<{ id: string; points: number; reason: string }[]>;
  discardWorkout(): void;
  deleteWorkout(id: string): void;
};

const StoreContext = createContext<Ctx | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(initial);
  const [loaded, setLoaded] = useState(false);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => {
        if (!raw) return;
        const saved = JSON.parse(raw) as Partial<State>;
        // Merge so data saved by older versions picks up new fields.
        setState({ ...initial, ...saved, profile: { ...DEFAULT_PROFILE, ...saved.profile } });
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (loaded) AsyncStorage.setItem(KEY, JSON.stringify(state)).catch(() => {});
  }, [state, loaded]);

  /** A day's steps from the health store, with the GPS movement check applied when location data exists. */
  const fetchDay = useCallback(async (date: Date): Promise<DaySteps> => {
    const day = await provider.getDay(date);
    if (!day.samples?.length) return day;
    const points = await loadPoints(day.date).catch(() => [] as GpsPoint[]);
    if (!points.length) return day;
    const exempt = stateRef.current.workouts
      .filter((w) => STATIONARY_WORKOUTS.includes(w.type))
      .map((w) => ({ start: Date.parse(w.start), end: Date.parse(w.end) }));
    const strideM = estimateDistanceKm(1000, stateRef.current.profile);
    const gps = checkDay(day.samples, points, day.total, strideM, exempt);
    return { ...day, gps, gpsExcluded: gps.excluded };
  }, []);

  const sendRoomRun = useCallback(async (u: RunUpload): Promise<SendOutcome> => {
    const same = (x: RunUpload) => x.roomId === u.roomId && x.day === u.day;
    const drop = () => setState((s) => ({ ...s, pendingRuns: s.pendingRuns.filter((x) => !same(x)) }));
    try {
      const result = await uploadRoomRun(u);
      drop();
      return { kind: 'checked', result };
    } catch (e) {
      // 4xx: the server has answered for good (already checked, too late...). Anything else: retry later.
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401) {
        drop();
        return { kind: 'refused', error: e.message };
      }
      setState((s) => (s.pendingRuns.some(same) ? s : { ...s, pendingRuns: [...s.pendingRuns, u] }));
      return { kind: 'queued' };
    }
  }, []);

  const retryRoomRuns = useCallback(async () => {
    for (const u of stateRef.current.pendingRuns) await sendRoomRun(u);
  }, [sendRoomRun]);

  const syncRoomPoints = useCallback(async () => {
    const items = await getRunPoints().catch(() => null);
    if (!items?.length) return [];
    const have = new Set(stateRef.current.ledger.map((e) => e.id));
    const fresh = items.filter((i) => !have.has(i.id));
    if (!fresh.length) return [];
    setState((s) => {
      const had = new Set(s.ledger.map((e) => e.id));
      const add = items.filter((i) => !had.has(i.id));
      if (!add.length) return s;
      const at = new Date().toISOString();
      return { ...s, ledger: [...s.ledger, ...add.map((i) => ({ id: i.id, at, delta: i.points, reason: i.reason }))] };
    });
    return fresh;
  }, []);

  const settlePastDays = useCallback(async () => {
    const today = dateKey(new Date());
    const results: { cid: string; date: string; verified: number }[] = [];
    for (const c of stateRef.current.challenges) {
      for (const d of daysToSettle(c, today)) {
        try {
          const day = await fetchDay(parseKey(d));
          results.push({ cid: c.id, date: d, verified: verifiedSteps(day) });
        } catch {
          // No data access yet: leave the day pending and try again later.
        }
      }
    }
    if (!results.length) return 0;

    setState((s) => {
      const ledger = [...s.ledger];
      const money = [...s.money];
      const now = new Date().toISOString();
      const challenges = s.challenges.map((c) => {
        const mine = results.filter((r) => r.cid === c.id);
        if (!mine.length) return c;
        const next: Challenge = { ...c, days_status: { ...c.days_status } };
        for (const r of mine) {
          if (next.days_status[r.date] !== 'pending') continue;
          const st = settleDay(next, r.date, r.verified);
          next.days_status[r.date] = st.status;
          if (st.pointsAwarded) ledger.push({ id: uid(), at: now, delta: st.pointsAwarded, reason: `Goal met ${r.date}` });
          if (st.stakeReturned) money.push({ id: uid(), at: now, amount: st.stakeReturned, kind: 'returned' });
          if (st.stakeForfeited) money.push({ id: uid(), at: now, amount: st.stakeForfeited, kind: 'forfeited' });
        }
        if (!next.bonusAwarded && earnsWeekBonus(next)) {
          next.bonusAwarded = true;
          ledger.push({ id: uid(), at: now, delta: WEEK_BONUS, reason: 'Full challenge bonus' });
        }
        return next;
      });
      return { ...s, challenges, ledger, money };
    });
    return results.length;
  }, []);

  const value = useMemo<Ctx>(() => {
    const points = balance(state.ledger);
    return {
      state,
      loaded,
      points,
      fetchDay,
      settlePastDays,
      sendRoomRun,
      retryRoomRuns,
      syncRoomPoints,
      setProfile: (profile) => setState((s) => ({ ...s, profile })),
      markAccessAsked: () => setState((s) => ({ ...s, accessAsked: true })),
      startWorkout(type, room) {
        setState((s) =>
          s.activeWorkout
            ? s
            : { ...s, activeWorkout: { type, startedAt: new Date().toISOString(), pausedSec: 0, pausedAt: null, ...(room ? { room } : {}) } },
        );
      },
      pauseWorkout() {
        setState((s) =>
          s.activeWorkout && !s.activeWorkout.pausedAt
            ? { ...s, activeWorkout: { ...s.activeWorkout, pausedAt: new Date().toISOString() } }
            : s,
        );
      },
      resumeWorkout() {
        setState((s) => {
          const w = s.activeWorkout;
          if (!w?.pausedAt) return s;
          const extra = (Date.now() - Date.parse(w.pausedAt)) / 1000;
          return { ...s, activeWorkout: { ...w, pausedAt: null, pausedSec: w.pausedSec + extra } };
        });
      },
      async finishWorkout(liveSteps, route) {
        const w = stateRef.current.activeWorkout;
        if (!w) return null;
        const end = w.pausedAt ? new Date(w.pausedAt) : new Date();
        const activeSec = Math.round(activeSeconds(w, end.getTime()));
        let steps = liveSteps;
        try {
          // The health store also counts steps taken while the app was in the background.
          const fromHealth = await provider.getRange(new Date(w.startedAt), end);
          if (fromHealth !== null) steps = Math.max(steps, fromHealth);
        } catch {
          // Fall back to the live count.
        }
        const workout: Workout = {
          id: uid(),
          type: w.type,
          start: w.startedAt,
          end: end.toISOString(),
          activeSec,
          steps,
          kcal: workoutKcal(w.type, activeSec, stateRef.current.profile.weightKg),
        };
        if (route && GPS_WORKOUTS.includes(w.type)) {
          const stats = trackStats(route);
          workout.distanceM = Math.round(stats.distanceM);
          workout.avgKmh = +stats.avgKmh.toFixed(1);
          workout.maxKmh = +stats.maxKmh.toFixed(1);
          workout.verdict = workoutVerdict(w.type, steps, stats, route.length);
          workout.route = simplify(route.filter((p) => (p.acc ?? 0) <= 50)).map((p) => [+p.lat.toFixed(5), +p.lon.toFixed(5)]);
          if (w.type !== 'cycling') {
            const { splits } = kmSplits(route);
            if (splits.length) workout.splits = splits;
          }
        }
        // Room run: the raw route goes to the server, which measures and decides. Queued first so it survives the app closing.
        const upload: RunUpload | null = w.room
          ? { roomId: w.room.id, roomName: w.room.name, day: w.room.day, points: packRoute(route ?? []), steps: steps > 0 ? steps : null }
          : null;
        setState((s) => ({
          ...s,
          activeWorkout: null,
          workouts: [workout, ...s.workouts].slice(0, 200),
          pendingRuns: upload ? [...s.pendingRuns.filter((x) => x.roomId !== upload.roomId || x.day !== upload.day), upload] : s.pendingRuns,
        }));
        return { workout, upload };
      },
      discardWorkout: () => setState((s) => ({ ...s, activeWorkout: null })),
      deleteWorkout: (id) => setState((s) => ({ ...s, workouts: s.workouts.filter((w) => w.id !== id) })),
      createChallenge(goal, days, stake) {
        const c = newChallenge(uid(), goal, days, stake, dateKey(new Date()));
        setState((s) => ({
          ...s,
          challenges: [c, ...s.challenges],
          money: stake
            ? [...s.money, { id: uid(), at: new Date().toISOString(), amount: -stake * days, kind: 'stake' }]
            : s.money,
        }));
      },
      takeSickDay(challengeId) {
        const today = dateKey(new Date());
        const c = state.challenges.find((x) => x.id === challengeId);
        if (!c || !canUseSickDay(state.challenges, c, today, today)) return 'No sick day available for today.';
        setState((s) => ({
          ...s,
          challenges: s.challenges.map((x) =>
            x.id === challengeId ? { ...x, days_status: { ...x.days_status, [today]: 'sick' } } : x,
          ),
          money: c.stakePerDay
            ? [...s.money, { id: uid(), at: new Date().toISOString(), amount: c.stakePerDay, kind: 'returned' }]
            : s.money,
        }));
        return null;
      },
      redeem(rewardId) {
        const reward = REWARDS.find((r) => r.id === rewardId);
        if (!reward) return 'Unknown reward.';
        const check = canRedeem(points, reward, state.stock[rewardId] ?? 0);
        if (!check.ok) return check.reason;
        const code = `TEST-${reward.brand.replace(/\s/g, '').toUpperCase().slice(0, 4)}-${uid().toUpperCase().slice(-6)}`;
        const at = new Date().toISOString();
        setState((s) => ({
          ...s,
          ledger: [...s.ledger, { id: uid(), at, delta: -reward.points, reason: `Redeemed ${reward.title}` }],
          redemptions: [{ id: uid(), at, rewardId, code }, ...s.redemptions],
          stock: { ...s.stock, [rewardId]: (s.stock[rewardId] ?? 0) - 1 },
        }));
        return null;
      },
    };
  }, [state, loaded, fetchDay, settlePastDays, sendRoomRun, retryRoomRuns, syncRoomPoints]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Ctx {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
