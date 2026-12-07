import * as Clipboard from 'expo-clipboard';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, Card, Chip, colors, confirm, Muted, notify, Title } from '@/components/ui';
import { getAccountCode, getMe, setMyName, switchAccount } from '@/lib/account';
import { disableMovementCheck, enableMovementCheck, isMovementCheckOn, movementSupported } from '@/lib/movement';
import { cancelReminders, remindersSupported, scheduleDailyReminder } from '@/lib/reminders';
import { provider } from '@/lib/steps/provider';
import { useStore } from '@/lib/store';

const REMINDER_HOURS: { hour: number; label: string }[] = [
  { hour: 7, label: '7 AM' },
  { hour: 12, label: '12 PM' },
  { hour: 18, label: '6 PM' },
  { hour: 20, label: '8 PM' },
];

export default function Profile() {
  const { state, loaded, setProfile } = useStore();
  const p = state.profile;
  const [h, setH] = useState(String(p.heightCm));
  const [w, setW] = useState(String(p.weightKg));
  const [sg, setSg] = useState(String(p.stepGoal));
  const [kg, setKg] = useState(String(p.kcalGoal));
  const [name, setName] = useState('');
  const [savedName, setSavedName] = useState('');
  const [code, setCode] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [restore, setRestore] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);
  const [moveOn, setMoveOn] = useState(false);

  // Show saved values once they have loaded from storage.
  useEffect(() => {
    if (!loaded) return;
    setH(String(p.heightCm));
    setW(String(p.weightKg));
    setSg(String(p.stepGoal));
    setKg(String(p.kcalGoal));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const loadAccount = useCallback(async () => {
    try {
      const [c, me] = await Promise.all([getAccountCode(), getMe()]);
      setCode(c);
      setName(me.name);
      setSavedName(me.name);
      setServerError(null);
    } catch (e) {
      setServerError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadAccount();
      isMovementCheckOn().then(setMoveOn).catch(() => {});
    }, [loadAccount]),
  );

  const toggleMovement = async (on: boolean) => {
    if (!on) {
      await disableMovementCheck();
      setMoveOn(false);
      return;
    }
    const err = await enableMovementCheck();
    if (err) return notify(err);
    setMoveOn(true);
  };

  const money = state.money.reduce(
    (acc, m) => {
      if (m.kind === 'stake') acc.staked += -m.amount;
      if (m.kind === 'returned') acc.returned += m.amount;
      if (m.kind === 'forfeited') acc.forfeited += m.amount;
      return acc;
    },
    { staked: 0, returned: 0, forfeited: 0 },
  );

  const save = async () => {
    const heightCm = Number(h);
    const weightKg = Number(w);
    const stepGoal = Math.round(Number(sg));
    const kcalGoal = Math.round(Number(kg));
    if (!(heightCm >= 100 && heightCm <= 230)) return notify('Height should be between 100 and 230 cm.');
    if (!(weightKg >= 25 && weightKg <= 250)) return notify('Weight should be between 25 and 250 kg.');
    if (!(stepGoal >= 1000 && stepGoal <= 50000)) return notify('Step goal should be between 1,000 and 50,000.');
    if (!(kcalGoal >= 50 && kcalGoal <= 3000)) return notify('Calorie goal should be between 50 and 3,000 kcal.');
    if (name.trim() !== savedName) {
      if (name.trim().length < 2) return notify('Name should be at least 2 characters.');
      try {
        setSavedName((await setMyName(name.trim())).name);
      } catch (e) {
        return notify(e instanceof Error ? e.message : String(e));
      }
    }
    setProfile({ ...p, heightCm, weightKg, stepGoal, kcalGoal });
    if (p.reminderHour !== null) scheduleDailyReminder(p.reminderHour, stepGoal).catch(() => {});
    notify('Saved.');
  };

  const setReminder = async (hour: number | null) => {
    if (hour === null) {
      await cancelReminders();
      setProfile({ ...p, reminderHour: null });
      return;
    }
    const ok = await scheduleDailyReminder(hour, p.stepGoal);
    if (!ok) return notify('Notifications are turned off for Streakr. Allow them in your phone settings to get reminders.');
    setProfile({ ...p, reminderHour: hour });
  };

  const doRestore = () =>
    confirm(
      'Use this account?',
      'This phone will switch to the other account: its name, synced steps and groups. Points and challenges saved on this phone stay here.',
      'Switch',
      async () => {
        try {
          await switchAccount(restore);
          setRestore('');
          await loadAccount();
          notify('Switched account.');
        } catch (e) {
          notify(e instanceof Error ? e.message : String(e));
        }
      },
    );

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <Card>
        <Title>You</Title>
        <Field label="Name (shown on group leaderboards)" value={name} onChange={setName} numeric={false} />
        <Title>{'\n'}Daily goals</Title>
        <View style={s.row}>
          <Field label="Steps per day" value={sg} onChange={setSg} />
          <Field label="Active kcal per day" value={kg} onChange={setKg} />
        </View>
        <Muted>A running challenge uses its own step goal on challenge days.</Muted>
        <Title>{'\n'}Body details</Title>
        <Muted>Used to estimate distance and calories.</Muted>
        <View style={s.row}>
          <Field label="Height (cm)" value={h} onChange={setH} />
          <Field label="Weight (kg)" value={w} onChange={setW} />
        </View>
        <Button label="Save" onPress={save} />
      </Card>

      <Card>
        <Title>🔔 Daily reminder</Title>
        {remindersSupported ? (
          <>
            <Muted>A nudge to walk at the time you choose.</Muted>
            <View style={s.wrap}>
              <Chip label="Off" selected={p.reminderHour === null} onPress={() => setReminder(null)} />
              {REMINDER_HOURS.map((r) => (
                <Chip key={r.hour} label={r.label} selected={p.reminderHour === r.hour} onPress={() => setReminder(r.hour)} />
              ))}
            </View>
          </>
        ) : (
          <Muted>Reminders work in the Streakr phone app. In the web version, set an iPhone alarm or a Shortcut automation instead.</Muted>
        )}
      </Card>

      <Card>
        <Title>📍 Movement check (anti-cheat)</Title>
        {movementSupported ? (
          <>
            <Muted>
              Uses low-power location every few minutes to confirm your steps come from real walking. Steps counted in a vehicle (auto,
              bike, bus) or while a fake-GPS app is on are removed. If the phone barely moves, up to 4,000 steps a day still count (home
              and office walking); more than that needs a treadmill or gym workout. Location stays on this phone and is deleted after 3
              days. Required for staked challenges.
            </Muted>
            <View style={s.wrap}>
              <Chip label="Off" selected={!moveOn} onPress={() => toggleMovement(false)} />
              <Chip label="On" selected={moveOn} onPress={() => toggleMovement(true)} />
            </View>
            {moveOn && <Muted>When asked, choose "Allow all the time". A small Streakr notification shows while it runs.</Muted>}
          </>
        ) : (
          <Muted>
            The all-day check needs the phone app. On the web you can still record GPS-checked walks and runs from the Workout tab.
          </Muted>
        )}
      </Card>

      {Platform.OS === 'web' && (
        <Card>
          <Title>iPhone Shortcut</Title>
          <Muted>Your sync code and the steps to build or fix your Apple Shortcut.</Muted>
          <Button kind="secondary" label="Open iPhone setup" onPress={() => router.push('/setup')} />
        </Card>
      )}

      <Card>
        <Title>Account</Title>
        <Muted>
          Your account code links your steps and groups to you. Keep it private, and save it somewhere safe to move to a new phone.
        </Muted>
        <Text style={s.code} selectable>
          {code ? (showCode ? code : `${code.slice(0, 4)}••••••••••••••••••••••••${code.slice(-4)}`) : serverError ? '—' : 'Loading…'}
        </Text>
        {code && (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button kind="secondary" label={showCode ? 'Hide' : 'Show'} onPress={() => setShowCode((v) => !v)} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                kind="secondary"
                label="Copy"
                onPress={async () => {
                  await Clipboard.setStringAsync(code);
                  notify('Account code copied.');
                }}
              />
            </View>
          </View>
        )}
        <Text style={s.label}>Moving from another phone? Enter its account code</Text>
        <TextInput
          style={s.input}
          value={restore}
          onChangeText={setRestore}
          placeholder="32-character account code"
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Button label="Use this account" disabled={!/^[a-f0-9]{32}$/i.test(restore.trim())} onPress={doRestore} />
        {serverError && <Text style={{ color: colors.danger, marginTop: 8 }}>{serverError}</Text>}
        <Muted>Phone-number login is planned; this code will be linked to it.</Muted>
      </Card>

      <Card>
        <Title>Step source</Title>
        <Muted>
          {provider.name}. Phone and watch steps are merged without double counting. Typed-in steps and steps at an impossible pace are
          excluded from challenges.
        </Muted>
        <Button kind="secondary" label="Manage access" onPress={() => provider.openSettings()} />
      </Card>

      <Card>
        <Title>Stakes (test mode)</Title>
        <Text style={s.line}>Staked: ₹{money.staked}</Text>
        <Text style={s.line}>Returned: ₹{money.returned}</Text>
        <Text style={s.line}>Forfeited: ₹{money.forfeited}</Text>
        <Muted>No real payments are taken. Real stakes stay switched off until a lawyer signs off on the model.</Muted>
      </Card>
    </ScrollView>
  );
}

function Field({
  label,
  value,
  onChange,
  numeric = true,
}: {
  label: string;
  value: string;
  onChange(v: string): void;
  numeric?: boolean;
}) {
  return (
    <View style={{ flex: 1, marginRight: 8, marginTop: 8 }}>
      <Muted>{label}</Muted>
      <TextInput
        style={s.input}
        keyboardType={numeric ? 'number-pad' : 'default'}
        value={value}
        onChangeText={onChange}
        maxLength={numeric ? 6 : 30}
      />
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 10, fontSize: 16, marginTop: 4, color: colors.text },
  line: { fontSize: 15, color: colors.text, marginBottom: 4 },
  label: { fontSize: 13, fontWeight: '600', color: colors.text, marginTop: 14 },
  code: { fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), fontSize: 13, color: colors.text, marginVertical: 8 },
});
