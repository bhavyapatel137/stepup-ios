// iPhone (web) setup: a personal sync link and a 3-action Apple Shortcut that sends
// Apple Health steps to Streakr.
import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Button, Card, colors, Muted, Title } from '@/components/ui';
import { api, getAccountCode } from '@/lib/account';
import { dateKey } from '@/lib/rules';

const EASY_STEPS: { title: string; body: string }[] = [
  {
    title: 'Find Health Samples',
    body: 'Open the Shortcuts app → + → search "Find Health Samples". Set Type: Steps · add filter Start Date is Today · Group By: Day. Allow Health access when asked.',
  },
  {
    title: 'Calculate Statistics',
    body: 'Search "Calculate Statistics" and add it. Set it to Sum. (It uses the Health Samples automatically.)',
  },
  {
    title: 'Get Contents of URL',
    body:
      'Search "Get Contents of URL". Tap the URL box → paste your personal sync link (copied above). ' +
      'Then tap right at the end of the link and choose the variable "Statistics Result" from the bar above the keyboard. ' +
      'The link should end with steps= followed by the blue Statistics Result bubble.',
  },
];

export default function Setup() {
  const [code, setCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);
  const [last, setLast] = useState<{ total: number; updatedAt: string | null } | null | 'error'>(null);

  const checkSync = async () => {
    try {
      setLast(await api<{ total: number; updatedAt: string | null }>(`/api/steps?date=${dateKey(new Date())}`));
    } catch {
      setLast('error');
    }
  };
  const origin = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : 'https://stepup-1-grf5.onrender.com';
  const link = code ? `${origin}/api/quick/${code}?steps=` : null;

  useEffect(() => {
    getAccountCode()
      .then(setCode)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    checkSync();
    const t = setInterval(checkSync, 15_000);
    return () => clearInterval(t);
  }, []);

  const copy = async (label: string, text: string) => {
    await Clipboard.setStringAsync(text);
    setCopied(label);
    setTimeout(() => setCopied(null), 1800);
  };

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <Card>
        <Title>Connect Apple Health</Title>
        <Muted>
          A free Apple Shortcut sends your steps from Apple Health to Streakr. It has just 3 actions and you set it up once. Do this from
          the Streakr Home Screen icon (not Safari), because each has its own account.
        </Muted>
      </Card>

      <Card style={{ borderColor: colors.brand }}>
        <Title>Your personal sync link</Title>
        <Text style={s.link} selectable numberOfLines={3}>
          {link ?? (error ? '—' : 'Creating…')}
        </Text>
        {link && <Button label={copied === 'link' ? 'Copied ✓' : 'Copy my sync link'} onPress={() => copy('link', link)} />}
        <Muted>Keep it private: anyone with this link can send steps to your account.</Muted>
        {error && <Text style={{ color: colors.danger, marginTop: 8 }}>{error}</Text>}
      </Card>

      <Card>
        <Title>Sync status</Title>
        {last === null ? (
          <Muted>Checking…</Muted>
        ) : last === 'error' ? (
          <Muted>Could not reach Streakr. Check your internet and reopen this page.</Muted>
        ) : last.updatedAt ? (
          <Text style={[s.status, { color: '#16A34A' }]}>
            ✓ Shortcut worked: {last.total.toLocaleString('en-IN')} steps received today at{' '}
            {new Date(last.updatedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}
          </Text>
        ) : (
          <Text style={[s.status, { color: colors.warn }]}>No steps received today for this account yet.</Text>
        )}
        {code && (
          <Muted>
            This account's link ends in …{code.slice(-6)}. The link inside your Shortcut must end the same way, just before ?steps=. If
            it doesn't, you copied it from Safari instead of the Home Screen app: copy it again here.
          </Muted>
        )}
        <Button kind="secondary" label="Check again" onPress={checkSync} />
      </Card>

      {EASY_STEPS.map((st, i) => (
        <Card key={st.title}>
          <View style={s.stepHead}>
            <View style={s.num}>
              <Text style={s.numText}>{i + 1}</Text>
            </View>
            <Title>{st.title}</Title>
          </View>
          <Muted>{st.body}</Muted>
        </Card>
      ))}

      <Card>
        <View style={s.stepHead}>
          <View style={s.num}>
            <Text style={s.numText}>✓</Text>
          </View>
          <Title>Test it</Title>
        </View>
        <Muted>
          Name the Shortcut "Streakr Sync" and tap ▶. You should see "✅ Streakr: ... steps saved". Come back here, open Today and pull down.
          {'\n\n'}If you see an error message, it tells you what to fix. If the number is about double the Health app, your iPhone and
          Apple Watch are both counted: in step 1 add a filter "Source is" and pick only one of them.
        </Muted>
      </Card>

      <Card>
        <Title>If the Shortcut shows an error</Title>
        <Muted>
          <Text style={s.b}>"…no step number"</Text> or <Text style={s.b}>"…has the words Statistics Result"</Text>: in Get Contents of
          URL, delete everything after steps=, tap there and pick Statistics Result from the bar above the keyboard (blue bubble).
          {'\n\n'}
          <Text style={s.b}>"…not complete" / "…old or unknown account"</Text>: copy your sync link again from this page and paste it
          over the old link.{'\n\n'}
          <Text style={s.b}>Error in Find Health Samples or Calculate Statistics</Text> (e.g. "no input"): you have no steps yet today, or
          Health access is off. Walk a few steps, then check Settings → Health → Data Access & Devices → Shortcuts → turn on Steps.
          {'\n\n'}
          <Text style={s.b}>"Allow Shortcut to connect?"</Text>: tap Always Allow.{'\n\n'}
          <Text style={s.b}>Steps saved but Streakr shows 0</Text>: open Streakr from the Home Screen icon (Safari is a separate
          account) and check the Sync status above.
        </Muted>
      </Card>

      <Card>
        <Title>Make it automatic</Title>
        <Muted>
          Shortcuts → Automation → + → Time of Day → 11:30 PM, Daily → Run Immediately → Streakr Sync. Add more times (e.g. 9 AM, 1 PM,
          6 PM) for fresher numbers. Streakr checks for new steps every 30 seconds while open.
        </Muted>
      </Card>

      <Card>
        <Title>Sharing with friends (easiest)</Title>
        <Muted>
          One person builds the Shortcut, then: open the Shortcut → tap ⓘ (or the name at the top) → Setup / Import Questions → Add
          Question for the URL in "Get Contents of URL", with the prompt "Paste your Streakr sync link". Then long-press the Shortcut →
          Share → Copy iCloud Link.{'\n\n'}
          Friends tap the iCloud link → Add Shortcut → paste their own sync link from this page. Done. (Shortcut menus vary slightly
          between iOS versions.)
        </Muted>
      </Card>

      <Pressable onPress={() => setShowMore((v) => !v)} style={{ padding: 12, alignItems: 'center' }}>
        <Text style={{ color: colors.brand, fontWeight: '700' }}>{showMore ? 'Hide extras' : 'Add calories too (optional)'}</Text>
      </Pressable>
      {showMore && (
        <Card>
          <Title>Calories (optional)</Title>
          <Muted>
            Before step 3, add another "Find Health Samples" (Type: Active Energy · Start Date is Today · Group By Day) and another
            "Calculate Statistics" (Sum). In the URL, after the steps bubble, type &calories= and insert the second Statistics Result.
            {'\n\n'}Without this, Streakr estimates calories from your steps.
          </Muted>
        </Card>
      )}

      <Card>
        <Title>Moved to a new phone or browser?</Title>
        <Muted>Go to Profile → Account and enter your old code. Your Shortcut, steps and groups keep working.</Muted>
      </Card>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  link: {
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 13,
    color: colors.text,
    backgroundColor: '#F2F4F7',
    padding: 10,
    borderRadius: 10,
    marginVertical: 6,
  },
  status: { fontSize: 15, fontWeight: '700', marginBottom: 6 },
  b: { fontWeight: '700', color: colors.text },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 2 },
  num: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  numText: { color: '#fff', fontWeight: '800' },
});
