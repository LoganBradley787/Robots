import { heatLists, heatScale, type Robot } from '@robots/sim-core';

/**
 * World rule Heat, for reports: how hard a group of robots' lasers burned while they burned (each tick a laser's beam
 * is on, its heat scale: 1 full strength, 0.5 half), the hottest weapon seen, and its radiators.
 */
export class HeatTally {
  beamTicks = 0;
  scaleSum = 0;
  /** Ticks a laser's beam was on at under full strength because of heat. */
  heldTicks = 0;
  /** Ticks a gun was warm (it has fired lately), and its heat scale summed over them: its fire rate as a share of full. */
  gunTicks = 0;
  gunScaleSum = 0;
  peak = 0;
  peakPart = '';
  peakAt = 0;

  add(robot: Robot, t: number): void {
    for (const p of heatLists(robot).heaters) {
      const temp = p.temp ?? 0;
      if (temp > this.peak) {
        this.peak = temp;
        this.peakPart = p.id;
        this.peakAt = t;
      }
      if (p.def.gun !== undefined && temp > 0.02) {
        this.gunTicks++;
        this.gunScaleSum += heatScale(p);
      }
      if (p.def.laser === undefined || (p.beam ?? 0) <= 0) continue;
      const s = heatScale(p);
      this.beamTicks++;
      this.scaleSum += s;
      if (s < 1) this.heldTicks++;
    }
  }

  /** One line for a report. */
  line(label: string, dt: number): string {
    const strength = this.beamTicks > 0 ? Math.round((100 * this.scaleSum) / this.beamTicks) : 100;
    const held = this.beamTicks > 0 ? Math.round((100 * this.heldTicks) / this.beamTicks) : 0;
    const beam = (this.beamTicks * dt).toFixed(1);
    const hot = this.peakPart ? `hottest ${this.peakPart} at ${Math.round(100 * this.peak)}% (t=${this.peakAt.toFixed(1)} s)` : 'nothing warmed';
    const guns = this.gunTicks > 0 ? `; warm guns ${(this.gunTicks * dt).toFixed(0)} gun-seconds at ${Math.round((100 * this.gunScaleSum) / this.gunTicks)}% of their fire rate on average` : '';
    return `heat ${label}: laser beams ${beam} laser-seconds at ${strength}% strength on average, ${held}% of it held back by heat${guns}; ${hot}`;
  }
}

/** A robot's radiators now: working (fins facing open air) and blocked. */
export function radiatorsOf(robot: Robot): { open: number; blocked: number } {
  const l = heatLists(robot);
  return { open: l.open.length, blocked: l.blocked.length };
}
