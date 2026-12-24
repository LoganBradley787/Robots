// Leech: a drill drone that gets on a robot and stays on. It flies to a spot over the nearest enemy its radar sees,
// comes down onto it drill first, and once the drill bites it holds on: it eases off its propellers so its own weight
// presses the drill in, and keeps leaning over the enemy as it moves. A drill grinds through any part in a fixed time,
// armor included, so staying on is what counts. Shaken off (nothing bitten for a while), it climbs and tries again.
// No keys: it runs from deploy. Home: it hovers where it was put until it sees something.

const lift = param('lift', 120, { min: 10, max: 1000 }); // N, one propeller's full push
const over = param('over', 14, { min: 2, max: 40 }); // m over the enemy's core it lines up at before coming down
const speed = param('speed', 10, { min: 1, max: 40 }); // m/s, fastest it flies sideways
const sink = param('sink', 3, { min: 0.5, max: 10 }); // m/s it comes down onto the enemy
const press = param('press', 0.6, { min: 0, max: 1 }); // share of its hover throttle it keeps while on (the rest of its weight presses the drill in)
const lean = param('lean', 0.45, { min: 0, max: 1 }); // radians, most it leans to fly sideways
const lineUp = param('lineUp', 1.5, { min: 0.2, max: 10 }); // m: this close sideways over the enemy it starts down
const still = param('still', 0.5, { min: 0.05, max: 5 }); // m/s: it starts down only when its sideways speed is this close to the enemy's
const letGo = param('letGo', 1.5, { min: 0.2, max: 10 }); // s with nothing bitten while on before it climbs and tries again

function setup() {
  state.home = { x: self.pos.x, y: self.pos.y };
  const props = parts.filter((p) => p.type === 'propeller').length;
  state.base = props > 0 ? clamp((self.mass * 9.81) / (props * lift), 0, 1) : 0.5;
  state.phase = 'find';
  state.idle = 0;
}

// Throttle toward height `y`, learning the throttle that hovers.
function height(y) {
  const err = y - self.pos.y;
  state.base = clamp(state.base + 0.05 * err * dt, 0.05, 1);
  return clamp(state.base + 0.15 * err - 0.3 * self.vel.y, 0, 1);
}

// Lean to fly at sideways speed `vx` (counterclockwise positive), on throttle `h`: the left and right propellers push
// unevenly to turn it, the gyro helps.
function fly(h, vx) {
  const want = clamp(-0.06 * (vx - self.vel.x), -lean, lean);
  const turn = clamp(3 * (want - self.angle) - 2 * self.angVel, -1, 1);
  const u = 0.25 * turn;
  set('lprop', 'throttle', clamp(h - u, 0, 1));
  set('rprop', 'throttle', clamp(h + u, 0, 1));
  set('stab', 'spin', -turn);
}

function tick() {
  const enemy = contacts.find((c) => c.side === 'enemy' && c.core);
  const biting = parts.some((p) => p.type === 'drill' && p.out.biting > 0);
  if (!enemy) {
    set('drill', 'on', 0);
    fly(height(state.home.y), clamp(0.4 * (state.home.x - self.pos.x), -speed, speed));
    state.phase = 'find';
    return;
  }
  const dx = enemy.pos.x - self.pos.x;
  // Fly over it, matching its own sideways speed so a moving target does not leave it behind.
  const vx = clamp(enemy.vel.x + 0.5 * dx, -speed, speed);
  if (state.phase === 'find') {
    set('drill', 'on', 0);
    fly(height(enemy.pos.y + over), vx);
    if (Math.abs(dx) < lineUp && Math.abs(self.vel.x - enemy.vel.x) < still) {
      state.phase = 'down';
      state.idle = 0;
      log('over the enemy at x ' + self.pos.x.toFixed(1) + ': coming down');
    }
    return;
  }
  set('drill', 'on', 1);
  if (state.phase === 'down') {
    // Down at `sink` m/s, still lined up; the drill is on from here so it bites on the way in.
    const err = -sink - self.vel.y;
    fly(clamp(state.base + 0.1 * err, 0, 1), vx);
    state.idle = biting ? 0 : state.idle + dt;
    if (biting) {
      state.phase = 'on';
      state.idle = 0;
      log('drilling at x ' + self.pos.x.toFixed(1));
    }
    // Pushed aside, or sat on something its drill does not reach: up and line up again.
    if (Math.abs(dx) > 4 * lineUp || state.idle > 2 * letGo) {
      state.phase = 'find';
      state.idle = 0;
    }
    return;
  }
  // On: part of its weight on the drill, leaning to stay over the enemy as it moves.
  fly(state.base * press, vx);
  state.idle = biting ? 0 : state.idle + dt;
  if (state.idle > letGo) {
    state.phase = 'find';
    state.idle = 0;
    log('shaken off at x ' + self.pos.x.toFixed(1) + ': trying again');
  }
}
