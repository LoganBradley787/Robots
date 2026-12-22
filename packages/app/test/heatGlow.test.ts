import { describe, expect, it } from 'vitest';
import { GLOW_FROM, glowAlpha, glowColor } from '../src/render/heatGlow';

describe('heat glow', () => {
  it('no glow when cool, dull red, orange at half (where a weapon slows), near white when full', () => {
    expect(glowColor(0)).toBeUndefined();
    expect(glowColor(GLOW_FROM - 0.01)).toBeUndefined();
    expect(glowAlpha(0.1)).toBe(0);
    expect(glowColor(0.5)).toBe(0xff6a10);
    expect(glowColor(1)).toBe(0xfff4c8);
    expect(glowColor(2)).toBe(0xfff4c8);
    // Brighter as it heats.
    expect(glowAlpha(0.3)).toBeLessThan(glowAlpha(0.5));
    expect(glowAlpha(0.5)).toBeCloseTo(0.5, 9);
    expect(glowAlpha(1)).toBeCloseTo(0.85, 9);
  });
});
