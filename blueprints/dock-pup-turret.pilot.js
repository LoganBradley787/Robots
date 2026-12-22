// Dock pup with a turret: the same pilot as dock-pup; its gun hangs on a rotator under it (a guest with a joint).
// Dock pup: a small drone with a port on its back. When it wakes (deployed, or let go by a mother) it first flies off
// on its own for a few seconds, then, whenever its port sees an open port, it flies up under it and latches. The
// port's magnets pull it the last few meters and it docks with a CLANK (its core sleeps until it is let go again).

const roam = param('roam', 4, { min: 0, max: 60 }); // s it flies on its own after waking before it looks for a port
const lean = param('lean', 0.35, { min: 0, max: 1 }); // radians of lean when it flies sideways

function setup() {
  state.woke = time;
  state.base = 0.5;
  // Away from the port it left: out to the side and down, clear of whoever let it go.
  state.away = { x: self.pos.x - 9, y: Math.max(self.pos.y - 3, 5) };
}

function fly(tx, ty, fast) {
  const err = clamp(ty - self.pos.y, -4, 4);
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  set('lift', 'throttle', clamp(state.base + 0.2 * err - 0.35 * self.vel.y, 0, 1));
  const dx = clamp(tx - self.pos.x, -8, 8);
  const want = clamp(-fast * dx + 0.3 * self.vel.x, -lean, lean);
  const turn = 4 * (want - self.angle) - 1.5 * self.angVel;
  set('gyro', 'spin', clamp(-turn, -1, 1));
}

function tick() {
  const open = get('port', 'open') > 0.5;
  const range = get('port', 'range');
  const bearing = get('port', 'bearing');
  if (time - state.woke < roam || !open) {
    // On its own: a lazy figure around where it woke.
    const t = time - state.woke;
    fly(state.away.x + 3 * Math.sin(t * 0.7), state.away.y + 1.5 * Math.sin(t * 1.3), 0.1);
    set('port', 'latch', 0);
    set('gun', 'fire', 0);
    return;
  }
  // The port's clamp face, from the port's own face; the port sits a meter above the core.
  const sx = self.pos.x + range * Math.cos(bearing);
  const sy = self.pos.y + 1.5 + range * Math.sin(bearing);
  // Come up from under it: aim 2 m below until roughly underneath.
  const under = Math.abs(sx - self.pos.x) > 1.2 && range > 3;
  fly(sx, sy - (under ? 3.5 : 1.2), 0.12);
  set('port', 'latch', range < 7 ? 1 : 0);
}
