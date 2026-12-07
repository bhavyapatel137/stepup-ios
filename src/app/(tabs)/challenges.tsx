import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Card, Chip, colors, confirm, Muted, notify, TestModeBanner, Title } from '@/components/ui';
import { GroupsCard } from '@/components/GroupsCard';
import {
  canUseSickDay,
  challengeDates,
  dateKey,
  DAY_OPTIONS,
  GOAL_OPTIONS,
  isFinished,
  parseKey,
  POINTS_PER_DAY_MET,
  SICK_DAYS_PER_MONTH,
  STAKE_OPTIONS,
  WEEK_BONUS,
  type DayStatus,
} from '@/lib/rules';
import { isMovementCheckOn, movementSupported } from '@/lib/movement';
import { useStore } from '@/lib/store';

const statusStyle: Record<DayStatus, { bg: string; fg: string; label: string }> = {
  pending: { bg: '#FFF7ED', fg: colors.muted, label: '·' },
  met: { bg: colors.brand, fg: '#fff', label: '✓' },
  missed: { bg: '#FEE2E2', fg: colors.danger, label: '✕' },
  sick: { bg: colors.accentSoft, fg: colors.warn, label: 'S' },
};

export default function Challenges() {
  const { state, createChallenge, takeSickDay } = useStore();
  const [goal, setGoal] = useState<number>(8000);
  const [days, setDays] = useState<number>(5);
  const [stake, setStake] = useState<number>(0);
  const today = dateKey(new Date());

  const start = async () => {
    if (stake > 0 && movementSupported && !(await isMovementCheckOn())) {
      return notify('Staked challenges need the Movement check. Turn it on in Profile → Movement check, then start again.');
    }
    const msg =
      stake > 0
        ? `₹${stake} per day for ${days} days (₹${stake * days} total). Miss a day and that day's stake is forfeited. Test mode: no real money.`
        : `Free challenge for ${days} days.`;
    confirm('Start challenge?', msg, 'Start', () => createChallenge(goal, days, stake));
  };

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <GroupsCard />
      <TestModeBanner />
      <Card>
        <Title>🎯 Personal challenge (with optional stake)</Title>
        <Muted>Daily step goal</Muted>
        <View style={s.wrap}>
          {GOAL_OPTIONS.map((g) => (
            <Chip key={g} label={g.toLocaleString('en-IN')} selected={goal === g} onPress={() => setGoal(g)} />
          ))}
        </View>
        <Muted>Length</Muted>
        <View style={s.wrap}>
          {DAY_OPTIONS.map((d) => (
            <Chip key={d} label={`${d} days`} selected={days === d} onPress={() => setDays(d)} />
          ))}
        </View>
        <Muted>Stake per day (optional)</Muted>
        <View style={s.wrap}>
          {STAKE_OPTIONS.map((v) => (
            <Chip key={v} label={v === 0 ? 'Free' : `₹${v}`} selected={stake === v} onPress={() => setStake(v)} />
          ))}
        </View>
        <Muted>
          Hit the goal: stake back + {POINTS_PER_DAY_MET} points a day, +{WEEK_BONUS} bonus for finishing every day. Points are the same
          whether you stake or not. {SICK_DAYS_PER_MONTH} sick days a month.
        </Muted>
        <Button label="Start challenge" onPress={start} />
      </Card>

      {state.challenges.map((c) => {
        const done = isFinished(c);
        const sickOk = canUseSickDay(state.challenges, c, today, today);
        return (
          <Card key={c.id}>
            <Title>
              {c.goalSteps.toLocaleString('en-IN')} steps × {c.days} days {done ? '· finished' : ''}
            </Title>
            <Muted>{c.stakePerDay ? `₹${c.stakePerDay}/day stake (test)` : 'Free'}</Muted>
            <View style={[s.wrap, { marginTop: 10 }]}>
              {challengeDates(c).map((d) => {
                const st = statusStyle[c.days_status[d]];
                return (
                  <View key={d} style={s.dayBox}>
                    <View style={[s.dot, { backgroundColor: st.bg }, d === today && s.todayDot]}>
                      <Text style={{ color: st.fg, fontWeight: '700' }}>{st.label}</Text>
                    </View>
                    <Text style={s.dayLbl}>{parseKey(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</Text>
                  </View>
                );
              })}
            </View>
            {sickOk && (
              <Button
                kind="secondary"
                label="Use a sick day for today"
                onPress={() => {
                  const err = takeSickDay(c.id);
                  if (err) notify(err);
                }}
              />
            )}
          </Card>
        );
      })}
      {state.challenges.length === 0 && <Muted>No challenges yet. Start one above.</Muted>}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 6, marginBottom: 4 },
  dayBox: { alignItems: 'center', marginRight: 10, marginBottom: 6 },
  dot: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  todayDot: { borderWidth: 2, borderColor: colors.brand },
  dayLbl: { fontSize: 11, color: colors.muted, marginTop: 4 },
});
