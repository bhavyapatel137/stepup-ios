import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { InstallHint } from '@/components/InstallHint';
import { BrandHeader, Button, Card, colors, Muted, Title } from '@/components/ui';
import {
  addDays,
  bestDay,
  dateKey,
  dayCalories,
  estimateCalories,
  estimateDistanceKm,
  formatDuration,
  goalStreak,
  parseKey,
  verifiedSteps,
  WORKOUT_TYPES,
  type DaySteps,
} from '@/lib/rules';
import { provider } from '@/lib/steps/provider';
import type { Availability } from '@/lib/steps/types';
import { useStore } from '@/lib/store';
import { uploadDays } from '@/lib/sync';
import { useLiveSteps } from '@/lib/useLiveSteps';

const HISTORY_DAYS = 14;

export default function Today() {
  const { state, fetchDay, settlePastDays, markAccessAsked } = useStore();
  const [avail, setAvail] = useState<Availability | null>(null);
  const [days, setDays] = useState<DaySteps[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [, tick] = useState(0);

  const live = useLiveSteps(avail?.ok === true);
  const liveRef = useRef(live);
  liveRef.current = live;
  const base = useRef({ verified: 0, live: 0 });

  const today = days.length ? days[days.length - 1] : null;

  const load = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      const a = await provider.availability();
      setAvail(a);
      if (!a.ok) return;
      const todayKey = dateKey(new Date());
      const keys = Array.from({ length: HISTORY_DAYS }, (_, i) => addDays(todayKey, i - (HISTORY_DAYS - 1)));
      const result = await Promise.all(keys.map((k) => fetchDay(parseKey(k))));
      setDays(result);
      base.current = { verified: verifiedSteps(result[result.length - 1]), live: liveRef.current };
      setUpdatedAt(new Date());
      uploadDays(result);
      await settlePastDays();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRefreshing(false);
    }
  }, [fetchDay, settlePastDays]);

  const refreshToday = useCallback(async () => {
    try {
      const d = await fetchDay(new Date());
      setDays((prev) => {
        if (!prev.length || prev[prev.length - 1].date !== d.date) return prev;
        return [...prev.slice(0, -1), d];
      });
      base.current = { verified: verifiedSteps(d), live: liveRef.current };
      setUpdatedAt(new Date());
      uploadDays([d]);
    } catch {}
  }, [fetchDay]);

  useFocusEffect(
    useCallback(() => {
      load();
      const t = setInterval(() => {
        if (today && today.date !== dateKey(new Date())) load();
        else refreshToday();
      }, provider.refreshMs);
      return () => clearInterval(t);
    }, [load, refreshToday]),
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && load());
    let onVis: (() => void) | undefined;
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      onVis = () => document.visibilityState === 'visible' && load();
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      sub.remove();
      if (onVis) document.removeEventListener('visibilitychange', onVis);
    };
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(t);
  }, []);

  const askAccess = async () => {
    markAccessAsked();
    await provider.requestAccess();
    load();
  };

  const p = state.profile;
  const verified = today ? verifiedSteps(today) : 0;
  const shown = Math.max(verified, base.current.verified + Math.max(0, live - base.current.live));
  const isLive = Platform.OS !== 'web' && live > 0;
  const active = state.challenges.find((c) => c.days_status[dateKey(new Date())] === 'pending');
  const goal = active?.goalSteps ?? p.stepGoal;
  const pct = Math.min(1, shown / goal);
  const week = days.slice(-7);
  const max = Math.max(goal, ...week.map(verifiedSteps));

  const cal = dayCalories(today, p);
  const extraKcal = cal.measured ? 0 : estimateCalories(shown, p) - estimateCalories(verified, p);
  const todayKey = dateKey(new Date());
  const todaysWorkouts = state.workouts.filter((w) => dateKey(new Date(w.start)) === todayKey);
  const workoutKcal = todaysWorkouts.reduce((s, w) => s + w.kcal, 0);
  const workoutExtra = cal.measured
    ? 0
    : todaysWorkouts.reduce((s, w) => s + Math.max(0, w.kcal - estimateCalories(w.steps, p)), 0);
  const kcalTotal = cal.kcal + extraKcal + workoutExtra;
  const kcalPct = Math.min(1, kcalTotal / p.kcalGoal);

  const streak = goalStreak(days, p.stepGoal);
  const best = bestDay(days);
  const weekTotal = week.reduce((s, d) => s + verifiedSteps(d), 0);
  const secsAgo = updatedAt ? Math.round((Date.now() - updatedAt.getTime()) / 1000) : null;

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 16, paddingTop: 10 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={colors.brand} />}
    >
      <BrandHeader />
      <InstallHint />

      {avail && !avail.ok && (
        <Card>
          <Title>Step data not available</Title>
          <Muted>{avail.reason}</Muted>
          {avail.canFix && <Button label="Fix this" onPress={() => provider.openSettings()} />}
        </Card>
      )}

      {avail?.ok && (!state.accessAsked || (today && today.total === 0)) && (
        <Card>
          <Title>Connect {provider.name}</Title>
          <Muted>
            We read your steps and calories from {provider.name}, so phone and watch are counted once. Steps you type in by hand never
            count towards challenges.
          </Muted>
          <Button label={`Allow ${provider.name}`} onPress={askAccess} />
          {state.accessAsked && <Button kind="secondary" label="Open settings" onPress={() => provider.openSettings()} />}
        </Card>
      )}

      {state.activeWorkout && (
        <Card style={{ borderColor: colors.brand, backgroundColor: colors.brandSoft }}>
          <Title>Workout in progress</Title>
          <Button label="Open workout" onPress={() => router.push('/workout')} />
        </Card>
      )}

      <Card style={{ alignItems: 'center', paddingVertical: 24 }}>
        <View style={s.liveRow}>
          <View style={[s.liveDot, { backgroundColor: isLive ? colors.brand : colors.muted }]} />
          <Text style={s.liveText}>
            {isLive ? 'Live' : 'Auto-refresh'}
            {secsAgo !== null ? ` · updated ${secsAgo < 5 ? 'just now' : `${secsAgo}s ago`}` : ''}
          </Text>
        </View>
        <Text style={s.bigNum}>{shown.toLocaleString('en-IN')}</Text>
        <Muted>
          steps today · goal {goal.toLocaleString('en-IN')}
          {active ? ' (challenge)' : ''}
        </Muted>
        <View style={s.progressTrack}>
          <View style={[s.progressFill, { width: `${pct * 100}%` }]} />
        </View>
        <View style={s.statsRow}>
          <Stat label="km (est.)" value={estimateDistanceKm(shown, p).toFixed(2)} />
          <Stat label="verified" value={verified.toLocaleString('en-IN')} />
          <Stat label="to goal" value={Math.max(0, goal - shown).toLocaleString('en-IN')} />
        </View>
        {today && (today.manual > 0 || today.suspicious > 0) && (
          <Text style={s.warn}>
            Not counted: {today.manual.toLocaleString('en-IN')} typed-in steps, {today.suspicious.toLocaleString('en-IN')} steps at an
            impossible pace.
          </Text>
        )}
        {today?.gps && <GpsLine g={today.gps} />}
      </Card>

      <Card>
        <View style={s.headRow}>
          <Title>Calories</Title>
          <Text style={s.kcalBig}>
            {kcalTotal} <Text style={s.kcalGoal}>/ {p.kcalGoal} kcal</Text>
          </Text>
        </View>
        <View style={[s.progressTrack, { marginVertical: 8, backgroundColor: colors.accentSoft }]}>
          <View style={[s.progressFill, { width: `${kcalPct * 100}%`, backgroundColor: colors.accent }]} />
        </View>
        <Muted>
          {cal.measured
            ? `Active calories measured by ${provider.name}.`
            : 'Estimated from your steps, workouts, height and weight.'}
          {todaysWorkouts.length > 0 && ` Workouts today: ${todaysWorkouts.length} (about ${workoutKcal} kcal).`}
        </Muted>
      </Card>

      <View style={s.miniRow}>
        <MiniStat emoji="🔥" value={`${streak}`} label={streak === 1 ? 'day streak' : 'day streak'} />
        <MiniStat emoji="⭐" value={best ? verifiedSteps(best).toLocaleString('en-IN') : '0'} label="best (14 d)" />
        <MiniStat emoji="📅" value={weekTotal.toLocaleString('en-IN')} label="last 7 days" />
      </View>

      <Card>
        <View style={s.headRow}>
          <Title>Workouts</Title>
          <Text style={s.link} onPress={() => router.push('/workout')}>
            {state.activeWorkout ? 'Open ›' : 'Start ›'}
          </Text>
        </View>
        {todaysWorkouts.length === 0 ? (
          <Muted>Going to the gym? Start a workout to track time, steps and calories live.</Muted>
        ) : (
          todaysWorkouts.map((w) => {
            const t = WORKOUT_TYPES.find((x) => x.id === w.type);
            return (
              <View key={w.id} style={s.wRow}>
                <Text style={{ fontSize: 20, marginRight: 8 }}>{t?.emoji}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={s.wTitle}>{t?.label}</Text>
                  <Muted>
                    {formatDuration(w.activeSec)} · {w.steps.toLocaleString('en-IN')} steps
                  </Muted>
                </View>
                <Text style={s.wKcal}>{w.kcal} kcal</Text>
              </View>
            );
          })
        )}
      </Card>

      <Card>
        <Title>Last 7 days</Title>
        <View style={s.bars}>
          {week.map((d) => {
            const v = verifiedSteps(d);
            const h = max ? Math.max(4, (v / max) * 120) : 4;
            const hit = v >= goal;
            return (
              <View key={d.date} style={s.barCol}>
                <Text style={s.barVal}>{v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v}</Text>
                <View style={[s.bar, { height: h, backgroundColor: hit ? colors.brand : colors.brandMid, opacity: hit ? 1 : 0.4 }]} />
                <Text style={s.barLbl}>{parseKey(d.date).toLocaleDateString('en-IN', { weekday: 'narrow' })}</Text>
              </View>
            );
          })}
        </View>
        <Muted>
          {Platform.OS === 'web'
            ? 'Steps arrive when your Apple Shortcut runs; the app checks for new data every 30 seconds.'
            : 'Steps update live while the app is open and are re-checked against Health every 15 seconds.'}{' '}
          Only verified steps decide a challenge.
        </Muted>
      </Card>

      {error && (
        <Card>
          <Title>Could not read steps</Title>
          <Muted>{error}</Muted>
        </Card>
      )}
    </ScrollView>
  );
}

function GpsLine({ g }: { g: NonNullable<DaySteps['gps']> }) {
  const fmt = (n: number) => n.toLocaleString('en-IN');
  if (g.excluded === 0) {
    return <Text style={[s.gpsLine, { color: '#16A34A' }]}>📍 GPS check passed · {fmt(g.checked)} steps checked</Text>;
  }
  const parts = [
    g.vehicle > 0 && `${fmt(g.vehicle)} in a vehicle`,
    g.fakeGps > 0 && `${fmt(g.fakeGps)} with fake GPS`,
    g.stationary > 0 && `${fmt(g.stationary)} without moving (4,000 allowed)`,
  ].filter(Boolean);
  return (
    <Text style={[s.gpsLine, { color: colors.danger }]}>
      📍 GPS check removed {fmt(g.excluded)} steps: {parts.join(', ')}.
    </Text>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ alignItems: 'center', flex: 1 }}>
      <Text style={s.statVal}>{value}</Text>
      <Muted>{label}</Muted>
    </View>
  );
}

function MiniStat({ emoji, value, label }: { emoji: string; value: string; label: string }) {
  return (
    <View style={s.mini}>
      <Text style={{ fontSize: 20 }}>{emoji}</Text>
      <Text style={s.miniVal}>{value}</Text>
      <Text style={s.miniLbl}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  liveRow: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end' },
  liveDot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  liveText: { fontSize: 12, color: colors.muted },
  bigNum: { fontSize: 56, fontWeight: '800', color: colors.text, letterSpacing: -2 },
  progressTrack: { height: 12, alignSelf: 'stretch', backgroundColor: colors.brandSoft, borderRadius: 999, marginVertical: 14, overflow: 'hidden' },
  progressFill: { height: 12, backgroundColor: colors.brand, borderRadius: 999 },
  statsRow: { flexDirection: 'row', alignSelf: 'stretch' },
  statVal: { fontSize: 18, fontWeight: '700', color: colors.text },
  warn: { marginTop: 10, color: colors.warn, fontSize: 12, textAlign: 'center' },
  gpsLine: { marginTop: 10, fontSize: 12, fontWeight: '600', textAlign: 'center' },
  headRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  kcalBig: { fontSize: 22, fontWeight: '800', color: colors.text },
  kcalGoal: { fontSize: 13, fontWeight: '500', color: colors.muted },
  miniRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  mini: { flex: 1, backgroundColor: colors.card, borderRadius: 20, borderWidth: 1, borderColor: colors.border, padding: 14, alignItems: 'center', shadowColor: '#EA580C', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  miniVal: { fontSize: 20, fontWeight: '800', color: colors.text, marginTop: 4 },
  miniLbl: { fontSize: 11, color: colors.muted, marginTop: 2, textAlign: 'center' },
  link: { color: colors.brand, fontWeight: '700', fontSize: 15 },
  wRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border },
  wTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  wKcal: { fontSize: 15, fontWeight: '700', color: colors.warn },
  bars: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', height: 160, marginBottom: 8 },
  barCol: { alignItems: 'center', flex: 1 },
  bar: { width: 20, borderRadius: 8 },
  barVal: { fontSize: 10, color: colors.muted, marginBottom: 4 },
  barLbl: { fontSize: 12, color: colors.muted, marginTop: 4 },
});
