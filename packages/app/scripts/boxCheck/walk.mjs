// Code the box check runs inside a script's realm once it is closed. It only looks: it lists names and follows
// properties, prototypes and accessor functions, and calls none of what it finds.

/**
 * Everything reachable from the global and from the values syntax gives (a generator, an iterator, a promise...):
 * `objects` as [path, object] pairs, and `names`, each property name with the first path it was seen at. An accessor's
 * functions are walked, not called, except the global names in `read` (the leftovers a removed frame keeps).
 */
export const WALK = String.raw`(function (read, limit) {
  var seen = new Set(), objects = [], names = {}, queue = [];
  function add(path, v) {
    if (v === null || (typeof v !== 'object' && typeof v !== 'function') || seen.has(v)) return;
    seen.add(v);
    objects.push([path, v]);
    queue.push([path, v]);
  }
  add('global', globalThis);
  for (var i = 0; i < read.length; i++) add('global.' + read[i], globalThis[read[i]]);
  add('(function)', function () {});
  add('(arrow)', () => 0);
  add('(generator function)', function* () {});
  add('(generator)', (function* () {})());
  add('(async function)', async function () {});
  add('(async generator function)', async function* () {});
  add('(async generator)', (async function* () {})());
  add('(arguments)', (function () { return arguments; })());
  add('(regex)', /a/);
  add('(match)', 'a'.match(/a/));
  add('(array iterator)', [][Symbol.iterator]());
  add('(string iterator)', ''[Symbol.iterator]());
  add('(map iterator)', new Map().entries());
  add('(set iterator)', new Set().values());
  add('(regex iterator)', 'a'.matchAll(/a/g));
  add('(iterator helper)', [].values().map(function (x) { return x; }));
  add('(template)', (function (s) { return s; })${'`'}a${'`'});
  add('(symbol)', Object(Symbol.iterator));
  add('(bigint)', Object(1n));
  try { null.x; } catch (e) { add('(engine error)', e); }
  while (queue.length > 0 && objects.length < limit) {
    var at = queue.shift(), path = at[0], o = at[1], keys;
    try { add(path + '.__proto__', Object.getPrototypeOf(o)); keys = Reflect.ownKeys(o); } catch (e) { continue; }
    for (var k = 0; k < keys.length; k++) {
      var name = String(keys[k]), d;
      if (!Object.prototype.hasOwnProperty.call(names, name)) names[name] = path + '.' + name;
      try { d = Object.getOwnPropertyDescriptor(o, keys[k]); } catch (e) { continue; }
      if (!d) continue;
      if ('value' in d) add(path + '.' + name, d.value);
      else { add(path + '.' + name + '(get)', d.get); add(path + '.' + name + '(set)', d.set); }
    }
  }
  return { objects: objects, names: names, full: queue.length === 0 };
})`;

/** What each function that is running looks like from below: every caller it can name, and that caller's arguments. */
export const CALLERS = String.raw`(function (seen) {
  function chain(from, f) {
    for (var i = 0; i < 20 && typeof f === 'function'; i++) {
      seen.push([from + ' caller ' + i, f]);
      try { var a = f.arguments; if (a) for (var j = 0; j < a.length; j++) seen.push([from + ' caller ' + i + ' argument ' + j, a[j]]); } catch (e) {}
      try { f = f.caller; } catch (e) { return; }
    }
  }
  return function look() {
    chain('tick', look);
    scan({ valueOf: function v() { chain('scan valueOf', v); return 1; } }, { toJSON: function j() { chain('scan toJSON', j); return {}; } });
    send({ toString: function s() { chain('send toString', s); return 'x'; } }, { toJSON: function j() { chain('send toJSON', j); return 1; } });
    set({ toString: function s() { chain('set toString', s); return 'a'; } }, 'b', { valueOf: function v() { chain('set valueOf', v); return 1; } });
    log({ toJSON: function j() { chain('log toJSON', j); return 1; } });
    Math.sin({ valueOf: function v() { chain('Math.sin valueOf', v); return 1; } });
    Math.hypot(1, { valueOf: function v() { chain('Math.hypot valueOf', v); return 1; } });
    [2, 1].sort(function c(a, b) { chain('sort comparator', c); return a - b; });
  };
})`;
