// Keeps the phone app up to date.
// 1. Small updates (screens, features, fixes) download in the background via EAS Update;
//    the banner offers "Restart" to apply them straight away (otherwise they apply on next open).
// 2. Bigger updates that need a new APK (new phone permissions or native parts): the server's
//    /app-version.json names the latest app version and APK link, and the banner offers a download.
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';
import { useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { API_BASE } from '@/lib/account';
import { colors } from './ui';

type Remote = { android?: { version: string; apkUrl: string; notes?: string } };

/** True when version a is older than b ("0.2.0" < "0.10.0"). */
export function isOlder(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}

export function UpdateBanner() {
  const [otaReady, setOtaReady] = useState(false);
  const [apk, setApk] = useState<{ url: string; version: string; notes?: string } | null>(null);
  const [hidden, setHidden] = useState(false);
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (Platform.OS === 'web' || __DEV__) return;
    let busy = false;

    const check = async () => {
      if (busy) return;
      busy = true;
      try {
        if (Updates.isEnabled) {
          const res = await Updates.checkForUpdateAsync();
          if (res.isAvailable) {
            const f = await Updates.fetchUpdateAsync();
            if (f.isNew) setOtaReady(true);
          }
        }
      } catch {
        // Offline or update server unreachable: try again later.
      }
      try {
        if (Platform.OS === 'android' && API_BASE) {
          // The separate test app reads its own file, so it never offers Jainil's APK.
          const file = (Constants.expoConfig?.extra as { appVersionFile?: string } | undefined)?.appVersionFile ?? 'app-version.json';
          const remote = (await (await fetch(`${API_BASE}/${file}`, { cache: 'no-store' })).json()) as Remote;
          const installed = Updates.runtimeVersion ?? Constants.expoConfig?.version ?? '0.0.0';
          const latest = remote.android;
          if (latest?.apkUrl && isOlder(installed, latest.version)) {
            setApk({ url: latest.apkUrl, version: latest.version, notes: latest.notes });
          }
        }
      } catch {
        // ignore
      } finally {
        busy = false;
      }
    };

    check();
    const sub = AppState.addEventListener('change', (st) => st === 'active' && check());
    return () => sub.remove();
  }, []);

  if (hidden || (!otaReady && !apk)) return null;

  // Floats just above the tab bar so it never hides the screen title.
  const place = { bottom: insets.bottom + 64 };

  if (apk) {
    return (
      <View style={[s.bar, place, { backgroundColor: '#1D4ED8' }]}>
        <Text style={s.text}>
          New Streakr {apk.version} available{apk.notes ? `: ${apk.notes}` : ''}. Download and tap Update; your data stays.
        </Text>
        <Pressable style={s.btn} onPress={() => Linking.openURL(apk.url)}>
          <Text style={s.btnText}>Download</Text>
        </Pressable>
        <Pressable onPress={() => setHidden(true)} hitSlop={10}>
          <Text style={s.close}>✕</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[s.bar, place]}>
      <Text style={s.text}>A new version of Streakr is ready.</Text>
      <Pressable style={s.btn} onPress={() => Updates.reloadAsync().catch(() => setHidden(true))}>
        <Text style={s.btnText}>Restart</Text>
      </Pressable>
      <Pressable onPress={() => setHidden(true)} hitSlop={10}>
        <Text style={s.close}>✕</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 12,
    right: 12,
    borderRadius: 16,
    elevation: 6,
    shadowColor: '#EA580C',
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.brand,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  text: { flex: 1, color: '#fff', fontSize: 13, fontWeight: '600' },
  btn: { backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6 },
  btnText: { color: colors.text, fontWeight: '800', fontSize: 13 },
  close: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
