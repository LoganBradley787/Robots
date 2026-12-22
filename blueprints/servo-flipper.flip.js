// A two-position flipper: the heavy rotator is a servo while this script sets its `target`. F held: up; let go: down.
// Angles are degrees from how it was built (the arm straight out in front), counterclockwise up.
const down = param('down', -12, { min: -120, max: 120 }); // degrees the arm rests at
const up = param('up', 75, { min: -120, max: 120 }); // degrees it flips to while F is held

function tick() {
  for (const p of parts) {
    if (!p.tags.includes('flipper')) continue;
    const range = (p.spec.config.range * 180) / Math.PI;
    set(p.id, 'target', clamp((keys.down('f') ? up : down) / range, -1, 1));
  }
}
