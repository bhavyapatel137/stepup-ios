// Gym / workout mode: live timer, live steps and live calories, with history.
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { RouteTrail } from '@/components/RouteTrail';
import { SplitList } from '@/components/SplitList';
import { Button, Card, colors, confirm, Muted, notify, SectionTitle, Title } from '@/components/ui';
import { formatPace, trackStats, VERDICT_TEXT, type GpsPoint } from '@/lib/gps';
import { readRoute, startRoute, stopRoute } from '@/lib/movement';
import { dateKey, formatDuration, GPS_WORKOUTS, workoutKcal, WORKOUT_TYPES, type WorkoutType } from '@/lib/rules';
import { targetProgress } from '@/lib/runRooms';
import { kmSplits, mmss, runShareText } from '@/lib/runStats';
import { appLink, shareOnWhatsApp, shareText } from '@/lib/share';
import { activeSeconds, useStore, type ActiveWorkout, type RoomRun, type SendOutcome } from '@/lib/store';
import { useLiveSteps } from '@/lib/useLiveSteps';

export default function WorkoutScreen() {
  const { state } = useStore();
  return state.activeWorkout ? <Running w={state.activeWorkout} /> : <Picker />;
}

function Picker() {
  const { state, startWorkout, deleteWorkout } = useStore();
  const [type, setType] = useState<WorkoutType>('gym');
  const [openId, setOpenId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const today = dateKey(new Date());
  const weekAgo = Date.now() - 7 * 86400000;
  const week = state.workouts.filter((w) => Date.parse(w.start) >= weekAgo);
  const weekMin = Math.round(week.reduce((s, w) => s + w.activeSec, 0) / 60);
  const weekKcal = week.reduce((s, w) => s + w.kcal, 0);

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16, paddingTop: 10 }}>
      <SectionTitle>Workout</SectionTitle>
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
        <Button
          label="▶  Start"
          onPress={async () => {
            if (GPS_WORKOUTS.includes(type)) {
              const err = await startRoute({ kmAlerts: state.profile.kmAlerts && type !== 'cycling' });
              if (err) notify(`${err}

The workout will run without GPS.`);
            }
            startWorkout(type);
          }}
        />
        <Muted>
          {GPS_WORKOUTS.includes(type)
            ? 'GPS records your route, distance and pace, and checks the steps match real movement. '
            : 'Keep your phone in your pocket for steps. '}
          Calories are estimated from the activity, time and your weight (set in Profile: {state.profile.weightKg} kg).
        </Muted>
      </Card>

      <View style={s.statsRow}>
        <Mini value={String(week.length)} label="workouts (7 d)" />
        <Mini value={`${weekMin}`} label="minutes (7 d)" />
        <Mini value={`${weekKcal}`} label="kcal (7 d)" />
      </View>
      <Pressable style={s.statsLink} onPress={() => router.push('/stats')} accessibilityRole="button">
        <Text style={s.statsLinkText}>📈 Running stats, personal bests and Wrapped</Text>
        <Text style={s.statsLinkText}>›</Text>
      </Pressable>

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
          const hasKm = (w.distanceM ?? 0) >= 200;
          const isOpen = openId === w.id;
          const toggle = () => {
            setOpenId(isOpen ? null : w.id);
            setCopied(false);
          };
          const share = (how: typeof shareText) => how(runShareText(w, appLink())).then((r) => setCopied(r === 'copied'));
          return (
            <View key={w.id}>
              <Pressable
                style={s.hRow}
                onPress={hasKm ? toggle : undefined}
                onLongPress={() => confirm('Delete workout?', `${t?.label} · ${when}`, 'Delete', () => deleteWorkout(w.id))}
              >
                {w.route && w.route.length > 1 ? (
                  <View style={{ marginRight: 10 }}>
                    <RouteTrail route={w.route} size={48} dots={false} />
                  </View>
                ) : (
                  <Text style={{ fontSize: 22, marginRight: 10 }}>{t?.emoji}</Text>
                )}
                <View style={{ flex: 1 }}>
                  <Text style={s.hTitle}>{t?.label}</Text>
                  <Muted>
                    {when} · {formatDuration(w.activeSec)} · {w.steps.toLocaleString('en-IN')} steps
                    {w.distanceM !== undefined ? ` · ${(w.distanceM / 1000).toFixed(2)} km` : ''}
                  </Muted>
                  {w.verdict && w.verdict !== 'no-gps' && (
                    <Text style={[s.verdict, { color: w.verdict === 'ok' ? '#16A34A' : colors.danger }]}>
                      {w.verdict === 'ok' ? '✓ ' : '⚠ '}
                      {VERDICT_TEXT[w.verdict]}
                    </Text>
                  )}
                </View>
                <Text style={s.hKcal}>{w.kcal} kcal</Text>
              </Pressable>
              {isOpen && (
                <View style={s.hMore}>
                  <Muted>
                    {formatPace(w.distanceM ?? 0, w.activeSec)} /km average
                    {w.maxKmh ? ` · top ${w.maxKmh.toFixed(1)} km/h` : ''}
                  </Muted>
                  {w.splits?.length ? (
                    <SplitList splits={w.splits} />
                  ) : (
                    <Muted>{w.type === 'cycling' ? 'No km splits for rides.' : 'Splits are saved for runs from this version on.'}</Muted>
                  )}
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Button label="WhatsApp" onPress={() => share(shareOnWhatsApp)} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button kind="secondary" label="Share" onPress={() => share(shareText)} />
                    </View>
                  </View>
                  {copied && <Muted>Copied. Paste it into any chat.</Muted>}
                </View>
              )}
            </View>
          );
        })}
        {state.workouts.length > 0 && <Muted>Tap a GPS workout for splits and sharing. Long-press to delete.</Muted>}
      </Card>
    </ScrollView>
  );
}

function Running({ w }: { w: ActiveWorkout }) {
  useScreenOn();
  const { state, pauseWorkout, resumeWorkout, finishWorkout, discardWorkout, sendRoomRun } = useStore();
  const [now, setNow] = useState(Date.now());
  const live = useLiveSteps(true);
  // Live steps counted from when this screen opened (or the workout started).
  const liveStart = useRef<number | null>(null);
  if (liveStart.current === null) liveStart.current = live;
  // Steps taken while paused are not counted.
  const pausedSteps = useRef(0);
  const pausedAtLive = useRef<number | null>(null);
  const [saving, setSaving] = useState(false);
  const gpsOn = GPS_WORKOUTS.includes(w.type);
  const [route, setRoute] = useState<GpsPoint[]>([]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!gpsOn) return;
    const read = () => readRoute().then(setRoute).catch(() => {});
    read();
    const t = setInterval(read, 2000);
    return () => clearInterval(t);
  }, [gpsOn]);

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

  const stats = trackStats(route);
  const last = route[route.length - 1];
  const gpsFresh = last && now - last.t < 15_000;
  const trail = route.filter((p) => (p.acc ?? 0) <= 50).map((p) => [p.lat, p.lon] as [number, number]);

  const room = w.room;
  const reached = room ? stats.distanceM >= room.km * 1000 : false;
  const showSplits = gpsOn && w.type !== 'cycling';
  const split = showSplits ? kmSplits(route) : null;

  const save = async () => {
    setSaving(true);
    const finalRoute = gpsOn ? await stopRoute().catch(() => route) : undefined;
    const done = await finishWorkout(steps, finalRoute); // the saved workout appears at the top of History
    setSaving(false);
    if (room && done?.upload) {
      // A room run: the server measures the route and decides. Show the answer, then the room.
      const out = await sendRoomRun(done.upload);
      notify(outcomeText(out, room));
      // Back to the room the run was started from (not a second copy of it on top).
      router.dismissTo({ pathname: '/room/[id]', params: { id: room.id } });
    }
  };

  const finish = () =>
    room && !reached
      ? confirm(
          'Finish before the distance?',
          `You've covered ${(stats.distanceM / 1000).toFixed(2)} of ${room.km} km by GPS. A shorter run won't count for the room.`,
          'Finish anyway',
          save,
        )
      : save();

  const discard = () =>
    confirm('Discard workout?', 'This workout will not be saved.', 'Discard', () => {
      if (gpsOn) stopRoute().catch(() => {});
      discardWorkout();
    });

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <Card style={{ alignItems: 'center', paddingVertical: 28 }}>
        <Text style={{ fontSize: 40 }}>{t?.emoji}</Text>
        <Text style={s.runType}>{t?.label}</Text>
        <Text style={[s.timer, paused && { color: colors.muted }]}>{formatDuration(secs)}</Text>
        <Text style={[s.state, { color: paused ? colors.warn : colors.brand }]}>{paused ? '⏸ Paused' : '● Recording'}</Text>
        <View style={s.row}>
          <Big value={kcal.toLocaleString('en-IN')} label="kcal (est.)" color={colors.warn} />
          <Big value={Platform.OS === 'web' ? '—' : steps.toLocaleString('en-IN')} label="steps (live)" color={colors.text} />
        </View>
        {gpsOn && (
          <View style={[s.row, { marginTop: 14 }]}>
            <Big value={(stats.distanceM / 1000).toFixed(2)} label="km (GPS)" color={colors.brand} />
            <Big
              value={w.type === 'cycling' ? stats.avgKmh.toFixed(1) : formatPace(stats.distanceM, stats.durationSec)}
              label={w.type === 'cycling' ? 'avg km/h' : 'pace /km'}
              color={colors.text}
            />
          </View>
        )}
      </Card>

      {room && (
        <Card>
          <View style={s.gpsHead}>
            <Title>{room.name}</Title>
            <Text style={[s.gpsBadge, { color: reached ? '#16A34A' : colors.brand }]}>
              {reached ? '✓ Distance done' : `${Math.max(0, room.km - stats.distanceM / 1000).toFixed(2)} km to go`}
            </Text>
          </View>
          <View style={s.bar}>
            <View style={[s.barFill, { width: `${Math.round(targetProgress(stats.distanceM, room.km) * 100)}%` }, reached && { backgroundColor: '#16A34A' }]} />
          </View>
          <Muted>
            {reached
              ? 'Target reached. Tap Finish and the server checks your run.'
              : `Room run: ${room.km} km at 3:00 to 20:00 min/km. Keep the phone with you; the GPS route is checked when you finish.`}
          </Muted>
        </Card>
      )}

      {split && (
        <Card>
          <View style={s.gpsHead}>
            <Title>Km splits</Title>
            {Platform.OS !== 'web' && state.profile.kmAlerts && <Text style={[s.gpsBadge, { color: colors.muted }]}>🔔 alert every km</Text>}
          </View>
          <SplitList splits={split.splits} current={{ m: split.currentM, sec: split.currentSec }} />
          {split.splits.length > 0 && (
            <Muted>
              Last km {mmss(split.splits[split.splits.length - 1])}. Fastest {mmss(Math.min(...split.splits))}.
            </Muted>
          )}
        </Card>
      )}

      {gpsOn && (
        <Card style={{ alignItems: 'center' }}>
          <View style={s.gpsHead}>
            <Title>Your footsteps</Title>
            <Text style={[s.gpsBadge, { color: gpsFresh ? '#16A34A' : colors.muted }]}>
              ● {gpsFresh ? `GPS ±${Math.round(last.acc ?? 0)} m` : route.length ? 'GPS weak' : 'Finding GPS…'}
            </Text>
          </View>
          <RouteTrail route={trail} size={260} />
          <Muted>
            Top speed {stats.maxKmh.toFixed(1)} km/h. Steps are checked against GPS distance and speed when you finish, so rides and
            phone shaking don't count.
          </Muted>
        </Card>
      )}

      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Button kind="secondary" label={paused ? '▶ Resume' : '⏸ Pause'} onPress={paused ? resumeWorkout : pauseWorkout} />
        </View>
        <View style={{ flex: 1 }}>
          <Button label={saving ? 'Saving…' : '■ Finish'} onPress={finish} disabled={saving} />
        </View>
      </View>
      <Pressable
        onPress={discard}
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

function outcomeText(out: SendOutcome, room: RoomRun): string {
  if (out.kind === 'queued') {
    return 'No connection right now. Your run is saved on this phone and will upload by itself. Open the room to retry.';
  }
  if (out.kind === 'refused') return out.error;
  const r = out.result;
  const facts = `${(r.distanceM / 1000).toFixed(2)} km in ${formatDuration(r.durationSec)}${r.paceSec ? ` (${formatPace(r.distanceM, r.durationSec)} /km)` : ''}`;
  if (r.ok) {
    return `✅ Run verified! ${facts}.\n\n${room.name}: your 10 points (and any deposit) are settled a few hours after the run window closes.`;
  }
  return `⚠ Not verified: ${r.reason}\n\n${facts}.${r.canRetry ? '\n\nThe run window is still open, so you can start again from the room.' : ''}`;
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
  statsRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  statsLink: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: colors.brandSoft,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 12,
  },
  statsLinkText: { fontSize: 14, fontWeight: '700', color: colors.brand },
  hMore: { paddingBottom: 12, gap: 8 },
  mini: { flex: 1, backgroundColor: colors.card, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: 12, alignItems: 'center' },
  miniVal: { fontSize: 18, fontWeight: '800', color: colors.text },
  miniLbl: { fontSize: 11, color: colors.muted, marginTop: 2, textAlign: 'center' },
  hRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderTopWidth: 1, borderTopColor: colors.border },
  hTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  hKcal: { fontSize: 15, fontWeight: '700', color: colors.warn },
  runType: { fontSize: 16, fontWeight: '700', color: colors.text, marginTop: 4 },
  timer: { fontSize: 64, fontWeight: '800', color: colors.text, fontVariant: ['tabular-nums'], marginVertical: 6 },
  state: { fontSize: 14, fontWeight: '700', marginBottom: 16 },
  row: { flexDirection: 'row', alignSelf: 'stretch' },
  bigVal: { fontSize: 28, fontWeight: '800' },
  verdict: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  gpsHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', alignSelf: 'stretch' },
  gpsBadge: { fontSize: 12, fontWeight: '600' },
  bar: { height: 10, borderRadius: 5, backgroundColor: colors.brandSoft, overflow: 'hidden', marginVertical: 10 },
  barFill: { height: 10, borderRadius: 5, backgroundColor: colors.brand },
});
