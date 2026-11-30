// Live step updates while the app is open (phone motion sensor).
// Used only to make the counter tick in real time; the verified number always
// comes from Apple Health / Health Connect.
import { Pedometer } from 'expo-sensors';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

export function useLiveSteps(enabled: boolean): number {
  const [steps, setSteps] = useState(0);
  useEffect(() => {
    if (!enabled || Platform.OS === 'web') return;
    let sub: { remove(): void } | undefined;
    let cancelled = false;
    (async () => {
      try {
        if (!(await Pedometer.isAvailableAsync())) return;
        const perm = await Pedometer.requestPermissionsAsync();
        if (!perm.granted || cancelled) return;
        sub = Pedometer.watchStepCount(({ steps: s }) => setSteps(s));
      } catch {
        // Sensor not available: live ticking is optional.
      }
    })();
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [enabled]);
  return steps;
}
