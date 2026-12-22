/**
 * A number in [0, 1) that depends only on its inputs (M13: shell spread). A hash, not a random stream: nothing to
 * keep or hash, and adding a gun changes nothing else's numbers. FNV-1a over the inputs, then a final mix.
 */
export function noise(seed: number, tick: number, robot: number, key: string, n: number): number {
  let h = 2166136261;
  const mix = (v: number): void => {
    h = Math.imul(h ^ (v & 0xffff), 16777619);
    h = Math.imul(h ^ (v >>> 16), 16777619);
  };
  mix(seed | 0);
  mix(tick | 0);
  mix(robot | 0);
  mix(n | 0);
  for (let i = 0; i < key.length; i++) mix(key.charCodeAt(i));
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
