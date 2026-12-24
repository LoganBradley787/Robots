// Mole: bores under the enemy and blows its demolition charge under it, so the ground it stands on is blown out from
// below. It goes under at once (sight does not pass through the ground, so nothing sees it coming), down at `dive` to
// `depth`, levels off, and in the last stretch climbs toward `under` m below the surface before it blows. The bore is
// wider than the mole, but a sharp bend still jams it, so every change of pitch is eased (`turn`). Pitch comes from
// two pairs of boosters (nose down with tail up, and the other way): nothing else holds it in a tunnel.
const depth = param('depth', 5, { min: 2, max: 60 }); // m under its start height it tunnels at
const lead = param('lead', 400, { min: 5, max: 5000 }); // m before the enemy it starts boring down
const target = param('target', 0, { min: -5000, max: 5000 }); // world x of the enemy; 0: the mirror of its start, where a duel puts the enemy (it has no radar: smoke took its place)
const mid = param('mid', 4, { min: 0, max: 20 }); // m from the core to the mole's middle
const dive = param('dive', 0.3, { min: 0.05, max: 1.1 }); // rad down while going down, up while coming up
const steep = param('steep', 1.1, { min: 0.05, max: 1.1 }); // rad up at most in the last climb: a steep bend can jam its nose in its own bore
const under = param('under', 3, { min: 0, max: 30 }); // m under its start height it blows at
const turn = param('turn', 0.06, { min: 0.005, max: 2 }); // rad/s the bore bends at most
const trim = param('trim', 0.1, { min: -0.3, max: 0.3 }); // rad nose up it runs level at
const bore = param('bore', 5, { min: 0.5, max: 10 }); // m/s it pushes at underground (at 3 its tunnel broke into the burrow's foxhole from the side and the burrow lasered it down the tunnel; 5 and 6 won from 60 to 250 m)

const sway = param('sway', 0.15, { min: 0, max: 0.5 }); // rad its nose swings either way as it bores, so its drills cut a hole a little taller than they are
const beat = param('beat', 10, { min: 0, max: 40 }); // rad/s of that swing

function setup() {
  state.top = self.pos.y;
  state.phase = 'drive';
  state.tx = target !== 0 ? target : -self.pos.x;
  state.want = 0;
  state.still = 0;
  state.dodge = 0;
}

// Pitch to `want` (radians, nose up positive, whichever way the mole faces).
function pitch(want, dir) {
  const err = want * dir - self.angle;
  const u = 6 * err - 2.5 * self.angVel;
  const down = clamp(-u * dir, 0, 1);
  const up = clamp(u * dir, 0, 1);
  set('noseDown', 'throttle', down);
  set('tailUp', 'throttle', down);
  set('noseUp', 'throttle', up);
  set('tailDown', 'throttle', up);
}

function push(speed, dir) {
  const v = self.vel.x * dir;
  set('push', 'throttle', clamp(0.4 + 0.5 * (speed - v), 0, 1));
}

// Eases the wanted pitch toward `to` by at most `turn` rad/s: a bore bends gently or the mole jams in it.
function ease(to, k) {
  const step = turn * k * dt;
  state.want += clamp(to - state.want, -step, step);
  return state.want;
}

function tick() {
  const dir = state.tx >= self.pos.x ? 1 : -1;
  // From the mole's middle, `mid` m ahead of its core (the core sits near the tail).
  const dx = Math.abs(state.tx - (self.pos.x + dir * mid));
  const deep = state.top - self.pos.y;
  const passed = (state.tx - (self.pos.x + dir * mid)) * dir < 0;
  if (state.phase === 'drive') {
    push(8, dir);
    set('drill', 'on', 0);
    pitch(0, dir);
    if (dx < lead) {
      // Smoke over the spot it goes under at: nothing sees it dive, and underground the ground hides it.
      set('smoke', 'on', 1);
      state.phase = 'down';
      state.want = 0;
      state.still = 0;
      log('boring down at x ' + self.pos.x.toFixed(1));
    }
    return;
  }
  if (state.phase === 'blow') {
    set('push', 'throttle', 0);
    set('drill', 'on', 0);
    pitch(0, dir);
    set('charge', 'arm', 1);
    if (time - state.at > 0.5) set('charge', 'detonate', 1);
    return;
  }
  push(bore, dir);
  set('drill', 'on', 1);
  set('smoke', 'on', 0);
  // Down to `depth` at `dive`, level there, and in the last stretch come up at `dive` toward `under` m below the
  // enemy's ground. Each change of pitch eased in.
  const rise = Math.max(0, deep - under) / Math.tan(dive);
  let to;
  // The turn up is eased too: start it the distance the bend takes early.
  const climb = dx < rise + (dive / turn) * 2 + 2;
  // In the last stretch, aim the nose at the spot `under` m below the enemy's ground: steeper the deeper and
  // nearer it is, so a mole that went too deep (a dodge, an overshoot) still comes up under the enemy, not past it.
  if (climb) to = clamp(Math.atan2(deep - under, Math.max(dx, 1)), dive, steep);
  // Going down, the bend to level takes `-want / turn` s, and it keeps sinking through it (about half its sink
  // rate on average): start the bend that much early, or it ends several meters under `depth`.
  else if (deep < depth - 1 - 0.5 * Math.max(0, -self.vel.y) * Math.max(0, -state.want) / turn) to = -dive;
  // Level: the bore is wider than the mole, which rests on its floor, so a level drill cuts under it and it sinks a
  // cell at a time. A little nose up (`trim`) keeps the drill's middle above the mole's, and the floor where it is.
  else to = clamp(trim + (deep - depth) * 0.1, -0.1, 0.25);
  // Held up: a bend it jams in, or the enemy's own parts in the way.
  state.still = Math.abs(self.vel.x) + Math.abs(self.vel.y) < 0.3 ? state.still + dt : 0;
  // Under the enemy, past it, or held up right under it (within 4 m: held up 10 m short, the charge only killed the
  // mole): blow it there. Its drill does most of the work by then; the charge finishes what is left.
  // Too deep to hurt it when right under it: keep climbing until up, held up, or well past.
  const low = deep > under + 3;
  const past = (state.tx - (self.pos.x + dir * mid)) * dir < -6;
  if ((dx < 1.5 && !low) || (passed && !low) || past || (state.still > 2 && dx < 4)) {
    state.phase = 'blow';
    state.at = time;
    log('under the enemy at x ' + self.pos.x.toFixed(1) + ', depth ' + deep.toFixed(1));
    return;
  }
  // Held up anywhere else: pitch hard the other way from how it was pitched, at once, for a while, to ride over or
  // under it or straighten out of the bend.
  if (time < state.dodge) state.want = to = state.dodgeTo;
  else if (state.still > 3) {
    // A dodge that did not get it through is tried the other way. Close to the enemy only ever up: a dodge down
    // there leaves it too deep to come up in time (the climb aims it back up from wherever it ends).
    let down = (state.want > 0 && !climb) || deep < 2;
    if (state.dodgeTo !== undefined && Math.abs(self.pos.x - state.dodgeX) < 2) down = state.dodgeTo > 0;
    if (dx < 10) down = false;
    state.dodgeTo = down ? -dive : dive;
    state.dodgeX = self.pos.x;
    state.dodge = time + 4;
    state.still = 0;
    log('stuck at x ' + self.pos.x.toFixed(1) + ': pitching ' + (state.dodgeTo > 0 ? 'up' : 'down'));
  }
  pitch((time < state.dodge ? to : ease(to, climb ? 3 : 1)) + sway * Math.sin(beat * time), dir);
  if (state.phase === 'down' && to >= 0) {
    state.phase = 'under';
    log('tunneling at depth ' + deep.toFixed(1));
  }
}
