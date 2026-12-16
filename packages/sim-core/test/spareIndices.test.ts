import { describe, expect, it } from 'vitest';
import { spareIndices } from '../src/repair/repair';

/**
 * `spare()` as it was first written: a walk from the root for every candidate, counting the parts not gone it passes
 * and the parts being sold it stops at. A candidate is taken when the count drops by exactly one. `spareIndices` must
 * give the same answer without the walks.
 */
function reference(next: readonly (readonly number[])[], root: number, selling: Uint8Array, candidates: readonly number[]): number[] {
  const n = next.length;
  if (n === 0) return [];
  const gone = new Uint8Array(n);
  const sold = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (selling[i] === 1 && i !== root) gone[i] = sold[i] = 1;
  const reach = (): number => {
    const seen = new Uint8Array(n);
    const queue = [root];
    seen[root] = 1;
    let ends = 0;
    for (let k = 0; k < queue.length; k++) {
      for (const j of next[queue[k] as number] as number[]) {
        if (seen[j]) continue;
        if (gone[j]) {
          if (sold[j]) {
            seen[j] = 1;
            ends++;
          }
          continue;
        }
        seen[j] = 1;
        queue.push(j);
      }
    }
    return queue.length + ends;
  };
  let held = reach();
  const out: number[] = [];
  candidates.forEach((i, k) => {
    if (i < 0 || i === root || gone[i]) return;
    gone[i] = 1;
    const now = reach();
    if (now === held - 1) {
      out.push(k);
      held = now;
    } else gone[i] = 0;
  });
  return out;
}

/** A small seeded generator, so a failure names its case. */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 0x100000000;
  };
}

/** A random graph: a grid with holes (robots are mostly grids), or loose random edges, either with stray components. */
function randomCase(seed: number): { next: number[][]; root: number; selling: Uint8Array; candidates: number[] } {
  const r = rng(seed);
  const next: number[][] = [];
  const link = (a: number, b: number): void => {
    if (a === b || (next[a] as number[]).includes(b)) return;
    (next[a] as number[]).push(b);
    (next[b] as number[]).push(a);
  };
  let n: number;
  if (r() < 0.6) {
    const w = 1 + Math.floor(r() * 9);
    const h = 1 + Math.floor(r() * 9);
    n = w * h;
    for (let i = 0; i < n; i++) next.push([]);
    const hole = r() * 0.4;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (x + 1 < w && r() > hole) link(i, i + 1);
        if (y + 1 < h && r() > hole) link(i, i + w);
      }
    }
  } else {
    n = 1 + Math.floor(r() * 40);
    for (let i = 0; i < n; i++) next.push([]);
    const edges = Math.floor(r() * n * 2);
    for (let e = 0; e < edges; e++) link(Math.floor(r() * n), Math.floor(r() * n));
  }
  const root = Math.floor(r() * n);
  const selling = new Uint8Array(n);
  const share = r() * 0.3;
  for (let i = 0; i < n; i++) if (r() < share) selling[i] = 1;
  const candidates: number[] = [];
  const count = Math.floor(r() * (n + 5));
  for (let k = 0; k < count; k++) candidates.push(r() < 0.05 ? -1 : Math.floor(r() * n));
  // Every neighbor list in a random order: nothing may depend on it.
  for (const list of next) list.sort(() => r() - 0.5);
  return { next, root, selling, candidates };
}

describe('spareIndices', () => {
  it('takes what the walk per candidate takes, on thousands of random graphs', () => {
    for (let seed = 1; seed <= 4000; seed++) {
      const c = randomCase(seed);
      const want = reference(c.next, c.root, c.selling, c.candidates);
      expect([seed, spareIndices(c.next, c.root, c.selling, c.candidates)]).toEqual([seed, want]);
    }
  });

  it('a graph with parts no longer there (dead) answers as the graph without them', () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const c = randomCase(seed);
      const r = rng(seed * 7 + 1);
      const n = c.next.length;
      const absent = c.next.map((_, i) => (i !== c.root && r() < 0.2 ? 1 : 0));
      // The same graph made without them: their ids gone, so no candidate names them and no part is being sold there.
      const keep: number[] = [];
      const at = new Int32Array(n).fill(-1);
      for (let i = 0; i < n; i++) if (absent[i] === 0) at[i] = keep.push(i) - 1;
      const next = keep.map((i) => (c.next[i] as number[]).filter((j) => absent[j] === 0).map((j) => at[j] as number));
      const selling = new Uint8Array(keep.length);
      keep.forEach((i, k) => (selling[k] = c.selling[i] as number));
      const candidates = c.candidates.map((i) => (i < 0 ? -1 : (at[i] as number)));
      const sellingDead = new Uint8Array(c.selling);
      for (let i = 0; i < n; i++) if (absent[i] === 1) sellingDead[i] = 0;
      const want = reference(next, at[c.root] as number, selling, candidates);
      const got = spareIndices(c.next, c.root, sellingDead, c.candidates.map((i) => (i >= 0 && absent[i] === 1 ? -1 : i)), absent);
      expect([seed, got]).toEqual([seed, want]);
    }
  });

  it('the cases by hand: a leaf, a cut, a ring, a part being sold left touching only the candidate, the root, repeats', () => {
    // 0 - 1 - 2 - 3, 3 a leaf.
    const line = [[1], [0, 2], [1, 3], [2]];
    expect(spareIndices(line, 0, new Uint8Array(4), [3, 1, 2])).toEqual([0, 2]);
    // A ring 0..5: any one goes, then the ends of what is left, one at a time.
    const ring = [
      [1, 5],
      [0, 2],
      [1, 3],
      [2, 4],
      [3, 5],
      [4, 0],
    ];
    expect(spareIndices(ring, 0, new Uint8Array(6), [3, 2, 4, 1])).toEqual([0, 1, 2, 3]);
    // 0 - 1 - 2 with 2 being sold: 1 is all that holds 2, so it stays.
    const sold = new Uint8Array(3);
    sold[2] = 1;
    expect(spareIndices([[1], [0, 2], [1]], 0, sold, [1, 2])).toEqual([]);
    // The root never goes, a repeat after it went is skipped, an unknown one (-1) too.
    expect(spareIndices(line, 0, new Uint8Array(4), [0, 3, 3, -1, 2])).toEqual([1, 4]);
    // A root being sold is no sale: what hangs on it still counts as held.
    const rootSold = new Uint8Array(4);
    rootSold[0] = 1;
    expect(spareIndices(line, 0, rootSold, [3])).toEqual(reference(line, 0, rootSold, [3]));
    expect(spareIndices([], 0, new Uint8Array(0), [0])).toEqual([]);
  });
});
