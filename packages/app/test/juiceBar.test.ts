import { describe, expect, it } from 'vitest';
import { JuiceTotals, juiceBarView } from '../src/world/juiceBar';

describe('the juice bar', () => {
  it('is all blue on a fresh robot, and its full length is what it had when first seen', () => {
    const totals = new JuiceTotals();
    const fresh = { held: 0, building: 0, asIs: 9568 };
    const total = totals.total(1, fresh);
    expect(total).toBe(9568);
    expect(juiceBarView(fresh, total)).toEqual({ robot: 1000, tank: 0, onRobot: 9570, inTank: 0, total: 9570 });
  });

  it('shows the tank (builds under way included) in green after the robot part, and what damage took as empty', () => {
    const totals = new JuiceTotals();
    totals.total(2, { held: 0, building: 0, asIs: 10000 });
    const now = { held: 2000, building: 500, asIs: 6500 };
    const v = juiceBarView(now, totals.total(2, now));
    expect(v.robot).toBe(650);
    expect(v.tank).toBe(250);
    expect(1000 - v.robot - v.tank).toBe(100);
  });

  it('never draws past full, and a robot it forgot starts again', () => {
    const totals = new JuiceTotals();
    totals.total(3, { held: 0, building: 0, asIs: 100 });
    const more = { held: 50, building: 0, asIs: 100 };
    expect(totals.total(3, more)).toBe(150);
    const v = juiceBarView(more, 150);
    expect(v.robot + v.tank).toBeLessThanOrEqual(1000);
    totals.forget(3);
    expect(totals.total(3, { held: 0, building: 0, asIs: 40 })).toBe(40);
  });
});
