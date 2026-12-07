import type { ReactNode } from 'react';
import { Alert, Image, Platform, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';

export function confirm(title: string, message: string, okLabel: string, onOk: () => void) {
  if (Platform.OS === 'web') {
    if (globalThis.confirm?.(`${title}\n\n${message}`)) onOk();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: okLabel, onPress: onOk },
  ]);
}

export function notify(message: string) {
  if (Platform.OS === 'web') globalThis.alert?.(message);
  else Alert.alert(message);
}

export const colors = {
  bg: '#FFFAF5',
  card: '#FFFFFF',
  text: '#1C1917',
  muted: '#78716C',
  brand: '#EA580C',
  brandSoft: '#FFF7ED',
  brandMid: '#FB923C',
  accent: '#F59E0B',
  accentSoft: '#FEF3C7',
  warn: '#B45309',
  warnSoft: '#FEF3C7',
  danger: '#DC2626',
  border: '#F5E6D3',
  gradient1: '#EA580C',
  gradient2: '#F59E0B',
};

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={s.title}>{children}</Text>;
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <Text style={s.sectionTitle}>{children}</Text>;
}

/** Logo + wordmark with today's date, for the top of the Today screen. */
export function BrandHeader() {
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });
  return (
    <View style={s.brandRow}>
      <Image source={require('../../assets/icon.png')} style={s.logo} accessibilityLabel="Streakr logo" />
      <View>
        <Text style={s.wordmark}>
          Streak<Text style={{ color: colors.brand }}>r</Text>
        </Text>
        <Text style={s.date}>{today}</Text>
      </View>
    </View>
  );
}

export function Muted({ children }: { children: ReactNode }) {
  return <Text style={s.muted}>{children}</Text>;
}

export function Button({
  label,
  onPress,
  kind = 'primary',
  disabled,
}: {
  label: string;
  onPress(): void;
  kind?: 'primary' | 'secondary';
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.btn,
        kind === 'secondary' && s.btnSecondary,
        disabled && { opacity: 0.4 },
        pressed && { opacity: 0.8 },
      ]}
    >
      <Text style={[s.btnText, kind === 'secondary' && { color: colors.brand }]}>{label}</Text>
    </Pressable>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress(): void }) {
  return (
    <Pressable onPress={onPress} style={[s.chip, selected && s.chipOn]} accessibilityState={{ selected }}>
      <Text style={[s.chipText, selected && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

export function TestModeBanner() {
  return (
    <View style={s.banner}>
      <Text style={s.bannerText}>Test mode: stakes and gift cards are not real money.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 20, padding: 18, marginBottom: 14, borderWidth: 1, borderColor: colors.border, shadowColor: '#EA580C', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  title: { fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: 8, letterSpacing: -0.3 },
  sectionTitle: { fontSize: 28, fontWeight: '800', color: colors.text, marginBottom: 14, letterSpacing: -0.5 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  logo: { width: 44, height: 44, borderRadius: 12 },
  wordmark: { fontSize: 28, fontWeight: '800', color: colors.text, letterSpacing: -0.8 },
  date: { fontSize: 13, color: colors.muted, fontWeight: '600', marginTop: -2 },
  muted: { fontSize: 13, color: colors.muted, lineHeight: 18 },
  btn: { backgroundColor: colors.brand, borderRadius: 14, paddingVertical: 14, paddingHorizontal: 18, alignItems: 'center', marginTop: 10 },
  btnSecondary: { backgroundColor: colors.brandSoft },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 15, letterSpacing: -0.2 },
  chip: { borderWidth: 1.5, borderColor: colors.border, borderRadius: 999, paddingVertical: 9, paddingHorizontal: 16, marginRight: 8, marginBottom: 8, backgroundColor: '#fff' },
  chipOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { color: colors.text, fontWeight: '600', fontSize: 14 },
  banner: { backgroundColor: colors.accentSoft, borderRadius: 12, padding: 12, marginBottom: 14 },
  bannerText: { color: colors.warn, fontSize: 13, fontWeight: '600' },
});
