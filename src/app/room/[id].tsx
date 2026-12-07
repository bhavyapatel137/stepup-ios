// One run room: Start (inside the run window), today's board, your results and points,
// your deposit, sick days, invite code, runners and the run calendar.
import * as Clipboard from 'expo-clipboard';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Chip, colors, confirm, Muted, notify, TestModeBanner, Title } from '@/components/ui';
import { API_BASE } from '@/lib/account';
import { formatPace } from '@/lib/gps';
import { getRoom, leaveRoom, nudgeRunner, setRoomDeposit, setSickDay, startRoomRun, type BoardRunner, type RoomDetail } from '@/lib/rooms';
import { startRoute, stopRoute } from '@/lib/movement';
import { dateKey, formatDuration, parseKey } from '@/lib/rules';
import { useStore } from '@/lib/store';
import {
  BOARD_TEXT,
  countdown,
  depositLabel,
  formatTime,
  maxPoints,
  RESULT_TEXT,
  RUN_DEPOSITS,
  scheduleLabel,
  START_WINDOW_MIN,
} from '@/lib/runRooms';

const appLink = () => (Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : API_BASE);
const GREEN = '#16A34A';
const shortDay = (d: string) => parseKey(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

function inviteText(r: RoomDetail, link: string): string {
  return (
    `Run with me on Streakr 🏃 "${r.name}": ${r.distanceKm} km at ${formatTime(r.startMin)}, ${scheduleLabel(r.schedule)}.\n` +
    `Join free, or add a deposit to keep yourself honest.\n` +
    `Tap to join: ${link}/join/${r.code}\n(Room code ${r.code})`
  );
}

export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [r, setR] = useState<RoomDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [starting, setStarting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editDeposit, setEditDeposit] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const { state, startWorkout, retryRoomRuns, syncRoomPoints } = useStore();

  const load = useCallback(async () => {
    if (!id) return;
    setRefreshing(true);
    try {
      await retryRoomRuns(); // a run saved without signal goes up first, so the board is right
      setR(await getRoom(id));
      setError(null);
      syncRoomPoints();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRefreshing(false);
    }
  }, [id, retryRoomRuns, syncRoomPoints]);

  useFocusEffect(
    useCallback(() => {
      load();
      const t = setInterval(load, 60_000);
      return () => clearInterval(t);
    }, [load]),
  );
  // Keep the countdown and the window state ticking.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  const share = async () => {
    if (!r) return;
    const message = inviteText(r, appLink());
    try {
      await Share.share({ message });
    } catch {
      await Clipboard.setStringAsync(message);
      setCopied(true);
    }
  };

  // Straight into WhatsApp with the invite written; falls back to the share sheet.
  const whatsapp = async () => {
    if (!r) return;
    const url = `https://wa.me/?text=${encodeURIComponent(inviteText(r, appLink()))}`;
    try {
      await Linking.openURL(url);
    } catch {
      share();
    }
  };

  const nudge = async (m: BoardRunner) => {
    if (!r) return;
    try {
      setR(await nudgeRunner(r.id, m.id));
    } catch (e) {
      notify(e instanceof Error ? e.message : String(e));
    }
  };

  const copyCode = async () => {
    if (!r) return;
    await Clipboard.setStringAsync(r.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const changeDeposit = async (v: number) => {
    if (!r) return;
    try {
      setR(await setRoomDeposit(r.id, v));
      setEditDeposit(false);
    } catch (e) {
      fail(e);
    }
  };

  const myRunHere = state.activeWorkout?.room?.id === id;

  // Start: GPS first (a room run can't be checked without it), then the server checks the window by its clock.
  const startRun = async () => {
    if (!r) return;
    if (state.activeWorkout) {
      router.navigate('/workout');
      return;
    }
    setStarting(true);
    try {
      const err = await startRoute({ kmAlerts: state.profile.kmAlerts, targetKm: r.distanceKm });
      if (err) {
        notify(`${err}\n\nA room run is checked by GPS, so it needs location to start.`);
        return;
      }
      try {
        const st = await startRoomRun(r.id);
        startWorkout('run', { id: r.id, name: r.name, day: st.day, km: r.distanceKm });
        router.navigate('/workout');
      } catch (e) {
        await stopRoute().catch(() => {});
        notify(e instanceof Error ? e.message : String(e));
        load();
      }
    } finally {
      setStarting(false);
    }
  };

  const sick = (day: string, off = false) =>
    r &&
    confirm(
      off ? 'Remove sick day?' : 'Take a sick day?',
      off
        ? `You'll be expected to run on ${shortDay(day)}.`
        : `${shortDay(day)} won't count as a miss and any deposit for it comes back. No points for that day.\n\nYou have ${r.sickLeft} of 2 sick days left this month.`,
      off ? 'Remove' : 'Take sick day',
      async () => {
        try {
          setR(await setSickDay(r.id, day, off));
        } catch (e) {
          notify(e instanceof Error ? e.message : String(e));
        }
      },
    );

  const leave = () =>
    r &&
    confirm('Leave run room?', `You will be removed from "${r.name}".`, 'Leave', async () => {
      try {
        await leaveRoom(r.id);
        router.back();
      } catch (e) {
        fail(e);
      }
    });

  const today = dateKey(now);
  const runs = r?.runDates.length ?? 0;
  const win = r?.window ?? null;
  const opens = win ? new Date(win.opens) : null;
  const closes = win ? new Date(win.closes) : null;
  const open = !!(opens && closes && opens <= now && now < closes);
  const mine = r?.myToday ?? null;
  const pending = state.pendingRuns.filter((u) => u.roomId === id);
  const result = (d: string) => r?.myResults.find((x) => x.day === d);
  const isSick = (d: string) => !!r?.mySickDays.includes(d);
  // The sick-day button is for the next run that isn't done yet.
  const sickTarget = win && mine?.state !== 'done' && !isSick(win.day) && closes && now < closes ? win.day : null;
  const removableSick = r?.mySickDays.find((d) => r.window && d >= r.window.day && !(d === r.window.day && open)) ?? null;

  let startLabel: string;
  let canStart = false;
  if (myRunHere) {
    startLabel = 'Go to my run';
    canStart = true;
  } else if (mine?.state === 'done') startLabel = "✅ Today's run is done";
  else if (mine?.state === 'sick' && open) startLabel = '🤒 Sick day today';
  else if (!win) startLabel = 'Room finished';
  else if (open) {
    startLabel = state.activeWorkout ? 'Finish your current workout first' : `▶  Start ${r?.distanceKm} km run`;
    canStart = true;
  } else startLabel = `Start opens at ${formatTime(r?.startMin ?? 0)}`;

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 16 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}
    >
      <Stack.Screen options={{ title: r?.name ?? 'Run room' }} />
      {error && (
        <Card>
          <Title>Something went wrong</Title>
          <Muted>{error}</Muted>
        </Card>
      )}
      {pending.length > 0 && (
        <Card style={{ backgroundColor: colors.warnSoft }}>
          <Title>Run waiting to upload</Title>
          <Muted>
            Your run from {pending.map((u) => shortDay(u.day)).join(', ')} is saved on this phone. It uploads by itself when you have a
            connection, as long as it's within 6 hours of the run window.
          </Muted>
          <Button kind="secondary" label={refreshing ? 'Trying…' : 'Retry now'} disabled={refreshing} onPress={load} />
        </Card>
      )}
      {r && r.nudgedBy.length > 0 && mine?.state !== 'done' && mine?.state !== 'sick' && (
        <Card style={{ backgroundColor: colors.brandSoft }}>
          <Title>👋 {r.nudgedBy.join(', ')} nudged you</Title>
          <Muted>{open ? `The run window is open until ${formatTime(r.startMin + START_WINDOW_MIN)}. Go go go!` : "Today's run is waiting for you."}</Muted>
        </Card>
      )}
      {r && (
        <>
          <Card>
            <Text style={s.title}>{r.name}</Text>
            <View style={s.facts}>
              <Fact value={formatTime(r.startMin)} label="start" />
              <Fact value={`${r.distanceKm} km`} label="distance" />
              <Fact value={scheduleLabel(r.schedule)} label={`${r.weeks} ${r.weeks === 1 ? 'week' : 'weeks'}`} />
            </View>
            <View style={[s.next, open && mine?.state !== 'done' && { backgroundColor: colors.brand }]}>
              {win && opens ? (
                open && mine?.state !== 'done' ? (
                  <>
                    <Text style={[s.nextLbl, { color: '#fff' }]}>Run window open now</Text>
                    <Text style={[s.nextVal, { color: '#fff' }]}>Start before {formatTime(r.startMin + START_WINDOW_MIN)}</Text>
                  </>
                ) : (
                  <>
                    <Text style={s.nextLbl}>Next run</Text>
                    <Text style={s.nextVal}>
                      {win.day === today ? 'Today' : shortDay(win.day)}, {formatTime(r.startMin)}
                    </Text>
                    <Text style={s.nextSub}>{isSick(win.day) ? '🤒 Sick day' : countdown(opens, now)}</Text>
                  </>
                )
              ) : (
                <Text style={s.nextVal}>All runs done 🎉</Text>
              )}
            </View>
            <Button label={starting ? 'Starting…' : startLabel} disabled={!canStart || starting} onPress={startRun} />
            {mine?.state === 'retry' && mine.reason && (
              <Text style={s.warn}>
                ⚠ Last try not verified: {mine.reason}
                {open ? ' You can start again before the window closes.' : ''}
              </Text>
            )}
            {mine?.state === 'done' && mine.distanceM && mine.durationSec ? (
              <Text style={s.ok}>
                ✅ Verified: {(mine.distanceM / 1000).toFixed(2)} km in {formatDuration(mine.durationSec)} (
                {formatPace(mine.distanceM, mine.durationSec)} /km)
              </Text>
            ) : null}
            <Muted>
              Start opens at {formatTime(r.startMin)} and stays open for {START_WINDOW_MIN} minutes. Run at least {r.distanceKm} km at 3:00 to
              20:00 min/km with GPS on; the server checks the route when you finish.
            </Muted>
          </Card>

          {r.board && (
            <Card>
              <Title>Today · {shortDay(r.board.day)}</Title>
              {r.board.runners.map((m, i) => (
                <View key={`${i}-${m.name}`} style={[s.mRow, m.me && s.mMe]}>
                  <Text style={s.boardIcon}>{BOARD_TEXT[m.state].icon}</Text>
                  <Text style={s.mName}>
                    {m.name}
                    {m.me ? ' (you)' : ''}
                  </Text>
                  <Text style={[s.boardState, m.state === 'done' && { color: GREEN }]}>
                    {m.state === 'done' && m.minutes ? `${m.minutes} min` : BOARD_TEXT[m.state].label}
                  </Text>
                  {!m.me && (m.state === 'not-started' || m.state === 'retry') && closes && now < closes && (
                    <Pressable
                      onPress={() => nudge(m)}
                      disabled={m.nudged}
                      style={[s.nudge, m.nudged && { opacity: 0.5 }]}
                      accessibilityRole="button"
                      accessibilityLabel={`Nudge ${m.name}`}
                    >
                      <Text style={s.nudgeText}>{m.nudged ? 'Nudged ✓' : '👋 Nudge'}</Text>
                    </Pressable>
                  )}
                </View>
              ))}
              <Muted>A nudge shows up for them the next time they open Streakr. One per runner per day.</Muted>
            </Card>
          )}

          <Card>
            <Title>Your results</Title>
            <View style={s.facts}>
              <Fact value={String(r.myPoints)} label="points earned" />
              <Fact value={`${r.myResults.filter((x) => x.status === 'done').length}/${runs}`} label="runs done" />
              <Fact value={String(r.sickLeft)} label="sick days left" />
            </View>
            <View style={s.wrap}>
              {r.runDates.map((d) => {
                const res = result(d);
                const sickDay = !res && isSick(d);
                const bg = res
                  ? res.status === 'done'
                    ? GREEN
                    : res.status === 'sick'
                      ? colors.accent
                      : colors.danger
                  : d === today
                    ? colors.brand
                    : sickDay
                      ? colors.accentSoft
                      : '#F2F4F7';
                const light = !!res || (d === today && !sickDay);
                return (
                  <View key={d} style={s.dayBox}>
                    <View style={[s.dot, { backgroundColor: bg }]}>
                      <Text style={[s.dotText, light && { color: '#fff' }]}>
                        {res ? RESULT_TEXT[res.status].icon.replace('✅', '✓') : sickDay ? '🤒' : parseKey(d).getDate()}
                      </Text>
                    </View>
                    <Text style={s.dayLbl}>
                      {parseKey(d).toLocaleDateString('en-IN', { weekday: 'short' })} {parseKey(d).getDate()}
                    </Text>
                  </View>
                );
              })}
            </View>
            <Muted>
              ✓ done (10 points) · ✗ missed · 🤒 sick day. Every run in a week done or sick = +20 bonus
              {r.myBonusWeeks.length ? ` (earned ${r.myBonusWeeks.length}×)` : ''}. Points are added to Rewards once a run day settles,
              6 hours after its window opens.
            </Muted>
            {sickTarget && (
              <Button kind="secondary" label={`🤒 Can't run ${sickTarget === today ? 'today' : shortDay(sickTarget)}? Take a sick day`} disabled={r.sickLeft === 0} onPress={() => sick(sickTarget)} />
            )}
            {removableSick && <Button kind="secondary" label={`Remove sick day (${shortDay(removableSick)})`} onPress={() => sick(removableSick, true)} />}
            {r.sickLeft === 0 && <Muted>You've used both sick days for this month.</Muted>}
          </Card>

          <Card>
            <Title>Your commitment</Title>
            <Text style={s.depositBig}>{r.myDeposit ? `${depositLabel(r.myDeposit)} per run` : 'Free: no deposit'}</Text>
            <Muted>
              {r.myDeposit
                ? `${depositLabel(r.myDeposit * runs)} over ${runs} runs. Finish a run (or take a sick day) and that run's deposit comes back to you. Miss it and that run's deposit is kept by Streakr, at most 3 a week; it never goes to other runners.`
                : 'You earn exactly the same points as runners with a deposit.'}
            </Muted>
            {!!r.myDeposit && (r.myReturned > 0 || r.myKept > 0) && (
              <Muted>
                So far: {depositLabel(r.myReturned)} back to you, {depositLabel(r.myKept)} kept (test mode, no real money).
              </Muted>
            )}
            <Muted>Up to {maxPoints(runs, r.weeks)} points: 10 a run, +20 for every full week.</Muted>
            {r.status === 'upcoming' && !editDeposit && (
              <Button kind="secondary" label="Change my deposit" onPress={() => setEditDeposit(true)} />
            )}
            {editDeposit && (
              <View style={s.wrap}>
                {RUN_DEPOSITS.map((v) => (
                  <Chip key={v} label={depositLabel(v)} selected={r.myDeposit === v} onPress={() => changeDeposit(v)} />
                ))}
              </View>
            )}
            {r.status !== 'upcoming' && <Muted>Deposits are locked now that the room has started.</Muted>}
          </Card>
          <TestModeBanner />

          <Card>
            <Title>Invite runners</Title>
            <Text style={s.code} onPress={copyCode}>
              {r.code}
            </Text>
            <Muted>{copied ? 'Copied ✓' : 'Tap the code to copy. The invite link opens the room straight in Streakr (or in the browser).'}</Muted>
            <Button label="Invite on WhatsApp" onPress={whatsapp} />
            <Button kind="secondary" label="Share another way" onPress={share} />
          </Card>

          <Card>
            <Title>Runners ({r.memberCount})</Title>
            {r.members.map((m, i) => (
              <View key={`${i}-${m.name}`} style={[s.mRow, m.me && s.mMe]}>
                <View style={s.avatar}>
                  <Text style={s.avatarText}>{m.name.slice(0, 1).toUpperCase()}</Text>
                </View>
                <Text style={s.mName}>
                  {m.name}
                  {m.me ? ' (you)' : ''}
                </Text>
                {m.host && <Text style={s.host}>host</Text>}
              </View>
            ))}
          </Card>

          <Button kind="secondary" label="Leave room" onPress={leave} />
        </>
      )}
    </ScrollView>
  );
}

function Fact({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={s.factVal}>{value}</Text>
      <Muted>{label}</Muted>
    </View>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 22, fontWeight: '800', color: colors.text, marginBottom: 10 },
  facts: { flexDirection: 'row', marginBottom: 12 },
  factVal: { fontSize: 18, fontWeight: '800', color: colors.text },
  next: { backgroundColor: colors.brandSoft, borderRadius: 14, padding: 14, alignItems: 'center' },
  nextLbl: { fontSize: 13, fontWeight: '700', color: colors.brand },
  nextVal: { fontSize: 20, fontWeight: '800', color: colors.text, marginTop: 2 },
  nextSub: { fontSize: 14, color: colors.muted, marginTop: 2 },
  warn: { color: colors.danger, fontWeight: '600', marginTop: 8 },
  ok: { color: GREEN, fontWeight: '700', marginTop: 8 },
  depositBig: { fontSize: 22, fontWeight: '800', color: colors.text, marginBottom: 4 },
  code: { fontSize: 34, fontWeight: '800', letterSpacing: 6, color: colors.brand, textAlign: 'center', marginVertical: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
  mRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 12 },
  mMe: { backgroundColor: colors.brandSoft },
  boardIcon: { width: 28, fontSize: 18, textAlign: 'center' },
  boardState: { fontSize: 13, fontWeight: '600', color: colors.muted },
  nudge: { marginLeft: 8, backgroundColor: colors.brandSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  nudgeText: { fontSize: 12, fontWeight: '700', color: colors.brand },
  avatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '800' },
  mName: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  host: { fontSize: 12, fontWeight: '700', color: colors.brand, backgroundColor: colors.brandSoft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  dayBox: { alignItems: 'center', marginRight: 10, marginBottom: 8 },
  dot: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F2F4F7' },
  dotText: { fontWeight: '700', color: colors.text },
  dayLbl: { fontSize: 11, color: colors.muted, marginTop: 4 },
});
