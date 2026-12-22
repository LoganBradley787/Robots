import { CRASH_REACH, CRASH_SAFE, DEFAULT_LEGEND, hollowCells, type PartDef, type PartRegistry } from '@robots/sim-core';

export interface PartRow {
  /** The builder key that picks it until the hotbar is changed (1 to 9: the hotbar starts as the first nine parts). */
  key: string;
  id: string;
  /** Default legend tokens for it, rotation 0 first. */
  legend: string[];
  mass: number;
  health: number;
  /** Faces other parts can attach to, at rotation 0. */
  faces: string[];
  /** Energy per second at full input. */
  power: number;
  /** What it does, one line each, from its definition. */
  details: string[];
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/** Units for behavior settings, by setting name. */
const UNITS: Record<string, string> = {
  maxForce: 'N',
  swivel: 'deg',
  area: 'm2',
  deflect: 'degrees',
  maxTorque: 'N m',
  dampTorque: 'N m',
  coastTorque: 'N m',
  dampTime: 's',
  maxSpeed: 'rad/s',
  turnSpeed: 'rad/s',
  servoSpeed: 'rad/s',
  servoFrequency: 'Hz',
  range: 'rad',
  frequency: 'Hz',
  stroke: 'm',
  extendSpeed: 'm/s',
  separation: 'N s',
};

const G = 9.81;

function details(d: PartDef): string[] {
  const out: string[] = [];
  if (d.role === 'core') out.push('a core: bindings and scripts belong to a core; the primary core pilots the robot, others wake when their piece breaks off');
  if (d.resource) out.push(`stores ${d.resource.capacity} J of ${d.resource.kind}`);
  if (d.juice !== undefined) out.push(`worth ${d.juice} to repair (its mass otherwise): creating it costs half that, healing it from nothing the rest`);
  if (d.busy) out.push(`in use while ${d.busy.join(' or ')} is not 0: it cannot be healed then, or for 1 s after (own()'s busy counts it down)`);
  if (d.acts) out.push(`acts toward its ${d.acts} face at rotation 0 (the legend arrow points the way it acts)`);
  const cfg = Object.entries(d.behaviorConfig ?? {});
  const unit = (k: string, v: number): string => (UNITS[k] === 'rad' ? `${v} rad (${Math.round((v * 180) / Math.PI)} deg)` : `${v}${UNITS[k] ? ` ${UNITS[k]}` : ''}`);
  if (cfg.length > 0) out.push(`${d.behavior ?? 'settings'}: ${cfg.map(([k, v]) => `${k} ${unit(k, v)}`).join(', ')}`);
  if (d.joint?.kind === 'prismatic') out.push(`sliding joint mounted by its ${d.joint.mountFace} face at rotation 0: the part slides out of its cell the other way, carrying what is on its other faces, up to ${d.joint.maxForce} N`);
  else if (d.joint) out.push(`${d.joint.motor} motor joint mounted by its ${d.joint.mountFace} face, up to ${d.joint.maxTorque} N m`);
  if (d.collider) out.push(`${d.collider.shape} collider, radius ${d.collider.radius} m, friction ${d.collider.friction}`);
  if (d.inputs.length > 0) out.push(`inputs: ${d.inputs.map((c) => `${c.name} ${c.min} to ${c.max}${c.default !== c.default ? ' (off until something sets it)' : ''}`).join(', ')}`);
  if (d.outputs.length > 0) out.push(`outputs scripts can read: ${d.outputs.map((c) => c.name).join(', ')}`);
  if (d.autoControl) {
    const a = d.autoControl;
    if (a.kind === 'axis') {
      const [pos, neg] = (a.keys ?? ['d', 'a']).map((k) => k.toUpperCase());
      const [lp, ln] = a.labels ?? ['forward', 'reverse'];
      out.push(`auto controls: ${pos} / ${neg} set ${a.channel} to max / min (${lp} / ${ln})`);
    } else {
      out.push(`auto controls: the key for the way it pushes (W up, S down, D right, A left) sets ${a.channel} to max`);
    }
  }
  if ((d.behaviorConfig?.swivel ?? 0) > 0 && d.inputs.some((c) => c.name === 'swivel')) {
    out.push(`swivels: the swivel input (-1 to 1) tilts its push up to ${d.behaviorConfig?.swivel} degrees counterclockwise (positive) or clockwise (negative) from its ${d.acts ?? 'N'} face; the push lands at its cell, so a tilt also turns the robot; no auto key for swivel: bind one or use a script`);
  }
  if (d.behavior === 'fin' && d.behaviorConfig) {
    const c = d.behaviorConfig;
    const area = c.area ?? 0;
    const cl = (c.lift ?? 0) * (c.stall ?? 0) * (Math.PI / 180);
    out.push(`wing: a symmetric airfoil lying along its ${d.acts ?? 'N'} axis; the air crossing it at an angle of attack a lifts it across the air (lift ${c.lift} * a per radian, the same either side and either way along it) with drag ${c.cd0} + ${c.induced} * lift^2, both times 0.5 * 1.2 * ${area} * speed^2, at its cell; past ${c.stall} degrees it stalls, the lift falling over ${c.soft} degrees to a flat plate's (most lift ${cl.toFixed(2)}, ${(0.6 * area * cl).toFixed(3)} N per (m/s)^2); deflect (-1 to 1) turns the whole plate up to ${c.deflect ?? 0} degrees counterclockwise; a row is a wing, a few behind the middle are a tail; no energy`);
  }
  if (d.canopy) {
    const cp = d.canopy;
    const kind = cp.volume > 0 ? 'balloon' : 'parachute';
    const start = cp.packed ? `packed: open above 0.5 throws it out of its ${d.acts ?? 'N'} face at ${cp.eject} m/s, its lines pay out, and it fills after ${cp.fill} m of air through it` : `out from the start, on its ${d.acts ?? 'N'} face`;
    const lift = cp.volume > 0 ? `; ${cp.volume} m3 of gas at ${cp.gas} kg/m3 floats on air of 1.2 kg/m3 at the ground thinning to half 300 m up (${(cp.volume * (1.2 - cp.gas) * 9.81).toFixed(0)} N of lift at the ground)` : '';
    out.push(`${kind}: ${cp.nodes === 1 ? 'a round bag' : `a canopy of ${cp.nodes} points`} ${cp.width} m across on ${cp.line} m of line, ${start}; it pulls only along its lines, from this cell; drag 0.5 * 1.2 * ${cp.cd} * ${cp.area} * speed^2 when full${lift}; cut above 0.5 lets it go, and so does losing this part; shells and beams that cross it tear it (${cp.health} health ${cp.nodes === 1 ? 'for the bag' : 'each panel'}) and fly on; outputs out (0 or 1) and full (0 to 1)`);
  }
  const boom = d.onDestroyed?.explode;
  const once = d.arming ? ' once armed' : '';
  if (d.arming) out.push('needs arming: safe until its arm input goes above 0.5 (a key or a script), then armed for good; unarmed it breaks without a blast, ignores hard hits and detonate; "armed": true in a blueprint starts it armed');
  if (boom) out.push(`explodes when destroyed${once}: ${boom.damage} damage at the center falling to 0 at ${boom.radius} m (halved by each part or box in the way), push ${boom.push} N s per cell out to ${boom.pushRadius} m`);
  if (d.sensor) {
    const cone = d.sensor.cone >= 360 ? 'all around' : `in a ${d.sensor.cone} degree cone toward its ${d.acts ?? 'N'} face`;
    out.push(`sensor: sees robots ${cone} out to ${d.sensor.range} m (terrain blocks it, robots do not); scripts read them in contacts and scan(id); on 0 switches it off`);
  }
  if (d.radio) out.push(`radio: shares what its robot's own sensors see with every robot of its team that has a working radio within ${d.radio.range} m (no relaying); shared robots join contacts with by "radio" (scan(id) still needs your own sensors); on 0 switches it off`);
  if (d.stretch) out.push(`stretches: "size": [w, h] on the placed part sets its hollow, ${d.stretch.min[0]} to ${d.stretch.max[0]} wide and ${d.stretch.min[1]} to ${d.stretch.max[1]} tall; ${d.stretch.massPerCell} kg per cell (the mass above is its default size)`);
  if (d.fabricate) {
    const hollow = hollowCells(d);
    const w = Math.max(...hollow.map((c) => c.x)) - Math.min(...hollow.map((c) => c.x)) + 1;
    const h = Math.max(...hollow.map((c) => c.y)) - Math.min(...hollow.map((c) => c.y)) + 1;
    const after = d.fabricate.clearAfter;
    const stuck = after === undefined ? 'a copy with a live core that never leaves the hollow blocks it for good' : `a copy still in the hollow ${after} s after it was let go is given up on and pushed out, as a piece with no core is after 1 s in the way`;
    out.push(`fabricator: builds its recipe (the part's "makes") in its hollow (${w} by ${h} by default): ${d.fabricate.joulesPerKg} J per kg plus what its containers hold, ${d.fabricate.secondsPerKg} s per kg for parts with no build time of their own (a recipe takes the sum over its parts; longer if its draw of ${d.powerDraw} J/s cannot pay for that); starts the next as soon as its hollow is clear; what it holds is off and out of your pool until released, so it leaves as full as it was built; release lets the finished one go (pushed out ${d.fabricate.separation} N s along its ${d.acts ?? 'N'} face); ${stuck}; outputs ready, progress (0 to 1), built`);
  }
  if (d.build !== undefined) out.push(`build time: ${d.build} s in a fabricator (a part without one takes the bay's seconds per kg times its mass)`);
  if (d.decoy) out.push(`decoy: lit for good once its ignite input goes above 0.5 (a key or a script), it burns ${d.decoy.burn} s and is gone; while it burns, every sensor that sees it takes it for the robot it was part of when lit (contacts and scan report that robot at the flare); burning reads 1`);
  if (d.jammer) out.push(`jammer: lit for good once its ignite input goes above 0.5 (a key or a script), attached or let go; it jams for ${d.jammer.seconds} s and is then spent and gone; while it jams, within ${d.jammer.radius} m of the pod a sensor sees nothing, and a sensor anywhere else sees no robot whose reference point (its core, else its center) is in the bubble${d.jammer.near !== undefined ? `, unless the sensor and what it looks at are within ${d.jammer.near} m of each other: up close a jam does nothing` : ''}; gun sights are not sensors; jamming reads 1`);
  if (d.smoke) out.push(`smoke pod: once its on input goes above 0.5 (a key or a script) it releases a cloud ${d.smoke.radius} m in radius where it is and is used up (gone without a blast); the cloud stays put (sinking 0.5 m/s) for ${d.smoke.seconds} s; while it lasts, sensors cannot see through it (contacts and scan): a robot is not seen when the line from the sensor touches the cloud, and a sensor or robot inside it is blind or hidden; shells and gun sights pass through`);
  if (d.laser) {
    const l = d.laser;
    out.push(`laser: while fire is above 0.5 and a core is in charge, it draws ${d.powerDraw} J/s and burns a beam straight out of its ${d.acts ?? 'N'} face: the first part within ${l.range} m (anyone's, friends and its own robot too) loses ${l.dps} health a second, in full whatever the part (armor too), times the share of energy granted (a brownout weakens it) and halved by each smoke cloud it crosses; terrain stops it; no push, no drop`);
    out.push(`laser sight: as a gun's, looking ${l.range} m from the barrel's end: sight, sightSide (0 nothing, 1 own robot, 2 friend, 3 enemy, 4 nobody's, 5 terrain), sightId, aim`);
  }
  if (d.cannon) {
    const c = d.cannon;
    out.push(`charged gun: hold fire and it charges for ${c.charge} s, drawing ${d.powerDraw} J/s (${d.powerDraw * c.charge} J a shot; a brownout charges it slower); let go before it is full and it drains back at the same rate, the energy flowing back into its robot, and it cannot charge again until it is empty; an empty pool drains it too; once full (charged reads 1) letting go fires, and holding costs nothing; held full for more than ${c.hold} s it backfires (pushed back ${c.backfire} N s, nothing fired); after a shot or a backfire it is dead for ${c.dead} s`);
    out.push(`its bolt: out of its ${d.acts ?? 'N'} face at ${c.speed} m/s, no spread, falls under gravity, flies ${c.life} s; it carries ${c.damage} damage: each part it meets loses what health it has, up to what the bolt has left, in full whatever the part (armor too), and the bolt carries on with the rest until it is spent (anyone's parts, friends and its own robot too); terrain stops it; ${c.width > 0 ? `${c.width} m across: it takes every part its width touches` : 'a line: one part at a time'}; ${c.recoil} N s of kick on firing, and the parts it hits share the same push`);
    out.push(`charged gun sight: as a gun's, looking ${c.range} m from the barrel's end: sight, sightSide (0 nothing, 1 own robot, 2 friend, 3 enemy, 4 nobody's, 5 terrain), sightId, aim; and charged (0 to 1)`);
  }
  if (d.gun) {
    const g = d.gun;
    out.push(`gun: while fire is above 0.5, ${g.rate} shells a second out of its ${d.acts ?? 'N'} face at ${g.speed} m/s; a shell falls under gravity, takes ${g.damage} off the first part it hits (anyone's, friends and its own robot too) and is gone after ${g.life} s; each leaves up to ${g.spread} degrees off the barrel's line (center weighted, the same every replay); ${g.recoil} N s of kick per shot; no energy`);
    out.push(`gun sight: looks ${g.range} m straight out of the barrel: sight (meters to the first thing, ${g.range} for nothing), sightSide (0 nothing, 1 own robot, 2 friend, 3 enemy, 4 nobody's, 5 terrain), sightId (the robot's contact id), aim (the barrel's world angle, radians)`);
  }
  if (d.shellDamage !== undefined) out.push(`armor: takes ${d.shellDamage} of a shell's damage (${Math.ceil(d.health / (5 * d.shellDamage))} hits from a 5 damage shell); blasts hurt it in full`);
  if (d.beamDamage !== undefined) out.push(`armor: takes ${d.beamDamage} of a laser beam's damage`);
  if (d.heat !== undefined) {
    const warms = d.heat.make > 0 ? `${d.heat.make} J/s at full beam` : `${d.heat.shot} J a shot`;
    out.push(`heat (world rule Heat): warms by ${warms}, holds ${d.heat.hold} J, sheds ${d.heat.shed} J/s itself when full; past half full it works slower, down to nothing when full`);
  }
  if (d.radiator !== undefined) out.push(`radiator (world rule Heat): sheds up to ${d.radiator.shed} J/s from the hot lasers and guns of its robot (turrets too, no pipes, any distance), shared by how hot each is; only while the cell its fins face (${d.acts ?? 'N'}) holds none of its robot's parts`);
  if (d.solar) out.push(`solar: adds ${d.solar.power} J/s (times the cosine of the angle between its ${d.acts ?? 'N'} face and straight up, nothing when level or down) to its chunk's energy pool while its ${d.acts ?? 'N'} face points up; it fills batteries, cells, and cores up to their capacity; no inputs or outputs`);
  if (d.reactor) {
    const r = d.reactor;
    out.push(`reactor: makes ${r.power} J/s into its pool, core in charge or not, and nothing when the pool is full; past that, when the pool cannot pay, up to ${r.cap} times its rating, the batteries going first`);
    out.push(`push (0 to ${r.cap}, holds until changed, a key or a script): 0 automatic; 1 to ${r.cap} runs it at that many times its rating even with charge left; under 1 keeps it to its rating`);
    out.push(`over its rating heat climbs toward ((load - 1) / ${r.cap - 1}) squared, time constant ${r.tau} s, and it cooks ${r.burn} times heat health a second: fuses burn out first (batteries, full or empty, nearest to burnt out first), then the biggest draw loses health; outputs heat (0 to 1) and load (times its rating)`);
    if (r.blast) out.push(`hot blast: destroyed at heat h, whatever destroyed it, h times this adds to the blast above: ${r.blast.damage} damage, ${r.blast.radius} m, push ${r.blast.push} N s, ${r.blast.pushRadius} m (at heat 1, ${(boom?.damage ?? 0) + r.blast.damage} damage out to ${(boom?.radius ?? 0) + r.blast.radius} m)`);
  }
  if (d.fuse) out.push(`fuse: a reactor run past its rating burns this out first; burnt out it holds no charge and stays on as structure, and only hits can destroy it`);
  if (d.charge) out.push(`distance charge: once armed it goes off (the blast above, then it is gone) when any part of a robot of another team comes within ${d.charge.radius} m (a flare counts as the robot it stands in for; friends and wrecks do not set it off), or on a detonate pulse${d.charge.crash !== undefined ? `, or when a hit knocks its body over ${d.charge.crash} m/s (a ram; a shell never does)` : ''}; destroyed any other way (shot, caught in a blast) it breaks as a dud, without a blast; no impact fuze`);
  if (d.grapple) {
    const g = d.grapple;
    out.push(`grapple: fire above 0.5 with no rope out throws a sticky end out of its ${d.acts ?? 'N'} face at ${g.speed} m/s (plus its own speed); it falls as it flies, pays out up to ${g.maxLength} m of rope, and sticks to the first thing it touches (another robot's part, debris, a loose block, or the ground; never its own robot); the rope is then tied, ${g.minLength} to ${g.maxLength} m long, as long as the distance at the touch; a taut rope tows what is on the other end`);
    out.push(`grapple rope: pulls at most ${g.strength} N; stretched over ${g.snap} m past its length (something pulls harder) it snaps; it has ${g.rope} health of its own, and shells, beams and blasts that cross it burn it (at 0 it is cut there); reel (-1 to 1, positive pulls in) shortens it up to ${g.reelSpeed} m/s (taking up slack first), negative pays it out; release above 0.5 lets go (and wins over fire on the same tick); a rope let go, cut, snapped, or thrown at nothing for 4 s comes home at ${g.reelSpeed * 6} m/s before the next throw; outputs hooked (0 or 1), length (meters out, 0 with none) and ready (1 when fire would throw now); no energy`);
  }
  if (d.impact) out.push(`${d.arming ? 'once armed, ' : ''}breaks when a hit stops it by more than ${d.impact.speed} m/s (a fall of about ${((d.impact.speed * d.impact.speed) / (2 * G)).toFixed(1)} m)`);
  if (d.crash?.safe !== undefined) out.push(`crash damage from hits over ${d.crash.safe} m/s (a fall of about ${((d.crash.safe * d.crash.safe) / (2 * G)).toFixed(1)} m; others 12)`);
  if (d.crash?.hardness !== undefined) out.push(`crash hardness ${d.crash.hardness} (others 1): against a part of hardness 1 it takes ${fractionText(1 / (1 + d.crash.hardness))} of the hit's energy, the other part the rest`);
  return out;
}

/** Every part definition, in builder palette order (M7: so nobody reads JSON defs to design). */
export function partRows(registry: PartRegistry): PartRow[] {
  return registry.list().map((d, i) => ({
    key: KEYS[i] ?? '',
    id: d.id,
    legend: Object.entries(DEFAULT_LEGEND)
      .filter(([, e]) => e.part === d.id)
      .sort((a, b) => (a[1].rot ?? 0) - (b[1].rot ?? 0))
      .map(([t]) => t),
    mass: d.mass,
    health: d.health,
    faces: d.footprint[0]?.faces ?? [],
    power: d.powerDraw,
    details: details(d),
  }));
}

/** A share as a small fraction where it is one (1/7), else a percentage. */
function fractionText(x: number): string {
  const n = Math.round(1 / x);
  return Math.abs(1 / n - x) < 1e-9 ? `1/${n}` : `${(100 * x).toFixed(0)}%`;
}

export function formatParts(rows: readonly PartRow[]): string {
  const head = ['key', 'part', 'legend', 'mass kg', 'health', 'attaches', 'power J/s'];
  const cells = rows.map((r) => [r.key, r.id, r.legend.join(' ') || '-', String(r.mass), String(r.health), r.faces.join(' '), String(r.power)]);
  const widths = head.map((h, i) => Math.max(h.length, ...cells.map((c) => (c[i] ?? '').length)));
  const line = (c: readonly string[]): string => c.map((v, i) => v.padEnd(widths[i] ?? 0)).join('  ').trimEnd();
  const out = [
    'Parts, in builder palette order. One cell is 1 m. Faces are at rotation 0 (N up); rotations are counterclockwise.',
    'Legend arrows point the way a part acts (T^ pushes up, D> releases right, W sits below what it mounts to).',
    `Crash damage: a hit hurts the parts near where it lands, most at the contact and none past ${CRASH_REACH} m from it (armor that deep protects). The energy a contact takes out of a hit is shared by the two touching parts by hardness (the softer takes more; terrain is infinitely hard), and each side feels its share spread over its own mass: past ${CRASH_SAFE} m/s (a body stopped dead against the ground at that speed) it hurts.`,
    '',
    line(head),
  ];
  rows.forEach((r, i) => {
    out.push(line(cells[i] ?? []));
    for (const d of r.details) out.push(`     ${d}`);
  });
  return out.join('\n');
}
