// Group challenges on the Challenges tab: your groups, create a group, join with a code.
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { getMe, setMyName } from '@/lib/account';
import { createGroup, joinGroup, listGroups, statusLine, type GroupSummary } from '@/lib/groups';
import { Button, Card, Chip, colors, Muted, Title } from './ui';

const GOALS = [5000, 8000, 10000, 12000];
const LENGTHS = [3, 5, 7, 14, 30];

export function GroupsCard() {
  const [name, setName] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [groups, setGroups] = useState<GroupSummary[] | null>(null);
  const [mode, setMode] = useState<'none' | 'create' | 'join'>('none');
  const [gName, setGName] = useState('');
  const [goal, setGoal] = useState(8000);
  const [days, setDays] = useState(7);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [me, list] = await Promise.all([getMe(), listGroups()]);
      setName(me.name);
      setGroups(list);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setGroups((g) => g ?? []);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const open = (id: string) => router.push({ pathname: '/group/[id]', params: { id } });

  return (
    <Card>
      <Title>👥 Group challenges</Title>
      <Muted>Walk with friends or colleagues. Same daily goal, live leaderboard. Free, no money involved.</Muted>

      {groups === null && <ActivityIndicator style={{ marginTop: 12 }} color={colors.brand} />}

      {groups !== null && !name && (
        <View style={{ marginTop: 12 }}>
          <Text style={s.label}>Your name on leaderboards</Text>
          <TextInput style={s.input} value={nameInput} onChangeText={setNameInput} placeholder="e.g. Jainil" maxLength={30} />
          <Button
            label="Save name"
            disabled={busy || nameInput.trim().length < 2}
            onPress={() => run(async () => setName((await setMyName(nameInput.trim())).name))}
          />
        </View>
      )}

      {groups?.map((g) => (
        <Pressable key={g.id} style={s.row} onPress={() => open(g.id)} accessibilityRole="button">
          <View style={{ flex: 1 }}>
            <Text style={s.gName}>{g.name}</Text>
            <Muted>
              {statusLine(g)} · {g.goalSteps.toLocaleString('en-IN')}/day · {g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}
            </Muted>
          </View>
          {g.myRank !== null && g.status !== 'upcoming' && (
            <View style={s.rank}>
              <Text style={s.rankText}>#{g.myRank}</Text>
            </View>
          )}
          <Text style={s.chev}>›</Text>
        </Pressable>
      ))}

      {groups !== null && !!name && mode === 'none' && (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}>
            <Button label="+ Create group" onPress={() => setMode('create')} />
          </View>
          <View style={{ flex: 1 }}>
            <Button kind="secondary" label="Join with code" onPress={() => setMode('join')} />
          </View>
        </View>
      )}

      {mode === 'create' && (
        <View style={s.form}>
          <Text style={s.label}>Group name</Text>
          <TextInput style={s.input} value={gName} onChangeText={setGName} placeholder="e.g. Office walkers" maxLength={30} />
          <Text style={s.label}>Daily step goal</Text>
          <View style={s.wrap}>
            {GOALS.map((v) => (
              <Chip key={v} label={v.toLocaleString('en-IN')} selected={goal === v} onPress={() => setGoal(v)} />
            ))}
          </View>
          <Text style={s.label}>Length</Text>
          <View style={s.wrap}>
            {LENGTHS.map((v) => (
              <Chip key={v} label={`${v} days`} selected={days === v} onPress={() => setDays(v)} />
            ))}
          </View>
          <Muted>Starts today. You'll get an invite code to share.</Muted>
          <Button
            label={busy ? 'Creating…' : 'Create group'}
            disabled={busy || gName.trim().length < 2}
            onPress={() =>
              run(async () => {
                const g = await createGroup({ name: gName.trim(), goalSteps: goal, days });
                setMode('none');
                setGName('');
                await load();
                open(g.id);
              })
            }
          />
          <Button kind="secondary" label="Cancel" onPress={() => setMode('none')} />
        </View>
      )}

      {mode === 'join' && (
        <View style={s.form}>
          <Text style={s.label}>Invite code</Text>
          <TextInput
            style={[s.input, s.codeInput]}
            value={code}
            onChangeText={(t) => setCode(t.toUpperCase())}
            placeholder="ABC123"
            autoCapitalize="characters"
            maxLength={8}
          />
          <Button
            label={busy ? 'Joining…' : 'Join group'}
            disabled={busy || code.replace(/[^A-Z0-9]/gi, '').length !== 6}
            onPress={() =>
              run(async () => {
                const g = await joinGroup(code);
                setMode('none');
                setCode('');
                await load();
                open(g.id);
              })
            }
          />
          <Button kind="secondary" label="Cancel" onPress={() => setMode('none')} />
        </View>
      )}

      {error && <Text style={s.error}>{error}</Text>}
    </Card>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginTop: 10, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 10, fontSize: 16, color: colors.text },
  codeInput: { fontSize: 22, letterSpacing: 4, fontWeight: '700', textAlign: 'center' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
  form: { marginTop: 8, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  gName: { fontSize: 16, fontWeight: '700', color: colors.text },
  rank: { backgroundColor: colors.brandSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, marginLeft: 8 },
  rankText: { color: colors.brand, fontWeight: '800' },
  chev: { fontSize: 24, color: colors.muted, marginLeft: 8 },
  error: { color: colors.danger, marginTop: 10 },
});
