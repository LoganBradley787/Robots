// Tender drone: a small gun drone. Let go by its tender it flies out and fights from the enemy's side its turret faces
// (the turret sits on its right as built: on its left when deployed flipped).
// When its battery runs low or it has been hurt, it flies home: its port reads the range and bearing to the nearest
// open port and the way that port faces, and it comes up under it; the magnets do the last meters (CLANK). Docked, its
// core sleeps and the tender mends and charges it; let go again, this script starts over.

const height = param('height', 16, { min: 3, max: 60 }); // m over the ground it fights from
const stand = param('stand', 18, { min: 0, max: 100 }); // m to the side of the enemy it holds
const low = param('low', 0.4, { min: 0, max: 1 }); // battery share it goes home at
const hurtAt = param('hurtAt', 2, { min: 1, max: 20 }); // hurt parts it goes home with
const lean = param('lean', 0.2, { min: 0, max: 1 }); // radians it leans at most to fly sideways

function setup() {
  state.base = 0.6;
  state.side = 0;
  state.mode = 'out';
  state.hurt = 0;
  state.home = { x: self.pos.x, y: self.pos.y };
}

function fly(tx, ty, gain) {
  const err = clamp(ty - self.pos.y, -4, 4);
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  const lift = clamp(state.base + 0.2 * err - 0.35 * self.vel.y, 0, 1);
  const dx = clamp(tx - self.pos.x, -10, 10);
  const want = clamp(-gain * dx + 0.4 * self.vel.x, -lean, lean);
  state.trim = clamp((state.trim ?? 0) + 0.5 * (want - self.angle) * dt, -0.5, 0.5);
  const turn = clamp(4 * (want - self.angle) - 1.5 * self.angVel + state.trim, -1, 1);
  // Level by pushing harder on the side that must rise: the turret on one side makes it heavier there.
  const c = Math.cos(self.angle);
  const s = Math.sin(self.angle);
  const lifters = parts.filter((p) => p.tags.includes('lift'));
  let span = 0.5;
  const along = lifters.map((p) => {
    const m = p.mid;
    const x = c * (m.x - self.pos.x) + s * (m.y - self.pos.y);
    span = Math.max(span, Math.abs(x));
    return x;
  });
  lifters.forEach((p, i) => set(p.id, 'throttle', clamp(lift + 0.4 * turn * along[i] / span, 0, 1)));
  set('gyro', 'spin', -turn);
}

function tick() {
  // Out of its tender's way first: down and clear for a second and a half.
  if (self.age < 1.5) {
    set('port', 'latch', 0);
    fly(state.home.x, state.home.y - 6, 0.08);
    return;
  }
  if (Math.floor(self.age * 2) !== state.looked) {
    state.looked = Math.floor(self.age * 2);
    state.hurt = own({ hurt: true }).length;
  }
  const charge = self.energy.capacity > 0 ? self.energy.stored / self.energy.capacity : 0;
  if (state.mode === 'out' && (charge < low || state.hurt >= hurtAt)) {
    state.mode = 'home';
    log(`going home (${Math.round(100 * charge)}% charge, ${state.hurt} hurt parts)`);
  }
  if (state.mode === 'home') return home();
  set('port', 'latch', 0);
  const enemy = contacts.find((c) => c.side === 'enemy' && c.core);
  if (!enemy) {
    fly(self.pos.x + clamp(-self.pos.x, -10, 10), height, 0.08);
    return;
  }
  // The side its gun faces: where the gun is, from its core.
  const gun = parts.find((p) => p.tags.includes('gun-turret1.gun'));
  const side = gun && gun.mid.x < self.pos.x ? 1 : -1;
  // Keep clear of friends (the other drone goes for the same spot): stack above or below one closer than 8 m.
  let ty = Math.max(height, enemy.pos.y);
  for (const c of contacts) if (c.side === 'friend' && c.distance < 8) ty += self.pos.y >= c.pos.y ? 5 : -5;
  fly(enemy.pos.x + side * stand, ty, 0.08);
}

/** Up under the nearest open port, along the way it faces; latched from 7 m. */
function home() {
  const port = parts.find((p) => p.tags.includes('port'));
  if (!port || get('port', 'open') < 0.5) {
    // No open port in sight: back toward where it left from, high.
    set('port', 'latch', 0);
    fly(state.home.x, state.home.y - 4, 0.08);
    return;
  }
  const face = port.angle + ((port.rot + port.spec.acts) * Math.PI) / 180;
  const fx = Math.cos(face);
  const fy = Math.sin(face);
  const range = get('port', 'range');
  const bearing = get('port', 'bearing');
  const m = port.mid;
  // The other port's face, and where the core must be for this port's face to meet it, backed off while far.
  const sx = m.x + 0.5 * fx + range * Math.cos(bearing);
  const sy = m.y + 0.5 * fy + range * Math.sin(bearing);
  const off = range > 3.5 ? 3 : 0.3;
  // Quick while far, gentle close in: the magnets want it slow.
  fly(sx - (m.x + 0.5 * fx - self.pos.x) - off * fx, sy - (m.y + 0.5 * fy - self.pos.y) - off * fy, range > 15 ? 0.35 : 0.14);
  set('port', 'latch', range < 7 ? 1 : 0);
}
