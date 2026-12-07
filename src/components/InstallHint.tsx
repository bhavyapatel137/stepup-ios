// Shown on the web version only, when Streakr is open in a normal browser tab
// (not already launched from the Home Screen icon).
import { Platform, Text } from 'react-native';
import { Card, colors, Muted, Title } from './ui';

function isStandalone(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return true;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return nav.standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
}

function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  // iPadOS reports itself as Mac; touch support tells them apart.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function InstallHint() {
  if (isStandalone()) return null;
  const ios = isIOS();
  return (
    <Card style={{ borderColor: colors.brand }}>
      <Title>Install Streakr as an app</Title>
      {ios ? (
        <Muted>
          1. Tap the Share button <Text style={{ fontWeight: '700' }}>⬆︎</Text> at the bottom of Safari.{'\n'}
          2. Tap <Text style={{ fontWeight: '700' }}>Add to Home Screen</Text>, then <Text style={{ fontWeight: '700' }}>Add</Text>.{'\n'}
          3. Open Streakr from the new icon and do the iPhone setup there.{'\n\n'}
          The Home Screen app keeps its own data, so set up your Shortcut from the app, not from Safari.
        </Muted>
      ) : (
        <Muted>
          In Chrome, open the ⋮ menu and choose <Text style={{ fontWeight: '700' }}>Add to Home screen</Text> or{' '}
          <Text style={{ fontWeight: '700' }}>Install app</Text>. On Android you can also use the Streakr APK.
        </Muted>
      )}
    </Card>
  );
}
