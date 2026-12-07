// Invite link: <server>/join/ABC123 (shared on WhatsApp).
// In the phone app (or opened via the app link) it goes straight to the Run tab with the code filled in.
// On the web it says what the room is and offers: open the app, get the Android app, or join on the web.
import { Redirect, Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { Button, Card, colors, Muted, Title } from '@/components/ui';

const clean = (c: string | undefined) => String(c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

export default function JoinLink() {
  const { code: raw } = useLocalSearchParams<{ code: string }>();
  const code = clean(raw);
  if (Platform.OS !== 'web') return <Redirect href={{ pathname: '/run', params: { code } }} />;
  return <WebJoin code={code} />;
}

function WebJoin({ code }: { code: string }) {
  const [apk, setApk] = useState<string | null>(null);
  useEffect(() => {
    // Same server that hosts this page: the latest Streakr Test APK.
    fetch('/app-version-test.json')
      .then((r) => r.json())
      .then((j: { android?: { apkUrl?: string } }) => setApk(j.android?.apkUrl || null))
      .catch(() => {});
  }, []);
  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: 16 }}>
      <Stack.Screen options={{ title: 'Join a run room' }} />
      <Card>
        <Title>🏃 You're invited to a run room</Title>
        <Text style={s.code}>{code}</Text>
        <Muted>
          Run together at a set time. Join free, or add a test deposit to keep yourself honest. Everyone earns the same points for every
          verified run.
        </Muted>
        <Button label="Open in the Streakr app" onPress={() => Linking.openURL(`stepup://join/${code}`)} />
        {apk && <Button kind="secondary" label="Get the Android app" onPress={() => Linking.openURL(apk)} />}
        <Button kind="secondary" label="Join here in the browser" onPress={() => router.replace({ pathname: '/run', params: { code } })} />
        <Muted>No app? The browser version works too: keep the page open while you run so GPS can record your route.</Muted>
      </Card>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  code: { fontSize: 34, fontWeight: '800', letterSpacing: 6, color: colors.brand, textAlign: 'center', marginVertical: 10 },
});
