// Draws a GPS route as a trail of footsteps. No map tiles, so no map API key and it works offline.
import { View } from 'react-native';
import Svg, { Circle, Polyline, Rect } from 'react-native-svg';
import { colors } from './ui';

export function RouteTrail({ route, size = 220, dots = true }: { route: [number, number][]; size?: number; dots?: boolean }) {
  if (route.length < 2) {
    return <View style={{ width: size, height: size, borderRadius: 16, backgroundColor: colors.brandSoft }} />;
  }
  // Flat projection around the route's middle latitude (fine for walks of a few km).
  const midLat = route.reduce((s, p) => s + p[0], 0) / route.length;
  const k = Math.cos((midLat * Math.PI) / 180);
  const xs = route.map((p) => p[1] * k);
  const ys = route.map((p) => -p[0]);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const span = Math.max(Math.max(...xs) - minX, Math.max(...ys) - minY, 1e-5);
  const pad = size * 0.1;
  const scale = (size - pad * 2) / span;
  const offX = (size - (Math.max(...xs) - minX) * scale) / 2;
  const offY = (size - (Math.max(...ys) - minY) * scale) / 2;
  const pts = route.map((_, i) => [offX + (xs[i] - minX) * scale, offY + (ys[i] - minY) * scale] as const);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [sx, sy] = pts[0];
  const [ex, ey] = pts[pts.length - 1];
  const stroke = Math.max(2, size / 60);

  return (
    <Svg width={size} height={size}>
      <Rect x={0} y={0} width={size} height={size} rx={16} fill={colors.brandSoft} />
      <Polyline
        points={line}
        fill="none"
        stroke={colors.brand}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={dots ? `${stroke * 0.1},${stroke * 2.2}` : undefined}
      />
      <Circle cx={sx} cy={sy} r={stroke * 2.2} fill="#16A34A" stroke="#fff" strokeWidth={stroke * 0.8} />
      <Circle cx={ex} cy={ey} r={stroke * 2.2} fill={colors.brand} stroke="#fff" strokeWidth={stroke * 0.8} />
    </Svg>
  );
}
