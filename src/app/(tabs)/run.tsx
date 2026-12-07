// Run tab: your run rooms, create a room (time, distance, days, deposit), join one with a code.
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Button, Card, Chip, colors, confirm, Muted, TestModeBanner, Title } from '@/components/ui';
import { ApiError, getMe, setMyName } from '@/lib/account';
import { prepareKmAlerts, remindersSupported, syncRunReminders } from '@/lib/reminders';
import { createRoom, joinRoom, listRooms, type RoomSummary, type Streak } from '@/lib/rooms';
import { inRange, runTotals, weekStart } from '@/lib/runStats';
import { useStore } from '@/lib/store';
import { addDays, dateKey } from '@/lib/rules';
import {
  BOARD_TEXT,
  countdown,
  DEFAULT_START_MIN,
  depositLabel,
  formatTime,
  maxPoints,
  QUICK_TIMES,
  reminderPlan,
  RUN_DEPOSITS,
  RUN_DISTANCES_KM,
  RUN_SCHEDULES,
  RUN_WEEKS,
  runCount,
  runStart,
  scheduleLabel,
  START_STEP_MIN,
  START_WINDOW_MIN,
  stepTime,
  type RunSchedule,
} from '@/lib/runRooms';

export default function RunRooms() {
  const [name, setName] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [mode, setMode] = useState<'none' | 'create' | 'join'>('none');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // create form
  const [startMin, setStartMin] = useState(DEFAULT_START_MIN);
  const [km, setKm] = useState<number>(5);
  const [schedule, setSchedule] = useState<RunSchedule>('weekdays');
  const [weeks, setWeeks] = useState<number>(1);
  const [startOffset, setStartOffset] = useState<0 | 1>(1);
  const [deposit, setDeposit] = useState<number>(0);
  const [roomName, setRoomName] = useState('');
  // join form
  const [code, setCode] = useState('');
  const [joinDeposit, setJoinDeposit] = useState<number>(0);
  const [streak, setStreak] = useState<Streak | null>(null);
  const [newPoints, setNewPoints] = useState<{ id: string; points: number; reason: string }[]>([]);
  const { state, setProfile, retryRoomRuns, syncRoomPoints } = useStore();
  const remindersOn = state.profile.runReminders;
  // Invite link (…/join/ABC123) opens this tab with the code filled in.
  const params = useLocalSearchParams<{ code?: string }>();
  useEffect(() => {
    const c = String(params.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (c.length === 6) {
      setCode(c);
      setMode('join');
    }
  }, [params.code]);

  const today = dateKey(new Date());
  const startDate = addDays(today, startOffset);
  const runs = useMemo(() => runCount(schedule, weeks, startDate), [schedule, weeks, startDate]);
  const autoName = `${formatTime(startMin)} · ${km}K`;
  // A room starting today whose run window has already closed would miss its first run.
  const todayTooLate = startOffset === 0 && runStart(today, startMin).getTime() + START_WINDOW_MIN * 60000 < Date.now();

  const load = useCallback(async () => {
    try {
      await retryRoomRuns();
      const [me, list] = await Promise.all([getMe(), listRooms()]);
      setName(me.name);
      setRooms(list.rooms);
      setStreak(list.streak ?? null);
      setError(null);
      syncRoomPoints().then((fresh) => fresh.length && setNewPoints((p) => [...p, ...fresh]));
    } catch (e) {
      // An older server without run rooms answers 404.
      setError(
        e instanceof ApiError && e.status === 404
          ? "Run rooms aren't switched on for this server yet. Update the app and server."
          : e instanceof Error
            ? e.message
            : String(e),
      );
      setRooms((r) => r ?? []);
    }
  }, [retryRoomRuns, syncRoomPoints]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // Run reminders: the evening before and 30 minutes before each run, redone whenever the rooms change.
  useEffect(() => {
    if (!rooms || !remindersSupported) return;
    syncRunReminders(remindersOn ? reminderPlan(rooms, new Date()) : [], false).catch(() => {});
  }, [rooms, remindersOn]);

  const toggleReminders = async (on: boolean) => {
    if (on && rooms) {
      const ok = await syncRunReminders(reminderPlan(rooms, new Date()), true).catch(() => false);
      if (!ok) {
        setError('Notifications are off for Streakr. Allow them in your phone settings to get run reminders.');
        return;
      }
    }
    setProfile({ ...state.profile, runReminders: on });
  };

  const toggleKmAlerts = async (on: boolean) => {
    if (on && !(await prepareKmAlerts().catch(() => false))) {
      setError('Notifications are off for Streakr. Allow them in your phone settings to get km alerts.');
      return;
    }
    setProfile({ ...state.profile, kmAlerts: on });
  };

  const week = useMemo(() => {
    const now = new Date();
    return runTotals(inRange(state.workouts, weekStart(now), new Date(now.getTime() + 86400000)));
  }, [state.workouts]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const open = (id: string) => router.push({ pathname: '/room/[id]', params: { id } });

  const create = () => {
    const total = deposit * runs;
    const money =
      deposit > 0
        ? `Your deposit: ${depositLabel(deposit)} per run (${depositLabel(total)} over ${runs} runs). Finish a run and you get that run's deposit back. Miss it and that run's deposit is kept. Test mode: no real money moves.`
        : 'You join free, with no deposit.';
    confirm(
      'Create run room?',
      `${formatTime(startMin)}, ${km} km, ${scheduleLabel(schedule)}, ${weeks} ${weeks === 1 ? 'week' : 'weeks'} (${runs} runs).\n\n${money}\n\nUp to ${maxPoints(runs, weeks)} points, the same with or without a deposit.`,
      'Create',
      () =>
        run(async () => {
          const r = await createRoom({ name: roomName.trim() || autoName, startMin, distanceKm: km, schedule, weeks, startDate, deposit });
          setMode('none');
          setRoomName('');
          await load();
          open(r.id);
        }),
    );
  };

  const join = () =>
    run(async () => {
      const r = await joinRoom(code, joinDeposit);
      setMode('none');
      setCode('');
      await load();
      open(r.id);
    });

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
      <TestModeBanner />
      {newPoints.length > 0 && (
        <Card style={{ backgroundColor: '#ECFDF3' }}>
          <Title>+{newPoints.reduce((n, p) => n + p.points, 0)} points 🎉</Title>
          {newPoints.map((p) => (
            <Muted key={p.id}>
              +{p.points} · {p.reason}
            </Muted>
          ))}
          <Button kind="secondary" label="Nice" onPress={() => setNewPoints([])} />
        </Card>
      )}
      {streak && (rooms?.length ?? 0) > 0 && <StreakCard streak={streak} />}
      <Pressable style={s.statsLink} onPress={() => router.push('/stats')} accessibilityRole="button">
        <View style={{ flex: 1 }}>
          <Text style={s.statsTitle}>📈 Your running</Text>
          <Muted>
            {week.runs
              ? `This week: ${week.runs} ${week.runs === 1 ? 'run' : 'runs'} · ${week.km.toFixed(1)} km. Bests, splits and your monthly Wrapped.`
              : 'Totals, personal bests and your monthly Wrapped to share.'}
          </Muted>
        </View>
        <Text style={s.chev}>›</Text>
      </Pressable>
      <Card>
        <Title>🏃 Run rooms</Title>
        <Muted>
          Pick a time and a distance, invite friends with a code, and run together. Add a deposit if you want extra motivation, or join free.
        </Muted>

        {rooms === null && <ActivityIndicator style={{ marginTop: 12 }} color={colors.brand} />}

        {rooms !== null && !name && (
          <View style={{ marginTop: 12 }}>
            <Text style={s.label}>Your name in rooms</Text>
            <TextInput style={s.input} value={nameInput} onChangeText={setNameInput} placeholder="e.g. Bhavya" maxLength={30} />
            <Button
              label="Save name"
              disabled={busy || nameInput.trim().length < 2}
              onPress={() => run(async () => setName((await setMyName(nameInput.trim())).name))}
            />
          </View>
        )}

        {rooms?.map((r) => (
          <Pressable key={r.id} style={s.row} onPress={() => open(r.id)} accessibilityRole="button">
            <View style={s.timeBadge}>
              <Text style={s.timeBadgeText}>{formatTime(r.startMin).replace(' ', '\n')}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.rName}>{r.name}</Text>
              <Muted>
                {r.distanceKm} km · {scheduleLabel(r.schedule)} · {r.memberCount} {r.memberCount === 1 ? 'runner' : 'runners'}
              </Muted>
              <Muted>
                {r.status === 'finished'
                  ? 'Finished'
                  : r.status === 'upcoming'
                    ? `Starts ${countdown(runStart(r.startDate, r.startMin), new Date())}`
                    : 'Running now'}
                {r.myDeposit ? ` · your deposit ${depositLabel(r.myDeposit)}/run` : ' · free'}
              </Muted>
              {r.myToday ? (
                <Text style={[s.today, r.myToday.state === 'done' && { color: '#16A34A' }]}>
                  Today: {BOARD_TEXT[r.myToday.state].icon} {r.window?.open && r.myToday.state === 'not-started' ? 'run window open now' : BOARD_TEXT[r.myToday.state].label}
                </Text>
              ) : null}
              {r.nudgedBy.length > 0 && r.myToday?.state !== 'done' ? (
                <Text style={s.today}>👋 {r.nudgedBy.join(', ')} nudged you</Text>
              ) : null}
              {r.myPoints > 0 && <Muted>{r.myPoints} points earned here</Muted>}
            </View>
            <Text style={s.chev}>›</Text>
          </Pressable>
        ))}
        {rooms !== null && rooms.length === 0 && !!name && mode === 'none' && (
          <Muted>{'\n'}No rooms yet. Create one for your morning run, or join a friend's.</Muted>
        )}

        {rooms !== null && !!name && mode === 'none' && (
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
            <View style={{ flex: 1 }}>
              <Button label="+ Create room" onPress={() => setMode('create')} />
            </View>
            <View style={{ flex: 1 }}>
              <Button kind="secondary" label="Join with code" onPress={() => setMode('join')} />
            </View>
          </View>
        )}
        {error && <Text style={s.error}>{error}</Text>}
        {remindersSupported && (rooms?.length ?? 0) > 0 && (
          <View style={s.remRow}>
            <View style={{ flex: 1 }}>
              <Text style={s.remTitle}>🔔 Run reminders</Text>
              <Muted>8 PM the evening before, and 30 minutes before each run.</Muted>
            </View>
            <Switch value={remindersOn} onValueChange={toggleReminders} />
          </View>
        )}
        {remindersSupported && (
          <View style={s.remRow}>
            <View style={{ flex: 1 }}>
              <Text style={s.remTitle}>🏃 Km alerts</Text>
              <Muted>A ding and your split at every km of a run, even with the screen locked.</Muted>
            </View>
            <Switch value={state.profile.kmAlerts} onValueChange={toggleKmAlerts} />
          </View>
        )}
      </Card>

      {mode === 'create' && (
        <Card>
          <Title>Create a run room</Title>

          <Text style={s.label}>1. Start time</Text>
          <View style={s.stepper}>
            <Pressable style={s.stepBtn} onPress={() => setStartMin((m) => stepTime(m, -START_STEP_MIN))} accessibilityLabel="15 minutes earlier">
              <Text style={s.stepBtnText}>−</Text>
            </Pressable>
            <Text style={s.bigTime}>{formatTime(startMin)}</Text>
            <Pressable style={s.stepBtn} onPress={() => setStartMin((m) => stepTime(m, START_STEP_MIN))} accessibilityLabel="15 minutes later">
              <Text style={s.stepBtnText}>+</Text>
            </Pressable>
          </View>
          <View style={s.wrap}>
            {QUICK_TIMES.map((t) => (
              <Chip key={t} label={formatTime(t)} selected={startMin === t} onPress={() => setStartMin(t)} />
            ))}
          </View>
          <Muted>
            Start your run any time from {formatTime(startMin)} to {formatTime(startMin + START_WINDOW_MIN)}.
          </Muted>

          <Text style={s.label}>2. Distance</Text>
          <View style={s.wrap}>
            {RUN_DISTANCES_KM.map((d) => (
              <Chip key={d} label={`${d} km`} selected={km === d} onPress={() => setKm(d)} />
            ))}
          </View>

          <Text style={s.label}>3. Days</Text>
          <View style={s.wrap}>
            {RUN_SCHEDULES.map((o) => (
              <Chip key={o.id} label={o.label} selected={schedule === o.id} onPress={() => setSchedule(o.id)} />
            ))}
          </View>
          <View style={s.wrap}>
            {RUN_WEEKS.map((w) => (
              <Chip key={w} label={`${w} ${w === 1 ? 'week' : 'weeks'}`} selected={weeks === w} onPress={() => setWeeks(w)} />
            ))}
          </View>
          <View style={s.wrap}>
            <Chip label="Start today" selected={startOffset === 0} onPress={() => setStartOffset(0)} />
            <Chip label="Start tomorrow" selected={startOffset === 1} onPress={() => setStartOffset(1)} />
          </View>
          {todayTooLate && <Text style={s.warn}>Today's {formatTime(startMin)} run has already passed, so it counts as missed. Start tomorrow instead?</Text>}

          <Text style={s.label}>4. Your deposit per run (optional)</Text>
          <View style={s.wrap}>
            {RUN_DEPOSITS.map((v) => (
              <Chip key={v} label={depositLabel(v)} selected={deposit === v} onPress={() => setDeposit(v)} />
            ))}
          </View>
          <Muted>
            Finish a run: that run's deposit comes back to you, plus points. Miss it: that run's deposit is kept by Streakr, never given to
            other runners. Free runners earn exactly the same points.
          </Muted>

          <Text style={s.label}>Room name (optional)</Text>
          <TextInput style={s.input} value={roomName} onChangeText={setRoomName} placeholder={autoName} maxLength={30} />

          <View style={s.summary}>
            <Text style={s.summaryText}>
              {runs} runs · {km * runs} km in total · up to {maxPoints(runs, weeks)} points
            </Text>
            <Text style={s.summaryText}>
              {deposit > 0 ? `Your commitment: ${depositLabel(deposit * runs)} (test mode)` : 'Free: no deposit'}
            </Text>
          </View>

          <Button label={busy ? 'Creating…' : 'Create room & get invite code'} disabled={busy || todayTooLate} onPress={create} />
          <Button kind="secondary" label="Cancel" onPress={() => setMode('none')} />
        </Card>
      )}

      {mode === 'join' && (
        <Card>
          <Title>Join a run room</Title>
          <Text style={s.label}>Invite code</Text>
          <TextInput
            style={[s.input, s.codeInput]}
            value={code}
            onChangeText={(t) => setCode(t.toUpperCase())}
            placeholder="ABC123"
            autoCapitalize="characters"
            maxLength={8}
          />
          <Text style={s.label}>Your deposit per run (optional)</Text>
          <View style={s.wrap}>
            {RUN_DEPOSITS.map((v) => (
              <Chip key={v} label={depositLabel(v)} selected={joinDeposit === v} onPress={() => setJoinDeposit(v)} />
            ))}
          </View>
          <Muted>Your deposit is yours alone: nobody else in the room sees it. You can change it until the room starts.</Muted>
          <Button
            label={busy ? 'Joining…' : 'Join room'}
            disabled={busy || code.replace(/[^A-Z0-9]/gi, '').length !== 6}
            onPress={join}
          />
          <Button kind="secondary" label="Cancel" onPress={() => setMode('none')} />
        </Card>
      )}
    </ScrollView>
  );
}

function StreakCard({ streak }: { streak: Streak }) {
  return (
    <Card>
      <View style={s.streakRow}>
        <View style={{ alignItems: 'center', minWidth: 74 }}>
          <Text style={s.streakNum}>{streak.current}</Text>
          <Text style={s.streakLbl}>run streak 🔥</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.remTitle}>
            Best {streak.best} · 🛡 {streak.shields} {streak.shields === 1 ? 'shield' : 'shields'}
          </Text>
          <Muted>
            {streak.comeback
              ? `Comeback: finish ${streak.comeback.runsLeft} more ${streak.comeback.runsLeft === 1 ? 'run' : 'runs'} in a row and your ${streak.comeback.restores}-run streak comes back.`
              : streak.nextBadge
                ? `${streak.nextBadge - streak.best} more to the ${streak.nextBadge}-run badge. Sick days don't break it; a full week earns a shield that saves one miss.`
                : 'All badges earned. Legend.'}
          </Muted>
          <View style={s.badges}>
            {[7, 30, 100].map((b) => (
              <Text key={b} style={[s.badge, streak.badges.includes(b) && s.badgeOn]}>
                {streak.badges.includes(b) ? '🏅' : '○'} {b}
              </Text>
            ))}
          </View>
        </View>
      </View>
    </Card>
  );
}

const s = StyleSheet.create({
  streakRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  statsLink: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginBottom: 12,
  },
  statsTitle: { fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 2 },
  streakNum: { fontSize: 40, fontWeight: '800', color: colors.brand },
  streakLbl: { fontSize: 12, fontWeight: '700', color: colors.muted },
  badges: { flexDirection: 'row', gap: 8, marginTop: 6 },
  badge: { fontSize: 13, fontWeight: '700', color: colors.muted, backgroundColor: '#F2F4F7', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  badgeOn: { color: colors.brand, backgroundColor: colors.brandSoft },
  remRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border },
  remTitle: { fontSize: 15, fontWeight: '700', color: colors.text },
  label: { fontSize: 14, fontWeight: '700', color: colors.text, marginTop: 14, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 10, fontSize: 16, color: colors.text },
  codeInput: { fontSize: 22, letterSpacing: 4, fontWeight: '700', textAlign: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  timeBadge: { width: 58, height: 58, borderRadius: 14, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  timeBadgeText: { color: colors.brand, fontWeight: '800', fontSize: 13, textAlign: 'center' },
  rName: { fontSize: 16, fontWeight: '700', color: colors.text },
  today: { fontSize: 13, fontWeight: '700', color: colors.brand, marginTop: 2 },
  chev: { fontSize: 24, color: colors.muted },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18, marginVertical: 6 },
  stepBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  stepBtnText: { fontSize: 26, fontWeight: '800', color: colors.brand },
  bigTime: { fontSize: 34, fontWeight: '800', color: colors.text, minWidth: 150, textAlign: 'center' },
  summary: { backgroundColor: colors.bg, borderRadius: 12, padding: 12, marginTop: 14 },
  summaryText: { fontSize: 14, fontWeight: '600', color: colors.text, lineHeight: 21 },
  warn: { color: colors.warn, marginTop: 6, fontWeight: '600' },
  error: { color: colors.danger, marginTop: 10 },
});
