// Your running: totals for the week and month, personal bests, and a monthly (or yearly) Wrapped to share.
// Counts GPS-verified runs saved on this phone. Shares points only: never money, deposits or other runners.
import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Chip, colors, Muted, Title } from '@/components/ui';
import { listRooms } from '@/lib/rooms';
import {
  clockTime,
  hoursMinutes,
  inRange,
  mmss,
  personalBests,
  runTotals,
  weekStart,
  wrapped,
  wrappedText,
  type Best,
  type RunTotals,
  type WrapPeriod,
} from '@/lib/runStats';
import { appLink, shareOnWhatsApp, shareText } from '@/lib/share';
import { useStore } from '@/lib/store';

type Span = 'week' | 'month' | 'all';
const SPANS: { id: Span; label: string }[] = [
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'all', label: 'All' },
];

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export default function StatsScreen() {
  const { state } = useStore();
  const now = new Date();
  const [span, setSpan] = useState<Span>('week');
  const [bestStreak, setBestStreak] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    listRooms()
      .then((r) => setBestStreak(r.streak?.best ?? null))
      .catch(() => {});
  }, []);

  const totals = useMemo(() => {
    const ws = state.workouts;
    if (span === 'all') return runTotals(ws);
    const from = span === 'week' ? weekStart(now) : new Date(now.getFullYear(), now.getMonth(), 1);
    return runTotals(inRange(ws, from, new Date(now.getTime() + 86400000)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.workouts, span]);
  const bests = useMemo(() => personalBests(state.workouts), [state.workouts]);

  // Wrapped: this month, last month, or this year. In the first days of a month, last month is the one to share.
  const periods: { id: string; label: string; p: WrapPeriod }[] = useMemo(() => {
    const y = now.getFullYear();
    const m = now.getMonth();
    const last = m === 0 ? { year: y - 1, month: 11 } : { year: y, month: m - 1 };
    const name = (yy: number, mm: number) => new Date(yy, mm, 1).toLocaleDateString('en-IN', { month: 'short' });
    return [
      { id: 'this', label: name(y, m), p: { kind: 'month', year: y, month: m } },
      { id: 'last', label: name(last.year, last.month), p: { kind: 'month', ...last } },
      { id: 'year', label: String(y), p: { kind: 'year', year: y } },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [periodId, setPeriodId] = useState(now.getDate() <= 5 ? 'last' : 'this');
  const period = periods.find((x) => x.id === periodId) ?? periods[0];
  const wrap = useMemo(() => wrapped(state.workouts, state.ledger, period.p), [state.workouts, state.ledger, period]);
  const text = wrappedText(wrap, bestStreak, appLink());

  const done = (r: 'shared' | 'copied') => setCopied(r === 'copied');

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <Card>
        <View style={s.chips}>
          {SPANS.map((x) => (
            <Chip key={x.id} label={x.label} selected={span === x.id} onPress={() => setSpan(x.id)} />
          ))}
        </View>
        <TotalsRow t={totals} />
      </Card>

      <Card>
        <Title>🏅 Personal bests</Title>
        <BestRow label="Longest run" best={bests.longestKm} show={(v) => `${v.toFixed(2)} km`} />
        <BestRow label="Fastest km" best={bests.fastestKm} show={mmss} />
        <BestRow label="Fastest 5 km" best={bests.fastest5k} show={mmss} />
        <BestRow label="Best average pace (1 km+)" best={bests.bestPace} show={(v) => `${mmss(v)} /km`} />
        <BestRow label="Earliest start" best={bests.earliest} show={clockTime} />
        {!bests.longestKm && <Muted>Finish a GPS run and your bests show up here.</Muted>}
      </Card>

      <Card style={{ backgroundColor: colors.text, borderColor: colors.text }}>
        <View style={s.chips}>
          {periods.map((x) => (
            <Chip key={x.id} label={x.label} selected={periodId === x.id} onPress={() => setPeriodId(x.id)} />
          ))}
        </View>
        <Text style={s.wrapKicker}>YOUR {wrap.label.toUpperCase()} WRAPPED</Text>
        <Text style={s.wrapBig}>{wrap.totals.km.toFixed(1)} km</Text>
        <Text style={s.wrapSub}>
          {wrap.totals.runs} {wrap.totals.runs === 1 ? 'run' : 'runs'} · {hoursMinutes(wrap.totals.sec)}
          {wrap.totals.paceSec ? ` · ${mmss(wrap.totals.paceSec)} /km` : ''}
        </Text>
        <View style={s.wrapGrid}>
          <WrapTile label="Earliest start" value={wrap.bests.earliest ? clockTime(wrap.bests.earliest.value) : '–'} />
          <WrapTile label="Longest run" value={wrap.bests.longestKm ? `${wrap.bests.longestKm.value.toFixed(1)} km` : '–'} />
          <WrapTile label="Fastest km" value={wrap.bests.fastestKm ? mmss(wrap.bests.fastestKm.value) : '–'} />
          <WrapTile label="Best streak" value={bestStreak ? `${bestStreak} 🔥` : '–'} />
          <WrapTile label="Favourite day" value={wrap.favouriteDay ?? '–'} />
          <WrapTile label="Points earned" value={String(wrap.points)} />
        </View>
        {wrap.totals.runs === 0 ? (
          <Text style={s.wrapNote}>No GPS-verified runs in {wrap.label} yet.</Text>
        ) : (
          <>
            <Button label="Share on WhatsApp" onPress={() => shareOnWhatsApp(text).then(done)} />
            <Button kind="secondary" label="Share another way" onPress={() => shareText(text).then(done)} />
            {copied && <Text style={s.wrapNote}>Copied. Paste it into any chat.</Text>}
          </>
        )}
      </Card>

      <Muted>
        Stats count GPS-verified runs saved on this phone (your last 200 workouts). Best streak comes from your run rooms. Splits
        are saved for runs recorded from this version on.
      </Muted>
    </ScrollView>
  );
}

function TotalsRow({ t }: { t: RunTotals }) {
  return (
    <View style={s.totals}>
      <Tile value={String(t.runs)} label={t.runs === 1 ? 'run' : 'runs'} />
      <Tile value={t.km.toFixed(1)} label="km" />
      <Tile value={hoursMinutes(t.sec)} label="time" />
      <Tile value={t.paceSec ? mmss(t.paceSec) : '–'} label="avg /km" />
    </View>
  );
}

function Tile({ value, label }: { value: string; label: string }) {
  return (
    <View style={s.tile}>
      <Text style={s.tileVal} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={s.tileLbl}>{label}</Text>
    </View>
  );
}

function BestRow({ label, best, show }: { label: string; best: Best | null; show: (v: number) => string }) {
  if (!best) return null;
  return (
    <View style={s.bestRow}>
      <Text style={s.bestLbl}>{label}</Text>
      <Text style={s.bestVal}>{show(best.value)}</Text>
      <Text style={s.bestDate}>{shortDate(best.at)}</Text>
    </View>
  );
}

function WrapTile({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.wrapTile}>
      <Text style={s.wrapTileVal} numberOfLines={1} adjustsFontSizeToFit>
        {value}
      </Text>
      <Text style={s.wrapTileLbl}>{label}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  totals: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, backgroundColor: colors.brandSoft, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 6, alignItems: 'center' },
  tileVal: { fontSize: 18, fontWeight: '800', color: colors.text },
  tileLbl: { fontSize: 11, color: colors.muted, marginTop: 2 },
  bestRow: { flexDirection: 'row', alignItems: 'baseline', paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border },
  bestLbl: { flex: 1, fontSize: 14, color: colors.text },
  bestVal: { fontSize: 15, fontWeight: '800', color: colors.brand, marginRight: 10 },
  bestDate: { width: 52, textAlign: 'right', fontSize: 12, color: colors.muted },
  wrapKicker: { color: colors.brandMid, fontSize: 12, fontWeight: '800', letterSpacing: 1.2 },
  wrapBig: { color: '#fff', fontSize: 52, fontWeight: '900', marginTop: 4 },
  wrapSub: { color: '#E7E5E4', fontSize: 15, fontWeight: '600', marginBottom: 14 },
  wrapGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', marginBottom: 12 },
  wrapTile: { width: '48.5%', backgroundColor: '#292524', borderRadius: 14, padding: 12, marginBottom: 8 },
  wrapTileVal: { color: '#fff', fontSize: 20, fontWeight: '800' },
  wrapTileLbl: { color: '#A8A29E', fontSize: 12, marginTop: 2 },
  wrapNote: { color: '#E7E5E4', fontSize: 13, marginTop: 8, textAlign: 'center' },
});
