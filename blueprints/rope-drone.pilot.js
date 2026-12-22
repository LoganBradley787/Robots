// Rope drone: a small hover drone with two grapples, one out the right side (tag `side`) and one underneath (tag
// `down`). It holds its height like the plain drone: W and S move the height, A and D lean it. H turns this script off.
// By hand (bindings): F throws the side rope, V throws the down rope, R reels in, T pays out, X lets go.
// `plan` picks what it does by itself (0 nothing, the keys only):
// - 1 hook: throws the side rope (again whenever it comes home empty), then reels in to `close` m and holds there.
// - 2 anchor: throws the down rope into the ground once, reels in or out to `short` m, then tries to fly off to the right at
//   `pullAt` s: the rope holds it and it swings round the anchor. It lets go at `freeAt` s and flies off.
// - 3 lift: throws the down rope onto what is under it, reels in to `hang` m, then climbs `up` m with it.
const plan = param('plan', 0, { min: 0, max: 3 });
const climb = param('climb', 3, { min: 0.5, max: 10 }); // m/s the target height moves while W or S is held
const lift = param('lift', 120, { min: 10, max: 1000 }); // N, one propeller's full push
const lean = param('lean', 0.35, { min: 0, max: 1 }); // radians of lean with A or D
const close = param('close', 3, { min: 1, max: 60 }); // m of rope it reels in to (hook)
const short = param('short', 5, { min: 1, max: 60 }); // m of rope it reels in to (anchor)
const pullAt = param('pullAt', 5, { min: 0, max: 600 }); // s: it tries to fly off (anchor)
const pullLean = param('pullLean', 0.2, { min: 0, max: 1 }); // radians it leans to fly off (anchor)
const freeAt = param('freeAt', 14, { min: 0, max: 600 }); // s: it lets go (anchor)
const hang = param('hang', 3, { min: 1, max: 60 }); // m of rope it reels in to (lift)
const up = param('up', 10, { min: 0, max: 100 }); // m it climbs once the load hangs (lift)

function setup() {
  state.target = self.pos.y;
  const props = parts.filter((p) => p.type === 'propeller').length;
  state.base = props > 0 ? clamp((self.mass * 9.81) / (props * lift), 0, 1) : 0.5;
  state.said = {};
  if (plan === 0) log('keys: W/S height, A/D lean, F throw side rope, V throw down rope, R reel in, T pay out, X let go');
}

function say(key, text) {
  if (state.said[key]) return;
  state.said[key] = true;
  log(text);
}

/** Reels a hooked rope in or out toward `want` m of rope; true once it is there. */
function reelTo(tag, want) {
  const len = get(tag, 'length');
  set(tag, 'reel', len > want + 0.1 ? 1 : len < want - 0.1 ? -1 : 0);
  return Math.abs(len - want) <= 0.1;
}

function tick() {
  if (keys.down('w')) state.target += climb * dt;
  if (keys.down('s')) state.target -= climb * dt;
  let want = clamp(0.08 * self.vel.x, -lean, lean);
  if (keys.down('a')) want = lean;
  if (keys.down('d')) want = -lean;
  let boost = 0;

  if (plan === 1) {
    if (get('side', 'hooked') > 0.5) {
      say('hooked', `side rope stuck at ${get('side', 'length').toFixed(1)} m, reeling in`);
      if (reelTo('side', close)) say('close', `pulled in to ${close} m`);
      set('side', 'fire', 0);
    } else set('side', 'fire', time > 0.5 && get('side', 'ready') > 0.5 ? 1 : 0);
  } else if (plan === 2) {
    const hooked = get('down', 'hooked') > 0.5;
    // One throw: a rope cut or snapped is not thrown again.
    const throwNow = !state.thrown && time > 0.5 && time < freeAt && get('down', 'ready') > 0.5;
    if (throwNow) state.thrown = true;
    set('down', 'fire', throwNow ? 1 : 0);
    if (state.thrown && !hooked && state.said.hooked && !state.said.free) say('lost', 'the down rope is gone (cut or snapped): flying free');
    if (hooked) {
      say('hooked', `down rope stuck at ${get('down', 'length').toFixed(1)} m`);
      reelTo('down', short);
    }
    if (time >= pullAt && time < freeAt) {
      say('pull', 'flying off to the right: the rope should hold');
      want = -pullLean;
      boost = 0.1;
    }
    if (time >= freeAt) {
      say('free', 'letting go');
      set('down', 'release', 1);
      want = -lean;
    }
  } else if (plan === 3) {
    const hooked = get('down', 'hooked') > 0.5;
    set('down', 'fire', !hooked && time > 0.5 && get('down', 'ready') > 0.5 ? 1 : 0);
    if (hooked) {
      say('hooked', `down rope stuck at ${get('down', 'length').toFixed(1)} m`);
      if (reelTo('down', hang)) {
        if (state.top === undefined) {
          state.top = state.target + up;
          log(`load hangs at ${hang} m: climbing ${up} m`);
        }
      }
    }
    if (state.top !== undefined && state.target < state.top) state.target += 1.5 * dt;
  }

  const err = state.target - self.pos.y;
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  set('propeller', 'throttle', clamp(state.base + boost + 0.15 * err - 0.25 * self.vel.y, 0, 1));
  const turn = 3 * (want - self.angle) - 1.5 * self.angVel;
  set('heavygyro', 'spin', clamp(-turn, -1, 1));
}
