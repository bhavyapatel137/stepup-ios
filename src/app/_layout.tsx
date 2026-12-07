import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { colors } from '@/components/ui';
import { UpdateBanner } from '@/components/UpdateBanner';
import { useEffect } from 'react';
// Importing this also registers the background location task, which must happen at load.
import { resumeMovementCheck } from '@/lib/movement';
import { StoreProvider } from '@/lib/store';

export default function RootLayout() {
  useEffect(() => {
    resumeMovementCheck();
  }, []);
  return (
    <StoreProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.bg },
          headerShadowVisible: false,
          headerTintColor: colors.brand,
          headerTitleStyle: { fontWeight: '700', color: colors.text },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="setup" options={{ title: 'iPhone setup' }} />
        <Stack.Screen name="group/[id]" options={{ title: 'Group' }} />
        <Stack.Screen name="room/[id]" options={{ title: 'Run room' }} />
        <Stack.Screen name="join/[code]" options={{ title: 'Join a run room' }} />
        <Stack.Screen name="stats" options={{ title: 'Your running' }} />
      </Stack>
      <UpdateBanner />
    </StoreProvider>
  );
}
