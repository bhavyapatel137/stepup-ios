// Gym / workout mode: live timer, live steps and live calories, with history.
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Card, colors, confirm, Muted, Title } from '@/components/ui';
import { dateKey, formatDuration, workoutKcal, WORKOUT_TYPES, type WorkoutType } from '@/lib/rules';
import { activeSeconds, useStore, type ActiveWorkout } from '@/lib/store';
import { useLiveSteps } from '@/lib/useLiveSteps';

export default function WorkoutScreen() {
  const { state } = useStore();
  return state.activeWorkout ? <Running w={state.activeWorkout} /> : <Picker />;
}

function Picker() {
  const { state, startWorkout, deleteWorkout } = useStore();
  const [type, setType] = useState<WorkoutType>('gym');
  const today = dateKey(new Date());
  const weekAgo = Date.now() - 7 * 86400000;
  const week = state.workouts.filter((w) => Date.parse(w.start) >= weekAgo);
  const weekMin = Math.round(week.reduce((s, w) => s + w.activeSec, 0) / 60);
  const weekKcal = week.reduce((s, w) => s + w.kcal, 0);

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <Card>
        <Title>Start a workout</Title>
        <View style={s.grid}>
          {WORKOUT_TYPES.map((t) => (
            <Pressable
              key={t.id}
              onPress={() => setType(t.id)}
              style={[s.typeBox, type === t.id && s.typeOn]}
              accessibilityRole="button"
              accessibilityState={{ selected: type === t.id }}
            >
              <Text style={{ fontSize: 26 }}>{t.emoji}</Text>
              <Text style={[s.typeLbl, type === t.id && { color: '#fff' }]}>{t.label}</Text>
            </Pressable>
          ))}
        </View>
        <Button label="▶  Start" onPress={() => startWorkout(type)} />
        <Muted>
          Keep your phone in your pocket for steps (treadmill, walking). Calories are estimated from the activity, time and your weight
          (set in Profile: {state.profile.weightKg} kg).
        </Muted>
      </Card>

      <View style={s.statsRow}>
        <Mini value={String(week.length)} label="workouts (7 d)" />
        <Mini value={`${weekMin}`} label="minutes (7 d)" />
        <Mini value={`${weekKcal}`} label="kcal (7 d)" />
      </View>

      <Card>
        <Title>History</Title>
        {state.workouts.length === 0 && <Muted>No workouts yet.</Muted>}
        {state.workouts.slice(0, 30).map((w) => {
          const t = WORKOUT_TYPES.find((x) => x.id === w.type);
          const d = new Date(w.start);
          const when =
            dateKey(d) === today
              ? `Today ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`
              : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
          return (
            <Pressable
              key={w.id}
              style={s.hRow}
              onLongPress={() => confirm('Delete workout?', `${t?.label} · ${when}`, 'Delete', () => deleteWorkout(w.id))}
            >
              <Text style={{ fontSize: 22, marginRight: 10 }}>{t?.emoji}</Text>
              <View style={{ flex: 1 }}>
                <Text style={s.hTitle}>{t?.label}</Text>
                <Muted>
                  {when} · {formatDuration(w.activeSec)} · {w.steps.toLocaleString('en-IN')} steps
                </Muted>
              </View>
              <Text style={s.hKcal}>{w.kcal} kcal</Text>
            </Pressable>
          );
        })}
        {state.workouts.length > 0 && <Muted>Long-press a workout to delete it.</Muted>}
      </Card>
    </ScrollView>
  );
}

function Running({ w }: { w: ActiveWorkout }) {
  useScreenOn();
  const { state, pauseWorkout, resumeWorkout, finishWorkout, discardWorkout } = useStore();
  const [now, setNow] = useState(Date.now());
  const live = useLiveSteps(true);
  // Live steps counted from when this screen opened (or the workout started).
  const liveStart = useRef<number | null>(null);
  if (liveStart.current === null) liveStart.current = live;
  // Steps taken while paused are not counted.
  const pausedSteps = useRef(0);
  const pausedAtLive = useRef<number | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (w.pausedAt) pausedAtLive.current = live;
    else if (pausedAtLive.current !== null) {
      pausedSteps.current += live - pausedAtLive.current;
      pausedAtLive.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.pausedAt]);

  const t = WORKOUT_TYPES.find((x) => x.id === w.type);
  const secs = activeSeconds(w, now);
  const counted = w.pausedAt && pausedAtLive.current !== null ? pausedAtLive.current : live;
  const steps = Math.max(0, counted - (liveStart.current ?? 0) - pausedSteps.current);
  const kcal = workoutKcal(w.type, secs, state.profile.weightKg);
  const paused = !!w.pausedAt;

  const finish = async () => {
    setSaving(true);
    await finishWorkout(steps); // the saved workout appears at the top of History
    setSaving(false);
  };

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <Card style={{ alignItems: 'center', paddingVertical: 28 }}>
        <Text style={{ fontSize: 40 }}>{t?.emoji}</Text>
        <Text style={s.runType}>{t?.label}</Text>
        <Text style={[s.timer, paused && { color: colors.muted }]}>{formatDuration(secs)}</Text>
        <Text style={[s.state, { color: paused ? colors.warn : colors.brand }]}>{paused ? '⏸ Paused' : '● Recording'}</Text>
        <View style={s.row}>
          <Big value={kcal.toLocaleString('en-IN')} label="kcal (est.)" color="#B54708" />
          <Big value={Platform.OS === 'web' ? '—' : steps.toLocaleString('en-IN')} label="steps (live)" color={colors.text} />
        </View>
      </Card>

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button kind="secondary" label={paused ? '▶ Resume' : '⏸ Pause'} onPress={paused ? resumeWorkout : pauseWorkout} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label={saving ? 'Saving…' : '■ Finish'} onPress={finish} disabled={saving} />
        </View>
      </View>
      <Pressable
        onPress={() => confirm('Discard workout?', 'This workout will not be saved.', 'Discard', discardWorkout)}
        style={{ alignItems: 'center', padding: 16 }}
      >
        <Text style={{ color: colors.danger, fontWeight: '600' }}>Discard</Text>
      </Pressable>

      <Muted>
        {Platform.OS === 'web'
          ? 'In the web app the timer and calories work, but steps come from your Apple Shortcut, not live.'
          : 'The timer keeps running if you lock the phone or switch apps. When you finish, steps are checked against ' +
            'Health so steps taken in the background are counted too.'}
      </Muted>
    </ScrollView>
  );
}

/** Keep the screen on during a workout so the timer stays visible. Best effort: some browsers refuse. */
function useScreenOn() {
  useEffect(() => {
    let active = false;
    activateKeepAwakeAsync('workout')
      .then(() => {
        active = true;
      })
      .catch(() => {});
    return () => {
      if (active) deactivateKeepAwake('workout').catch(() => {});
    };
  }, []);
}

function Big({ value, label, color }: { value: string; label: string; color: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={[s.bigVal, { color }]}>{value}</Text>
      <Muted>{label}</Muted>
    </View>
  );
}

function Mini({ value, label }: { value: string; label: string }) {
  return (
    <View style={s.mini}>
      <Text style={s.miniVal}>{value}</Text>
      <Text style={s.miniLbl}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginTop: 4 },
  typeBox: {
    width: '23.5%',
    aspectRatio: 1,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
    padding: 4,
  },
  typeOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  typeLbl: { fontSize: 11, fontWeight: '600', color: colors.text, textAlign: 'center', marginTop: 4 },
  statsRow: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  mini: { flex: 1, backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 12, alignItems: 'center' },
  miniVal: { fontSize: 18, fontWeight: '800', color: colors.text },
  miniLbl: { fontSize: 11, color: colors.muted, marginTop: 2, textAlign: 'center' },
  hRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border },
  hTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  hKcal: { fontSize: 15, fontWeight: '700', color: '#B54708' },
  runType: { fontSize: 16, fontWeight: '700', color: colors.text, marginTop: 4 },
  timer: { fontSize: 64, fontWeight: '800', color: colors.text, fontVariant: ['tabular-nums'], marginVertical: 6 },
  state: { fontSize: 14, fontWeight: '700', marginBottom: 16 },
  row: { flexDirection: 'row', alignSelf: 'stretch' },
  bigVal: { fontSize: 28, fontWeight: '800' },
});
