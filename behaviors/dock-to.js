// @behavior Dock to
// @about Flies a small drone home to an open dock socket by its dock plug and docks, CLANK. K turns docking on and off; with it off it just hovers. W and S move the height, A and D the hover point.
// @version 1
// @slot lift throttle "what lifts" required many owns guess up
// @slot level spin "what levels" optional many owns
// @slot plug latch "the dock plug" required one owns guess has:bearing
// @note It reads the plug's range and bearing to the nearest open socket and the way the plug faces, and comes in along that face from 3 m out, then straight in. The socket's magnets do the last meters.
// @note Docked, this robot's core sleeps and the robot it docked into flies it. Let go (released, or the seam shot), the script starts again from setup.
// @note It levels by running the lifters on one side harder, with "what levels" helping.
//
// The plug's `range` and `bearing` say where the nearest latching socket of its key is (a sensor: a jammer or smoke
// blinds it). The plug's face points along `angle + (rot + spec.acts)`, so the core must end where the plug's face
// sits on the socket: the socket point less the plug's offset from the core.

const climb = param('climb', 3, { min: 0.5, max: 10 }); // m/s the hover height moves while W or S is held
const lean = param('lean', 0.35, { min: 0, max: 1 }); // radians it leans at most to fly sideways
const latchAt = param('latchAt', 7, { min: 1, max: 50 }); // m from the socket it latches its plug

function setup() {
  state.want = true;
  state.base = 0.5;
  state.hold = { x: self.pos.x, y: Math.max(self.pos.y, 4) };
}

function fly(tx, ty, gain) {
  const err = clamp(ty - self.pos.y, -4, 4);
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  const lift = clamp(state.base + 0.2 * err - 0.35 * self.vel.y, 0, 1);
  const dx = clamp(tx - self.pos.x, -8, 8);
  const want = clamp(-gain * dx + 0.3 * self.vel.x, -lean, lean);
  const turn = clamp(4 * (want - self.angle) - 1.5 * self.angVel, -1, 1);
  const c = Math.cos(self.angle);
  const s = Math.sin(self.angle);
  const lifters = parts.filter((p) => p.tags.includes('lift'));
  let mx = 0;
  for (const p of lifters) mx += c * (p.mid.x - self.pos.x) + s * (p.mid.y - self.pos.y);
  mx = lifters.length > 0 ? mx / lifters.length : 0;
  let span = 0.5;
  const along = lifters.map((p) => {
    const x = c * (p.mid.x - self.pos.x) + s * (p.mid.y - self.pos.y) - mx;
    span = Math.max(span, Math.abs(x));
    return x;
  });
  lifters.forEach((p, i) => set(p.id, 'throttle', clamp(lift + 0.25 * turn * along[i] / span, 0, 1)));
  set('level', 'spin', -turn);
}

function tick() {
  if (keys.pressed('k')) state.want = !state.want;
  if (keys.down('w')) state.hold.y += climb * dt;
  if (keys.down('s')) state.hold.y -= climb * dt;
  if (keys.down('a')) state.hold.x -= 4 * dt;
  if (keys.down('d')) state.hold.x += 4 * dt;
  const plug = parts.find((p) => p.tags.includes('plug'));
  const open = plug !== undefined && get('plug', 'open') > 0.5;
  if (!state.want || !open || !plug) {
    fly(state.hold.x, state.hold.y, 0.1);
    set('plug', 'latch', 0);
    return;
  }
  const face = plug.angle + ((plug.rot + plug.spec.acts) * Math.PI) / 180;
  const fx = Math.cos(face);
  const fy = Math.sin(face);
  const range = get('plug', 'range');
  const bearing = get('plug', 'bearing');
  const m = plug.mid;
  const sx = m.x + 0.5 * fx + range * Math.cos(bearing);
  const sy = m.y + 0.5 * fy + range * Math.sin(bearing);
  const back = range > 3.5 ? 3 : 0.3;
  fly(sx - (m.x + 0.5 * fx - self.pos.x) - back * fx, sy - (m.y + 0.5 * fy - self.pos.y) - back * fy, 0.14);
  set('plug', 'latch', range < latchAt ? 1 : 0);
  // Remember where it was, so it hovers there if the socket closes.
  state.hold = { x: self.pos.x, y: self.pos.y };
}
