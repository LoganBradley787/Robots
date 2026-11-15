import { describe, expect, it } from 'vitest';
import type { WorldEvent } from '@robots/sim-core';
import { flashStats, type FlashSide } from '../src/commands/flash';

const opts = { window: 30, share: 0.3, every: 60 };
const dt = 1 / 60;

/** A side of 100 parts for `seconds` seconds, and `n` parts made (robot 7) at second `at`. */
function side(seconds: number): FlashSide {
  return { name: 'x', robot: 7, startParts: 100, startJuice: 0, parts: new Array<number>(seconds).fill(100), juice: [], logs: [] };
}
function made(at: number, n: number, robot = 7): WorldEvent[] {
  return Array.from({ length: n }, () => ({ tick: at * 60, robot, kind: 'partRebuilt', part: 'n1', partType: 'frame', x: 0, y: 0, cost: 1 }) as unknown as WorldEvent);
}

describe('the flash counter', () => {
  it('counts a turnover of 30 percent of the parts as one big rebuild, and a chain of them once each', () => {
    const events = [...made(10, 35), ...made(40, 20), ...made(50, 20), ...made(60, 40)];
    const s = flashStats(events, side(100), dt, opts);
    expect(s.rebuilds.length).toBe(3);
    expect(s.made).toBe(115);
  });

  it('never adds up repairs that a whole window of rest separates, nor counts another robot', () => {
    const events = [...made(10, 20), ...made(50, 20), ...made(60, 50, 8)];
    expect(flashStats(events, side(100), dt, opts).rebuilds.length).toBe(0);
  });

  it('says when the main core was destroyed', () => {
    const ev = { tick: 600, robot: 7, kind: 'partDestroyed', part: 'core@1,1', partType: 'core', x: 3, y: 4, exploded: false } as unknown as WorldEvent;
    expect(flashStats([ev], side(20), dt, opts).end).toBe('core destroyed at t=10.00 s, at (3, 4)');
  });
});
