// One group challenge: invite code, status and live leaderboard.
import * as Clipboard from 'expo-clipboard';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, RefreshControl, ScrollView, Share, StyleSheet, Text, View } from 'react-native';
import { Button, Card, colors, confirm, Muted, Title } from '@/components/ui';
import { API_BASE } from '@/lib/account';
import { getGroup, inviteMessage, leaveGroup, statusLine, type GroupDetail } from '@/lib/groups';

const MEDALS = ['🥇', '🥈', '🥉'];
const appLink = () => (Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : API_BASE);

export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [g, setG] = useState<GroupDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setRefreshing(true);
    try {
      setG(await getGroup(id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRefreshing(false);
    }
  }, [id]);

  // Load now, then refresh the leaderboard every 30 seconds while open.
  useFocusEffect(
    useCallback(() => {
      load();
      const t = setInterval(load, 30_000);
      return () => clearInterval(t);
    }, [load]),
  );

  const share = async () => {
    if (!g) return;
    const message = inviteMessage(g, appLink());
    try {
      await Share.share({ message });
    } catch {
      await Clipboard.setStringAsync(message);
      setCopied(true);
    }
  };

  const copyCode = async () => {
    if (!g) return;
    await Clipboard.setStringAsync(g.code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const leave = () =>
    g &&
    confirm('Leave group?', `You will be removed from "${g.name}".`, 'Leave', async () => {
      try {
        await leaveGroup(g.id);
        router.back();
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    });

  const me = g?.leaderboard.find((r) => r.me);
  const leaderMax = Math.max(1, ...(g?.leaderboard.map((r) => r.total) ?? [1]));

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: 16 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}
    >
      <Stack.Screen options={{ title: g?.name ?? 'Group' }} />
      {error && (
        <Card>
          <Title>Could not load group</Title>
          <Muted>{error}</Muted>
        </Card>
      )}
      {g && (
        <>
          <Card>
            <Text style={s.title}>{g.name}</Text>
            <Muted>
              {statusLine(g)} · {g.goalSteps.toLocaleString('en-IN')} steps a day · {g.memberCount}{' '}
              {g.memberCount === 1 ? 'member' : 'members'}
            </Muted>
            {me && g.status !== 'upcoming' && (
              <View style={s.meRow}>
                <Big label="your rank" value={`#${me.rank}`} />
                <Big label="today" value={me.today.toLocaleString('en-IN')} />
                <Big label="goal days" value={`${me.daysMet}/${g.dayNumber}`} />
              </View>
            )}
          </Card>

          <Card>
            <Title>Invite friends</Title>
            <Text style={s.code} onPress={copyCode}>
              {g.code}
            </Text>
            <Muted>{copied ? 'Copied ✓' : 'Tap the code to copy. Friends open Streakr → Challenges → Join with code.'}</Muted>
            <Button label="Share invite" onPress={share} />
          </Card>

          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Title>Leaderboard</Title>
              <Muted>auto-updates</Muted>
            </View>
            {g.leaderboard.map((r) => (
              <View key={`${r.rank}-${r.name}`} style={[s.lRow, r.me && s.lMe]}>
                <Text style={s.lRank}>{MEDALS[r.rank - 1] ?? `${r.rank}`}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={s.lName}>
                    {r.name}
                    {r.me ? ' (you)' : ''}
                  </Text>
                  <View style={s.barTrack}>
                    <View style={[s.barFill, { width: `${(r.total / leaderMax) * 100}%` }]} />
                  </View>
                  <Muted>
                    Today {r.today.toLocaleString('en-IN')} · Total {r.total.toLocaleString('en-IN')}
                  </Muted>
                </View>
                <View style={s.days}>
                  <Text style={s.daysVal}>{r.daysMet}</Text>
                  <Text style={s.daysLbl}>goal days</Text>
                </View>
              </View>
            ))}
            <Muted>
              Ranked by days the goal was hit, then total steps. Phone app steps update automatically; iPhone web users' steps update when
              their Shortcut runs.
            </Muted>
          </Card>

          <Button kind="secondary" label="Leave group" onPress={leave} />
        </>
      )}
    </ScrollView>
  );
}

function Big({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={s.bigVal}>{value}</Text>
      <Muted>{label}</Muted>
    </View>
  );
}

const s = StyleSheet.create({
  title: { fontSize: 22, fontWeight: '800', color: colors.text, marginBottom: 4 },
  meRow: { flexDirection: 'row', marginTop: 14 },
  bigVal: { fontSize: 22, fontWeight: '800', color: colors.text },
  code: { fontSize: 34, fontWeight: '800', letterSpacing: 6, color: colors.brand, textAlign: 'center', marginVertical: 8 },
  lRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 6, borderRadius: 12 },
  lMe: { backgroundColor: colors.brandSoft },
  lRank: { width: 34, fontSize: 20, fontWeight: '800', color: colors.muted, textAlign: 'center' },
  lName: { fontSize: 15, fontWeight: '700', color: colors.text },
  barTrack: { height: 6, backgroundColor: '#FFF7ED', borderRadius: 999, marginVertical: 4, overflow: 'hidden' },
  barFill: { height: 6, backgroundColor: colors.brand, borderRadius: 999 },
  days: { alignItems: 'center', marginLeft: 8, minWidth: 48 },
  daysVal: { fontSize: 18, fontWeight: '800', color: colors.text },
  daysLbl: { fontSize: 10, color: colors.muted },
});
