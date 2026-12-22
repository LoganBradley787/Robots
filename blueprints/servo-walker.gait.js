// Gait for a robot whose legs are two rotators each: a hip on the hull and a knee carried by the hip (the knee's `on`
// is its hip). Every hip with a knee is a leg; the script finds them, measures them, and walks them, placing each foot
// by two-link IK and setting the rotators' `target`. The legs walk in two groups that take turns (every other leg from
// the front). With a leg shot off the groups are drawn again from the legs left. (A wave gait, one foot up at a time,
// was tried for three legs: lifting either end leg left the other two not straddling the weight, and it fell over.)
// No leg parts: the rotators are servos while `target` is written.
// Knees point the way it walks (it walks far better that way): to turn around it stops and swings its knees round
// through straight, two legs at a time with their feet lifted while the other two stand, then walks off.
// D walks right, A walks left, W stands taller, S crouches.
const speed = param('speed', 0.6, { min: 0.1, max: 4 }); // steps per second
const step = param('step', 0.32, { min: 0.05, max: 0.6 }); // step length as a share of the leg's reach
const lift = param('lift', 0.12, { min: 0, max: 0.4 }); // how high a foot lifts, as a share of the leg's reach
const duty = param('duty', 0.62, { min: 0.5, max: 0.9 }); // share of a cycle each foot is on the ground
const stand = param('stand', 0.86, { min: 0.6, max: 0.98 }); // how far below the hip the foot stands, as a share of reach
const level = param('level', 1.0, { min: 0, max: 4 }); // how hard it keeps the hull level (m of leg per radian of tilt per m from the middle)

function setup() {
  state.phase = 0;
  state.dir = 0;
  state.height = stand;
  state.legs = null;
  // Which way the knees point: forward for walking right (+1), back for walking left (-1). Each group's own bend is
  // between while it swings its knees round.
  state.facing = 1;
  state.bends = [];
  state.flip = null; // { group, to } while a group swings its knees round
}

/** The legs, from the robot's parts as built: each hip, its knee, and their lengths. Found again when parts change. */
function legs() {
  if (state.legs && state.count === parts.length) return state.legs;
  const hips = parts.filter((p) => p.tags.includes('hip'));
  const out = [];
  const c = Math.cos(-self.angle);
  const s = Math.sin(-self.angle);
  for (const h of hips) {
    const k = parts.find((p) => p.on === h.id && p.tags.includes('knee'));
    if (!k) continue;
    // The foot: the farthest part carried by the knee.
    let foot = null;
    let far = -1;
    for (const p of parts) {
      if (p.on !== k.id) continue;
      const m = p.mid;
      const d = Math.hypot(m.x - k.pos.x, m.y - k.pos.y);
      if (d > far) {
        far = d;
        foot = p;
      }
    }
    if (!foot) continue;
    const hx = h.pos.x - self.pos.x;
    const hy = h.pos.y - self.pos.y;
    out.push({
      hip: h.id,
      knee: k.id,
      // Where the hip sits on the hull, in the hull's frame.
      x: c * hx - s * hy,
      l1: Math.hypot(k.pos.x - h.pos.x, k.pos.y - h.pos.y),
      l2: far + 0.5,
      range: h.spec.config.range,
      krange: k.spec.config.range,
    });
  }
  out.sort((a, b) => a.x - b.x);
  const groups = Math.min(2, out.length);
  out.forEach((l, i) => (l.group = i % 2));
  state.groups = groups;
  if (state.bends.length !== groups) {
    state.bends = [];
    for (let g = 0; g < groups; g++) state.bends.push(state.facing);
    state.flip = null;
  }
  state.legs = out;
  state.count = parts.length;
  return out;
}

/** Hip and knee angles (radians, 0 straight down, counterclockwise) that put the foot at (x, y) from the hip. */
function ik(l, x, y, bend) {
  const d = Math.min(Math.hypot(x, y), (l.l1 + l.l2) * 0.999);
  const cb = clamp((d * d - l.l1 * l.l1 - l.l2 * l.l2) / (2 * l.l1 * l.l2), -1, 1);
  // A negative knee angle puts the knee to the right of the hip-foot line: forward for walking right.
  const b = -bend * Math.acos(cb);
  const a = Math.atan2(x, -y) - Math.atan2(l.l2 * Math.sin(b), l.l1 + l.l2 * Math.cos(b));
  return { a, b };
}

function tick() {
  const want = (keys.down('d') ? 1 : 0) - (keys.down('a') ? 1 : 0);
  if (keys.down('w')) state.height = Math.min(0.97, state.height + 0.3 * dt);
  if (keys.down('s')) state.height = Math.max(0.6, state.height - 0.3 * dt);
  const list = legs();
  // Walking the way the knees point; the other way waits until they have flipped, one group after another.
  const facing = state.facing;
  if (!state.flip && want !== 0 && want !== facing && Math.abs(state.dir) < 0.02 && Math.abs(self.vel.x) < 0.3) state.flip = { group: 0, to: want };
  const f = state.flip;
  if (f) {
    const b = clamp(state.bends[f.group] + 2.5 * f.to * dt, -1, 1);
    state.bends[f.group] = b;
    if (b === f.to) {
      state.flip = f.group + 1 < state.groups ? { group: f.group + 1, to: f.to } : null;
      if (!state.flip) state.facing = f.to;
    }
  }
  const go = state.flip || (want !== 0 && want !== state.facing) ? 0 : want;
  // Ease the walking direction so a reverse is a slowdown, not a jolt.
  state.dir += clamp(go - state.dir, -2 * dt, 2 * dt);
  const moving = Math.abs(state.dir) > 0.01;
  if (moving) state.phase = (state.phase + speed * dt) % 1;
  const d = duty;
  const tilt = self.angle;
  const c = Math.cos(-tilt);
  const s = Math.sin(-tilt);
  for (const l of list) {
    const reach = l.l1 + l.l2;
    const p = (state.phase + l.group / state.groups) % 1;
    const half = 0.5 * step * reach * state.dir;
    let fx;
    let fy = -state.height * reach;
    if (!moving) fx = 0;
    else if (p < d) fx = half - (2 * half * p) / d;
    else {
      const u = (p - d) / (1 - d);
      fx = -half + 2 * half * (0.5 - 0.5 * Math.cos(Math.PI * u));
      fy += lift * reach * Math.sin(Math.PI * u);
    }
    // A leg swinging its knee round lifts its foot clear (most at straight, halfway round).
    const bend = state.bends[l.group];
    if (state.flip && state.flip.group === l.group) fy += 0.15 * reach * (1 - Math.abs(bend));
    // Level: a leg on the low side of a tilted hull reaches further down.
    fy -= level * tilt * l.x * 0.1 * reach;
    // From the world's frame (feet under the hips, ground level) into the hull's.
    const x = c * fx - s * fy;
    const y = s * fx + c * fy;
    const j = ik(l, x, y, bend);
    set(l.hip, 'target', clamp(j.a / l.range, -1, 1));
    set(l.knee, 'target', clamp(j.b / l.krange, -1, 1));
  }
}
