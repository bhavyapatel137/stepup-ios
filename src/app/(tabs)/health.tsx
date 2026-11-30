// Health: heart rate, resting heart rate, blood oxygen (SpO₂) and sleep from a smartwatch/ring.
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Card, colors, Muted, Title } from '@/components/ui';
import { provider } from '@/lib/steps/provider';
import { formatSleep, restingHrLevel, sleepLevel, spo2Level, type Level, type Vitals } from '@/lib/vitals';

const toneColor: Record<Level['tone'], string> = { good: colors.brand, ok: colors.warn, warn: colors.danger };
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const dayTime = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? `today ${time(iso)}` : `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} ${time(iso)}`;
};

export default function Health() {
  const [v, setV] = useState<Vitals | null | undefined>(undefined); // undefined = loading, null = not supported
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setV(await provider.getVitals());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Load when opened, then refresh every minute while the tab is open.
  useFocusEffect(
    useCallback(() => {
      load();
      const t = setInterval(load, 60_000);
      return () => clearInterval(t);
    }, [load]),
  );

  const allowAccess = async () => {
    await provider.requestAccess();
    load();
  };

  const empty = v && !v.heartRate && !v.restingHr && !v.spo2 && !v.sleep;

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 16 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}
    >
      {v === null && (
        <Card>
          <Title>Health needs the phone app</Title>
          <Muted>
            Heart rate, blood oxygen and sleep are read from Apple Health or Health Connect, which websites can't access. They're
            available in the StepUp Android app (and the iPhone app once it's on TestFlight).
          </Muted>
        </Card>
      )}

      {empty && (
        <Card style={{ borderColor: colors.brand }}>
          <Title>No health data yet</Title>
          <Muted>
            Phones can't measure heart rate or oxygen by themselves. You need a smartwatch or ring (e.g. Samsung, Fitbit, Noise, boAt,
            Amazfit, Apple Watch) whose app syncs to {provider.name}.{'\n\n'}
            1. In your watch app, turn on sync to {provider.name}.{'\n'}2. Tap below and allow heart rate, oxygen and sleep.
          </Muted>
          <Button label={`Allow ${provider.name} access`} onPress={allowAccess} />
          <Button kind="secondary" label={`Open ${provider.name}`} onPress={() => provider.openSettings()} />
        </Card>
      )}

      {v && (
        <>
          <Card>
            <View style={s.head}>
              <Title>❤️ Heart rate</Title>
              {v.heartRate && <Muted>{dayTime(v.heartRate.latest.time)}</Muted>}
            </View>
            {v.heartRate ? (
              <>
                <Text style={s.big}>
                  {Math.round(v.heartRate.latest.value)} <Text style={s.unit}>bpm</Text>
                </Text>
                <View style={s.row}>
                  <Mini label="today min" value={`${v.heartRate.min}`} />
                  <Mini label="today avg" value={`${v.heartRate.avg}`} />
                  <Mini label="today max" value={`${v.heartRate.max}`} />
                </View>
              </>
            ) : (
              <Muted>No heart rate readings today.</Muted>
            )}
          </Card>

          <Card>
            <View style={s.head}>
              <Title>🫁 Blood oxygen (SpO₂)</Title>
              {v.spo2 && <Muted>{dayTime(v.spo2.latest.time)}</Muted>}
            </View>
            {v.spo2 ? (
              <>
                <Text style={s.big}>
                  {v.spo2.latest.value}
                  <Text style={s.unit}>%</Text>
                </Text>
                <LevelTag level={spo2Level(v.spo2.latest.value)} />
                <View style={s.row}>
                  <Mini label="24h lowest" value={`${v.spo2.min}%`} />
                  <Mini label="24h average" value={`${v.spo2.avg}%`} />
                  <Mini label="readings" value={`${v.spo2.count}`} />
                </View>
              </>
            ) : (
              <Muted>No oxygen readings in the last 24 hours. Many watches measure SpO₂ during sleep or when you start a reading.</Muted>
            )}
          </Card>

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Card style={{ flex: 1 }}>
              <Title>💤 Sleep</Title>
              {v.sleep ? (
                <>
                  <Text style={s.mid}>{formatSleep(v.sleep.minutes)}</Text>
                  <Muted>
                    {time(v.sleep.start)} → {time(v.sleep.end)}
                  </Muted>
                  <LevelTag level={sleepLevel(v.sleep.minutes)} />
                </>
              ) : (
                <Muted>No sleep recorded last night.</Muted>
              )}
            </Card>
            <Card style={{ flex: 1 }}>
              <Title>🫀 Resting HR</Title>
              {v.restingHr ? (
                <>
                  <Text style={s.mid}>
                    {Math.round(v.restingHr.value)} <Text style={s.unit}>bpm</Text>
                  </Text>
                  <Muted>{dayTime(v.restingHr.time)}</Muted>
                  <LevelTag level={restingHrLevel(v.restingHr.value)} />
                </>
              ) : (
                <Muted>No resting heart rate this week.</Muted>
              )}
            </Card>
          </View>

          <Muted>
            From {v.source}. Updates every minute while this tab is open; pull down to refresh.{'\n'}
            StepUp is not a medical device. These figures are for general wellness only. If you feel unwell or a reading worries you,
            consult a doctor.
          </Muted>
        </>
      )}

      {error && (
        <Card>
          <Title>Could not read health data</Title>
          <Muted>{error}</Muted>
        </Card>
      )}
    </ScrollView>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={s.miniVal}>{value}</Text>
      <Muted>{label}</Muted>
    </View>
  );
}

function LevelTag({ level }: { level: Level }) {
  return <Text style={[s.tag, { color: toneColor[level.tone] }]}>● {level.label}</Text>;
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  big: { fontSize: 46, fontWeight: '800', color: colors.text },
  mid: { fontSize: 26, fontWeight: '800', color: colors.text, marginVertical: 2 },
  unit: { fontSize: 16, fontWeight: '600', color: colors.muted },
  row: { flexDirection: 'row', marginTop: 10 },
  miniVal: { fontSize: 18, fontWeight: '700', color: colors.text },
  tag: { fontSize: 13, fontWeight: '600', marginTop: 4 },
});
