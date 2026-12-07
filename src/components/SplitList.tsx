// Km splits as rows with a bar: the longer the bar, the faster the km. The fastest km is green.
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '@/components/ui';
import { mmss } from '@/lib/runStats';

const GREEN = '#16A34A';

export function SplitList({ splits, current }: { splits: number[]; current?: { m: number; sec: number } }) {
  const fastest = Math.min(...splits);
  const slowest = Math.max(...splits);
  const width = (sec: number) => (slowest === fastest ? 100 : Math.round(45 + 55 * ((slowest - sec) / (slowest - fastest))));
  return (
    <View style={{ alignSelf: 'stretch' }}>
      {splits.map((sec, i) => {
        const best = splits.length > 1 && sec === fastest;
        return (
          <View key={i} style={s.row}>
            <Text style={s.km}>Km {i + 1}</Text>
            <View style={s.track}>
              <View style={[s.bar, { width: `${width(sec)}%` }, best && { backgroundColor: GREEN }]} />
            </View>
            <Text style={[s.time, best && { color: GREEN }]}>{mmss(sec)}</Text>
          </View>
        );
      })}
      {current && (
        <View style={s.row}>
          <Text style={[s.km, { color: colors.brand }]}>Km {splits.length + 1}</Text>
          <Text style={[s.now, { flex: 1 }]}>
            {(current.m / 1000).toFixed(2)} km so far
          </Text>
          <Text style={[s.time, { color: colors.brand }]}>{mmss(current.sec)}</Text>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 5, gap: 10 },
  km: { width: 46, fontSize: 13, fontWeight: '700', color: colors.text },
  track: { flex: 1, height: 10, borderRadius: 5, backgroundColor: colors.brandSoft, overflow: 'hidden' },
  bar: { height: 10, borderRadius: 5, backgroundColor: colors.brandMid },
  time: { width: 48, textAlign: 'right', fontSize: 14, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  now: { fontSize: 13, color: colors.muted },
});
