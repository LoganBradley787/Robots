// Trinity drone (a wing or the belly of Trinity): its own pilot, which runs only while it is apart. Docked, its core
// sleeps and the hull flies it. Woken (burst off the hull, or its seam shot), it first steadies itself, fights on its
// own (each gun fires when its sight sees an enemy), and when the hull opens its socket again it flies home and docks.
// Docking is generic: it reads its plug's range and bearing, and the way its own plug faces, and comes in along it.

const roam = param('roam', 6, { min: 0, max: 60 }); // s it fights on its own after waking before it looks for home
const lean = param('lean', 0.35, { min: 0, max: 1 }); // radians of lean when it flies sideways
const out = param('out', 7, { min: 0, max: 40 }); // m it flies away from its plug's side when it wakes

function setup() {
  state.woke = time;
  state.base = 0.5;
  // Away from whatever it was docked to: out the other way from its plug, 7 m, and a little up.
  const plug = parts.find((p) => p.type === 'dockplug');
  const face = plug ? plug.angle + ((plug.rot + plug.spec.acts) * Math.PI) / 180 : Math.PI / 2;
  state.hold = { x: self.pos.x - out * Math.cos(face), y: Math.max(self.pos.y - out * Math.sin(face) + 1, 5) };
}

function fly(tx, ty, gain) {
  const err = clamp(ty - self.pos.y, -4, 4);
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  const lift = clamp(state.base + 0.2 * err - 0.35 * self.vel.y, 0, 1);
  const dx = clamp(tx - self.pos.x, -8, 8);
  const want = clamp(-gain * dx + 0.3 * self.vel.x, -lean, lean);
  const turn = clamp(4 * (want - self.angle) - 1.5 * self.angVel, -1, 1);
  // Level by pushing harder on the side that must rise, and with the gyro.
  const c = Math.cos(self.angle);
  const s = Math.sin(self.angle);
  let mx = 0;
  let n = 0;
  const props = parts.filter((p) => p.type === 'propeller');
  for (const p of props) {
    mx += c * (p.mid.x - self.pos.x) + s * (p.mid.y - self.pos.y);
    n++;
  }
  mx = n > 0 ? mx / n : 0;
  let span = 0.5;
  const along = props.map((p) => {
    const x = c * (p.mid.x - self.pos.x) + s * (p.mid.y - self.pos.y) - mx;
    span = Math.max(span, Math.abs(x));
    return x;
  });
  props.forEach((p, i) => set(p.id, 'throttle', clamp(lift + 0.25 * turn * along[i] / span, 0, 1)));
  set('gyro', 'spin', -turn);
}

function guns() {
  for (const p of parts) if (p.type === 'gun') set(p.id, 'fire', p.out.sightSide === 3 ? 1 : 0);
}

function tick() {
  guns();
  const open = get('plug', 'open') > 0.5;
  const t = time - state.woke;
  if (t < roam || !open) {
    // Steady, then drift in a slow figure where it woke.
    fly(state.hold.x + 2 * Math.sin(t * 0.6), state.hold.y + 1 * Math.sin(t * 1.1), 0.1);
    set('plug', 'latch', 0);
    return;
  }
  // Home: the socket's clamp is `range` along `bearing` from the plug's face. Come in along the way the plug faces,
  // from 3 m out, then straight in.
  const plug = parts.find((p) => p.type === 'dockplug');
  if (!plug) return;
  const face = plug.angle + ((plug.rot + plug.spec.acts) * Math.PI) / 180;
  const fx = Math.cos(face);
  const fy = Math.sin(face);
  const range = get('plug', 'range');
  const bearing = get('plug', 'bearing');
  const m = plug.mid;
  const sx = m.x + 0.5 * fx + range * Math.cos(bearing);
  const sy = m.y + 0.5 * fy + range * Math.sin(bearing);
  // Where the core must be for the plug's face to sit on the socket, backed off along the face while far.
  const back = range > 3.5 ? 3 : 0.3;
  const cx = sx - (m.x + 0.5 * fx - self.pos.x) - back * fx;
  const cy = sy - (m.y + 0.5 * fy - self.pos.y) - back * fy;
  fly(cx, cy, 0.14);
  set('plug', 'latch', range < 7 ? 1 : 0);
}
