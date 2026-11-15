/**
 * The juice bar beside the energy bar (Logan, 2026-11-15): every robot's juice as one bar. Its full length is all the
 * juice the robot had when the sandbox first saw it; blue is what is on the robot now (its parts as they are: what
 * scrapping each would give back), green what is in its tank (builds under way included), and the empty rest is juice
 * lost to damage. Juice only ever goes down, so the bar only ever empties from the right.
 */

/** What `World.juice` reports, the parts of it the bar reads. */
export interface JuiceReading {
  held: number;
  building: number;
  asIs: number;
}

/** The bar as the UI draws it: shares in whole tenths of a percent, juice in whole units for the tooltip. */
export interface JuiceBarView {
  /** Shares of the full bar, 0 to 1000 (tenths of a percent), so the view is not new every tick. */
  robot: number;
  tank: number;
  /** Juice, rounded to tens for the same reason: on the robot, in the tank, at the start. */
  onRobot: number;
  inTank: number;
  total: number;
}

const tens = (n: number): number => Math.round(n / 10) * 10;

/** The bar for one reading against the robot's starting total. */
export function juiceBarView(j: JuiceReading, total: number): JuiceBarView {
  const onRobot = Math.max(0, j.asIs);
  const inTank = Math.max(0, j.held + j.building);
  const full = Math.max(total, onRobot + inTank, 1e-9);
  const robot = Math.round((1000 * onRobot) / full);
  const tank = Math.min(1000 - robot, Math.round((1000 * inTank) / full));
  return { robot, tank, onRobot: tens(onRobot), inTank: tens(inTank), total: tens(full) };
}

/**
 * Each robot's starting juice, by robot id: what it had the first time it was seen. A robot whose juice somehow grows
 * past it (it never should) stretches its bar to fit.
 */
export class JuiceTotals {
  private readonly totals = new Map<number, number>();

  total(id: number, j: JuiceReading): number {
    const now = Math.max(0, j.asIs) + Math.max(0, j.held + j.building);
    const had = this.totals.get(id);
    const total = had === undefined ? now : Math.max(had, now);
    if (total !== had) this.totals.set(id, total);
    return total;
  }

  forget(id: number): void {
    this.totals.delete(id);
  }

  clear(): void {
    this.totals.clear();
  }
}
