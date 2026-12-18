// Dock mother: hovers with its dock socket open (latched) until a pup plugs in, CLANK. Then it carries the pup up and
// over for a while, lets it go (release), waits, and opens the socket again, so the pup comes back. A loop forever.
// Keys: L toggles the socket open or shut by hand, R releases now.

const height = param('height', 10, { min: 3, max: 40 }); // m it waits at
const carry = param('carry', 8, { min: 2, max: 60 }); // s it carries the pup before letting go
const apart = param('apart', 6, { min: 1, max: 60 }); // s it waits with the socket shut after a release
const lean = param('lean', 0.3, { min: 0, max: 1 }); // radians of lean when it flies sideways

function setup() {
  state.mode = 'wait';
  state.since = time;
  state.home = { x: self.pos.x, y: height };
  state.target = { x: self.pos.x, y: height };
  state.base = 0.4;
  state.shut = false;
}

function fly(tx, ty) {
  const err = ty - self.pos.y;
  state.base = clamp(state.base + 0.1 * err * dt, 0, 1);
  set('lift', 'throttle', clamp(state.base + 0.15 * err - 0.3 * self.vel.y, 0, 1));
  const want = clamp(-0.12 * (tx - self.pos.x) + 0.25 * self.vel.x, -lean, lean);
  const turn = 3 * (want - self.angle) - 1.5 * self.angVel;
  set('gyro', 'spin', clamp(-turn, -1, 1));
}

function tick() {
  if (keys.pressed('l')) state.shut = !state.shut;
  const docked = get('pup', 'docked') > 0.5;
  let release = keys.down('r') ? 1 : 0;
  if (state.mode === 'wait') {
    state.target = { x: state.home.x, y: height };
    if (docked) {
      state.mode = 'carry';
      state.since = time;
      log('CLANK: pup docked, carrying it');
    }
  } else if (state.mode === 'carry') {
    // Up and over with the pup underneath.
    state.target = { x: state.home.x + 12, y: height + 6 };
    if (!docked) {
      state.mode = 'apart';
      state.since = time;
    } else if (time - state.since > carry) {
      release = 1;
      log('releasing the pup');
    }
  } else if (state.mode === 'apart') {
    state.target = { x: state.home.x, y: height };
    if (time - state.since > apart) {
      state.mode = 'wait';
      state.since = time;
      log('socket open again');
    }
  }
  if (!docked && state.mode === 'carry') state.mode = 'apart';
  fly(state.target.x, state.target.y);
  const open = state.mode === 'wait' && !state.shut;
  set('pup', 'latch', open || (docked && !release) ? 1 : 0);
  set('pup', 'release', release);
}
