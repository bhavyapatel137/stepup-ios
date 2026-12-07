import { Tabs } from 'expo-router';
import { Text, type ColorValue } from 'react-native';
import { colors } from '@/components/ui';

const icon = (glyph: string, size = 20) => ({ color }: { color: ColorValue }) => <Text style={{ color, fontSize: size }}>{glyph}</Text>;

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.brand,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: {
          backgroundColor: '#FFFAF5',
          borderTopColor: colors.border,
          paddingTop: 4,
        },
        headerStyle: { backgroundColor: colors.bg },
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '700', color: colors.text, fontSize: 17, letterSpacing: -0.3 },
      }}
    >
      <Tabs.Screen name="index" options={{ title: 'Today', tabBarIcon: icon('🔥') }} />
      <Tabs.Screen name="run" options={{ title: 'Run', tabBarIcon: icon('🏃') }} />
      <Tabs.Screen name="health" options={{ title: 'Health', tabBarIcon: icon('❤️') }} />
      <Tabs.Screen name="workout" options={{ title: 'Workout', tabBarIcon: icon('💪') }} />
      <Tabs.Screen name="challenges" options={{ title: 'Challenges', tabBarIcon: icon('🎯') }} />
      <Tabs.Screen name="rewards" options={{ title: 'Rewards', tabBarIcon: icon('🏆') }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile', tabBarIcon: icon('👤') }} />
    </Tabs>
  );
}
