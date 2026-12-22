// Hermit: a gun car (the shell) with a small gun drone (the core) docked on its roof. Together they drive at the
// enemy and every turret shoots, the drone's too. When the shell has lost `quit` of its own parts, it lets the drone
// go (release on the roof port): the drone wakes as itself and flies out to fight from above, and the shell keeps
// driving and shooting on its own. Nothing here is special to docking but one `release`.

const near = param('near', 35, { min: 5, max: 200 }); // m from the enemy it stops at
const quit = param('quit', 0.2, { min: 0.05, max: 0.95 }); // share of the shell's own parts lost before the core leaves
const drive = param('drive', 0.5, { min: 0, max: 1 }); // wheel speed it drives at

function setup() {
  state.sign = 1;
  state.checked = time;
}

/** The shell's own parts and guns: not the docked drone's (those carry the roof port's tag as their scope). */
function shell() {
  let n = 0;
  let guns = 0;
  for (const p of parts) {
    if (p.tags.some((t) => t.startsWith('hatch.'))) continue;
    n++;
    if (p.in.fire !== undefined && p.on !== undefined) guns++;
  }
  return { n, guns };
}

function tick() {
  const now = shell();
  if (state.start === undefined) state.start = now;
  const mine = now.n;
  const docked = get('hatch', 'docked') > 0.5;
  // The shell is shot up (lost a gun, or `quit` of its parts): let the core go.
  const release = docked && (mine <= (1 - quit) * state.start.n || now.guns < state.start.guns) ? 1 : 0;
  if (release && !state.said) {
    log(`shell down to ${mine} of ${state.start.n} parts and ${now.guns} of ${state.start.guns} guns: core away`);
    state.said = true;
  }
  set('hatch', 'release', release);
  set('hatch', 'latch', 0);
  const enemy = contacts.find((c) => c.side === 'enemy' && c.core);
  // At the enemy when it sees one, else toward the middle of the world (x 0), where fights are.
  const dx = (enemy ? enemy.pos.x : 0) - self.pos.x;
  const want = Math.abs(dx) > near ? Math.sign(dx) : 0;
  // Which way the wheels push depends on how it was deployed: learn it from how it moves.
  if (!state.learned && want !== 0 && time - state.checked > 1 && Math.abs(self.vel.x) > 0.3) {
    if (Math.sign(self.vel.x) !== want) state.sign = -state.sign;
    state.learned = true;
  }
  set('wheels', 'speed', want * drive * state.sign);
}
