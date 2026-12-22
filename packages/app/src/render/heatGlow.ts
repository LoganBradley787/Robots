/**
 * Heat (world rule, off by default): how a warm laser, gun or radiator looks. Purely visual. Heat is a share of what
 * the part holds (`PartInstance.temp`): a dull red glow from 0.15, orange at half (where it starts to slow), yellow
 * and white toward full, where it does nothing. Past half it flickers, so a slowing weapon is plain to see.
 */

const STOPS: readonly (readonly [number, number, number, number])[] = [
  [0.15, 0x70, 0x10, 0x04],
  [0.35, 0xc8, 0x28, 0x08],
  [0.5, 0xff, 0x6a, 0x10],
  [0.75, 0xff, 0xc0, 0x30],
  [1, 0xff, 0xf4, 0xc8],
];

/** Under this the part draws no glow. */
export const GLOW_FROM = 0.15;

/** The glow's color at this heat, or undefined when there is none. */
export function glowColor(temp: number): number | undefined {
  if (!(temp >= GLOW_FROM)) return undefined;
  return ramp(Math.min(1, temp));
}

/** How strong the glow is: 0.12 at the start, 0.5 at half, 0.85 full. */
export function glowAlpha(temp: number): number {
  if (!(temp >= GLOW_FROM)) return 0;
  const t = Math.min(1, temp);
  return t <= 0.5 ? 0.12 + ((t - GLOW_FROM) / (0.5 - GLOW_FROM)) * 0.38 : 0.5 + (t - 0.5) * 0.7;
}

function ramp(t: number): number {
  const first = STOPS[0] as readonly [number, number, number, number];
  if (t <= first[0]) return (first[1] << 16) | (first[2] << 8) | first[3];
  for (let i = 1; i < STOPS.length; i++) {
    const b = STOPS[i] as readonly [number, number, number, number];
    if (t > b[0]) continue;
    const a = STOPS[i - 1] as readonly [number, number, number, number];
    const k = (t - a[0]) / (b[0] - a[0]);
    const r = Math.round(a[1] + (b[1] - a[1]) * k);
    const g = Math.round(a[2] + (b[2] - a[2]) * k);
    const bl = Math.round(a[3] + (b[3] - a[3]) * k);
    return (r << 16) | (g << 8) | bl;
  }
  const last = STOPS[STOPS.length - 1] as readonly [number, number, number, number];
  return (last[1] << 16) | (last[2] << 8) | last[3];
}
