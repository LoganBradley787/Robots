// Jam post: lights its jammer pod `after` seconds after it is deployed. For trying radio links: drop it next to a
// commander (the wasp nest) and every radio within 30 m of the pod goes quiet for the pod's 5 s.
const after = param('after', 15, { min: 0, max: 600 }); // s after deploy it lights its jammer

function tick() {
  if (self.age >= after) set('jammer', 'ignite', 1);
}
