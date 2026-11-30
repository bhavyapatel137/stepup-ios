import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Card, colors, confirm, Muted, notify, TestModeBanner, Title } from '@/components/ui';
import { canRedeem, nextReward, REWARDS } from '@/lib/rules';
import { useStore } from '@/lib/store';

export default function Rewards() {
  const { state, points, redeem } = useStore();
  const next = nextReward(points);

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <TestModeBanner />
      <Card style={{ alignItems: 'center' }}>
        <Text style={s.big}>{points}</Text>
        <Muted>points</Muted>
        {next && (
          <>
            <View style={s.track}>
              <View style={[s.fill, { width: `${Math.min(100, (points / next.points) * 100)}%` }]} />
            </View>
            <Muted>
              {next.points - points} points to {next.title}
            </Muted>
          </>
        )}
      </Card>

      {REWARDS.map((r) => {
        const stock = state.stock[r.id] ?? 0;
        const check = canRedeem(points, r, stock);
        return (
          <Card key={r.id}>
            <Title>{r.title}</Title>
            <Muted>
              {r.points} points · {stock} left
            </Muted>
            <Button
              label={check.ok ? 'Redeem' : check.reason}
              disabled={!check.ok}
              onPress={() =>
                confirm('Redeem?', `${r.title} for ${r.points} points.`, 'Redeem', () => {
                  const err = redeem(r.id);
                  if (err) notify(err);
                })
              }
            />
          </Card>
        );
      })}

      {state.redemptions.length > 0 && (
        <Card>
          <Title>Your codes</Title>
          {state.redemptions.map((x) => (
            <View key={x.id} style={{ marginBottom: 8 }}>
              <Text style={s.code} selectable>
                {x.code}
              </Text>
              <Muted>
                {REWARDS.find((r) => r.id === x.rewardId)?.title} · {new Date(x.at).toLocaleDateString('en-IN')}
              </Muted>
            </View>
          ))}
        </Card>
      )}

      <Card>
        <Title>Points history</Title>
        {[...state.ledger].reverse().slice(0, 30).map((e) => (
          <View key={e.id} style={s.ledgerRow}>
            <Text style={{ color: colors.text, flex: 1 }}>{e.reason}</Text>
            <Text style={{ color: e.delta > 0 ? colors.brand : colors.danger, fontWeight: '700' }}>
              {e.delta > 0 ? '+' : ''}
              {e.delta}
            </Text>
          </View>
        ))}
        {state.ledger.length === 0 && <Muted>Finish a challenge day to earn your first points.</Muted>}
      </Card>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  big: { fontSize: 44, fontWeight: '800', color: colors.text },
  track: { height: 10, alignSelf: 'stretch', backgroundColor: colors.brandSoft, borderRadius: 999, marginVertical: 12, overflow: 'hidden' },
  fill: { height: 10, backgroundColor: colors.brand },
  code: { fontFamily: 'monospace', fontSize: 16, color: colors.text, fontWeight: '700' },
  ledgerRow: { flexDirection: 'row', paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: colors.border },
});
