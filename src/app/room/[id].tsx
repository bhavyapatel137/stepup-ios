// One run room: next run countdown, your deposit, invite code, runners and the run calendar.
import * as Clipboard from 'expo-clipboard';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Chip, colors, confirm, Muted, notify, TestModeBanner, Title } from '@/components/ui';
import { API_BASE } from '@/lib/account';
import { getRoom, leaveRoom, setRoomDeposit, type RoomDetail } from '@/lib/rooms';
import { startRoute } from '@/lib/movement';
import { dateKey, parseKey } from '@/lib/rules';
import { useStore } from '@/lib/store';
import { countdown, depositLabel, formatTime, maxPoints, nextRun, RUN_DEPOSITS, scheduleLabel, START_WINDOW_MIN } from '@/lib/runRooms';

const appLink = () => (Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : API_BASE);

function inviteText(r: RoomDetail, link: string): string {
  return (
    `Run with me on Streakr 🏃 "${r.name}": ${r.distanceKm} km at ${formatTime(r.startMin)}, ${scheduleLabel(r.schedule)}.\n` +
    `Room code: ${r.code}\nJoin free, or add a deposit to keep yourself honest.\nApp: ${link}`
  );
}

export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [r, setR] = useState<RoomDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [editDeposit, setEditDeposit] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const { state, startWorkout } = useStore();

  const load = useCallback(async () => {
    if (!id) return;
    setRefreshing(true);
    try {
      setR(await getRoom(id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRefreshing(false);
    }
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      load();
      const t = setInterval(load, 60_000);
      return () => clearInterval(t);
    }, [load]),
  );
  // Keep the countdown ticking.
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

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
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // Starts a GPS run on the Workout screen (route, distance, pace and the anti-cheat check).
  const startRun = async () => {
    if (!state.activeWorkout) {
      const err = await startRoute();
      if (err) notify(`${err}\n\nThe run will be recorded without GPS.`);
      startWorkout('run');
    }
    router.navigate('/workout');
  };

  const leave = () =>
    r &&
    confirm('Leave run room?', `You will be removed from "${r.name}".`, 'Leave', async () => {
      try {
        await leaveRoom(r.id);
        router.back();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    });

  const next = r ? nextRun(r.runDates, r.startMin, now) : null;
  const today = dateKey(now);
  const runs = r?.runDates.length ?? 0;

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
      {r && (
        <>
          <Card>
            <Text style={s.title}>{r.name}</Text>
            <View style={s.facts}>
              <Fact value={formatTime(r.startMin)} label="start" />
              <Fact value={`${r.distanceKm} km`} label="distance" />
              <Fact value={scheduleLabel(r.schedule)} label={`${r.weeks} ${r.weeks === 1 ? 'week' : 'weeks'}`} />
            </View>
            <View style={[s.next, next?.open && { backgroundColor: colors.brand }]}>
              {next ? (
                <>
                  <Text style={[s.nextLbl, next.open && { color: '#fff' }]}>
                    {next.open ? 'Run window open now' : 'Next run'}
                  </Text>
                  <Text style={[s.nextVal, next.open && { color: '#fff' }]}>
                    {next.open
                      ? `Start before ${formatTime(r.startMin + START_WINDOW_MIN)}`
                      : `${next.day === today ? 'Today' : parseKey(next.day).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}, ${formatTime(r.startMin)}`}
                  </Text>
                  {!next.open && <Text style={s.nextSub}>{countdown(next.start, now)}</Text>}
                </>
              ) : (
                <Text style={s.nextVal}>All runs done 🎉</Text>
              )}
            </View>
            {next?.open ? (
              <Button label={state.activeWorkout ? 'Go to my run' : `▶  Start ${r.distanceKm} km run`} onPress={startRun} />
            ) : (
              <Button label={next ? `Start opens at ${formatTime(r.startMin)}` : 'Room finished'} disabled onPress={() => {}} />
            )}
            <Muted>
              Your run is recorded with GPS on the Workout screen. Room runs are not settled yet, so no run is marked missed and no deposit
              is kept.
            </Muted>
          </Card>

          <Card>
            <Title>Your commitment</Title>
            <Text style={s.depositBig}>{r.myDeposit ? `${depositLabel(r.myDeposit)} per run` : 'Free: no deposit'}</Text>
            <Muted>
              {r.myDeposit
                ? `${depositLabel(r.myDeposit * runs)} over ${runs} runs. Finish a run and that run's deposit comes back to you. Miss it and that run's deposit is kept by Streakr; it never goes to other runners.`
                : 'You earn exactly the same points as runners with a deposit.'}
            </Muted>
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
            <Muted>{copied ? 'Copied ✓' : 'Tap the code to copy. Friends open Streakr → Run → Join with code.'}</Muted>
            <Button label="Share on WhatsApp / anywhere" onPress={share} />
          </Card>

          <Card>
            <Title>
              Runners ({r.memberCount})
            </Title>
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

          <Card>
            <Title>Run days</Title>
            <View style={s.wrap}>
              {r.runDates.map((d) => {
                const past = d < today;
                const isToday = d === today;
                return (
                  <View key={d} style={s.dayBox}>
                    <View style={[s.dot, past && s.dotPast, isToday && s.dotToday]}>
                      <Text style={[s.dotText, isToday && { color: '#fff' }]}>{parseKey(d).getDate()}</Text>
                    </View>
                    <Text style={s.dayLbl}>{parseKey(d).toLocaleDateString('en-IN', { weekday: 'short' })}</Text>
                  </View>
                );
              })}
            </View>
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
  depositBig: { fontSize: 22, fontWeight: '800', color: colors.text, marginBottom: 4 },
  code: { fontSize: 34, fontWeight: '800', letterSpacing: 6, color: colors.brand, textAlign: 'center', marginVertical: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
  mRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, paddingHorizontal: 6, borderRadius: 12 },
  mMe: { backgroundColor: colors.brandSoft },
  avatar: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontWeight: '800' },
  mName: { flex: 1, fontSize: 15, fontWeight: '600', color: colors.text },
  host: { fontSize: 12, fontWeight: '700', color: colors.brand, backgroundColor: colors.brandSoft, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  dayBox: { alignItems: 'center', marginRight: 10, marginBottom: 8 },
  dot: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F2F4F7' },
  dotPast: { opacity: 0.45 },
  dotToday: { backgroundColor: colors.brand },
  dotText: { fontWeight: '700', color: colors.text },
  dayLbl: { fontSize: 11, color: colors.muted, marginTop: 4 },
});
