/**
 * Evaluated in every script context before the user's code (`04`, Script API). Everything the host relies on lives
 * in a closure the script cannot reach: the write and log buffers, the param specs, and the `JSON` functions,
 * captured before any user code runs. The expression's value is the host's entry object, which the host keeps a
 * handle to, so reassigning globals (`__tick = 5`, `JSON.stringify = ...`) can only break the script itself.
 * `Math.random` becomes a seeded sfc32 and cannot be redefined; `Date` is not created (no Date intrinsic).
 * `__seed`, `__params`, `__inspect`, `__arena`, and `__ground` are defined by the host just before this runs and are read once here.
 * `__lazyPoses`: parts' places and angles, and their in and out values, are read when a script reads them, not copied
 * into every part each call.
 * `__binWrites`: `set()` calls go back as numbers (`out` on the entry object) and each target and channel as text once,
 * not as JSON text every call (see `result`).
 * `__plainSlice` (V8): the parts list is copied without giving it a constructor of its own until a script changes
 * Array's (see `partsCopy`).
 * `__sharedGetters` (V8): with lazyPoses, every part's getters are the same functions (see `Rows`).
 */
export const PRELUDE = String.raw`
(function (seed, given, hostScan, hostSend, inspecting, arena, hostRepair, ground, lazyPoses, binWrites, plainSlice, sharedGetters) {
  delete globalThis.__scan;
  delete globalThis.__send;
  delete globalThis.__repair;
  var stringify = JSON.stringify;
  var parse = JSON.parse;
  var newFunction = Function;
  var hasOwn = Object.prototype.hasOwnProperty;
  var writes = [];
  // With binWrites: each target and channel pair set() was called with gets a number the first time (pairs), sent to the
  // host once (newPairs); a call's writes are that number and the value, in order, in wbuf (wcount of them).
  var pairs = Object.create(null);
  var pairList = [];
  var pairCount = 0;
  // What JSON.stringify looks up a toJSON on: a script that puts one there gets the JSON result it always got (below).
  var probeO = {};
  var probeA = [];
  var newPairs = [];
  var wcount = 0;
  var ABuf = ArrayBuffer;
  var wout = binWrites ? new ABuf(64 * 8) : null;
  var wbuf = binWrites ? new Float64Array(wout) : null;
  // wbuf's length, kept here: on QuickJS a typed array's length is a getter call on every read.
  var wcap = binWrites ? 64 : 0;
  var kept = null;
  var entry = null;
  var logs = [];
  var specs = {};
  var keyState = { down: [], pressed: [], released: [] };
  // Keys it asked about this tick (M16, for the readout), at most 16.
  var asked = [];
  function ask(k) {
    if (asked.length < 16 && asked.indexOf(k) < 0) asked.push(k);
    return k;
  }
  var seen = '';
  var scans = 0;
  var sends = 0;
  var orders = 0;
  var finite = isFinite;
  var nanWarned = false;
  var marks = [];
  // Ticks to sleep after this one (sleep(n)), 0 for none: the last call of the tick wins.
  var sleepFor = 0;
  var sleepWarned = false;
  var scanWarned = false;
  var optWarned = {};
  var s = seed.slice();
  function next() {
    var t = (((s[0] + s[1]) | 0) + s[3]) | 0;
    s[3] = (s[3] + 1) | 0;
    s[0] = s[1] ^ (s[1] >>> 9);
    s[1] = (s[2] + (s[2] << 3)) | 0;
    s[2] = (s[2] << 21) | (s[2] >>> 11);
    s[2] = (s[2] + t) | 0;
    return (t >>> 0) / 4294967296;
  }
  Object.defineProperty(Math, 'random', { value: next, writable: false, configurable: false });
  globalThis.random = next;
  globalThis.state = {};
  globalThis.frame = 0;
  globalThis.dt = 0;
  globalThis.time = 0;
  globalThis.self = null;
  globalThis.parts = [];
  // Made when first read in a tick (contactsNow); a script that writes it reads what it wrote until the next tick.
  Object.defineProperty(globalThis, 'contacts', { get: contactsNow, set: contactsSet, enumerable: true, configurable: true });
  globalThis.inbox = [];
  // The match's edge, fixed for the whole run: { x, y } (frozen), or null. Not writable; configurable, so a script's own
  // top level let or const named arena still compiles (and hides it).
  Object.defineProperty(globalThis, 'arena', { value: arena ? Object.freeze({ x: arena.x, y: arena.y }) : null, writable: false, enumerable: true, configurable: true });
  // Where the world's ground is: its top at y, from -x to x ({ x, y }, frozen), or null. Held like arena.
  Object.defineProperty(globalThis, 'ground', { value: ground ? Object.freeze({ x: ground.x, y: ground.y }) : null, writable: false, enumerable: true, configurable: true });
  globalThis.send = function (to, data) {
    if (sends >= 32 || !hostSend) return false;
    // Counted before the data is turned into text: a toJSON on it could call send() again.
    sends++;
    var text;
    try { text = stringify(data === undefined ? null : data); } catch (e) { return false; }
    if (typeof text !== 'string' || text.length > 1024) return false;
    return hostSend(String(to), text) === 'true';
  };
  globalThis.mark = function (x, y, label) {
    x = Number(x);
    y = Number(y);
    // A point that is not a number is skipped: it would not survive the trip to the host as JSON.
    if (marks.length < 4 && finite(x) && finite(y)) marks[marks.length] = [x, y, label === undefined ? '' : String(label)];
  };
  globalThis.scan = function (id, opts) {
    if (scans >= 4) {
      if (!scanWarned && logs.length < 5) logs[logs.length] = 'scan(): at most 4 calls per tick; this one returned null';
      scanWarned = true;
      return null;
    }
    // Counted before the options are turned into text: a toJSON on them could call scan() again.
    scans++;
    if (!hostScan) return null;
    var text = '';
    if (opts !== undefined && opts !== null) {
      try { text = stringify(opts); } catch (e) { text = undefined; }
      if (typeof text !== 'string') text = '!scan(): the options could not be read';
    }
    // A line starting with '!' is what is wrong with the options: logged once per message, and nothing is returned.
    var out = text.charCodeAt(0) === 33 ? text : hostScan(Number(id), text);
    if (out.charCodeAt(0) === 33) {
      out = out.slice(1);
      if (!hasOwn.call(optWarned, out) && logs.length < 5) logs[logs.length] = out;
      optWarned[out] = true;
      return null;
    }
    return parse(out);
  };
  // Repair (repair/repair.ts). A line starting with '!' is what is wrong with the options: logged once per message.
  function repairCall(op, arg) {
    if (!hostRepair) return null;
    var text;
    try { text = stringify(arg === undefined ? null : arg); } catch (e) { text = undefined; }
    var out = hostRepair(op, typeof text === 'string' ? text : 'null');
    if (out.charCodeAt(0) === 33) {
      out = out.slice(1);
      if (!hasOwn.call(optWarned, out) && logs.length < 5) logs[logs.length] = out;
      optWarned[out] = true;
      return null;
    }
    return parse(out);
  }
  function order(op, arg) {
    if (orders >= 16) return { ok: false, why: 'too many orders this tick' };
    orders++;
    return repairCall(op, arg);
  }
  function listing(op, opts) {
    if (scans >= 4) {
      if (!scanWarned && logs.length < 5) logs[logs.length] = op + '(): at most 4 scans a tick; this one returned null';
      scanWarned = true;
      return null;
    }
    scans++;
    return repairCall(op, opts);
  }
  globalThis.scrap = function (id) { return order('scrap', [String(id)]); };
  globalThis.build = function (id) { return order('build', [String(id)]); };
  globalThis.heal = function (id, upTo) { return order('heal', [String(id), upTo === undefined ? 1 : Number(upTo)]); };
  globalThis.stopJob = function (id) { repairCall('stop', id === undefined ? [] : [id]); };
  globalThis.tank = function () { return repairCall('tank'); };
  globalThis.job = function () { return repairCall('job'); };
  // A robot may run any number of jobs: free is the orders this script has left this tick.
  globalThis.jobs = function () {
    var r = repairCall('jobs');
    if (r !== null && typeof r === 'object') r.free = 16 - orders;
    return r;
  };
  globalThis.lost = function (opts) { return listing('lost', opts); };
  globalThis.own = function (opts) { return listing('own', opts); };
  globalThis.spare = function (ids) { return listing('spare', ids); };
  globalThis.make = function (spec) { return order('make', [spec]); };
  globalThis.canMake = function (spec) { return order('canMake', [spec]); };
  globalThis.forget = function (ids) { return order('forget', [ids]); };
  globalThis.module = function (name, at) { return listing('module', [String(name), at === undefined ? null : at]); };
  globalThis.param = function (name, def, opts) {
    name = String(name);
    var spec = { default: Number(def) };
    if (opts && typeof opts.min === 'number') spec.min = opts.min;
    if (opts && typeof opts.max === 'number') spec.max = opts.max;
    specs[name] = spec;
    return hasOwn.call(given, name) ? given[name] : spec.default;
  };
  // Each pair set() was called with, by its place in the call's writes, from the last call that set it there: a script
  // that sets the same pairs in the same order every tick finds each one's number without two lookups by name.
  var seqT = [];
  var seqC = [];
  var seqA = [];
  globalThis.set = function (target, channel, value) {
    // A number is its own Number() and is finite exactly when v - v is 0, as isFinite says.
    if (typeof value !== 'number') value = Number(value);
    if (value - value !== 0) {
      // NaN or Infinity (a division by zero) is dropped, with one line in the log, instead of stopping the script.
      if (!nanWarned && logs.length < 5) logs[logs.length] = 'set(' + String(target) + ', ' + String(channel) + '): the value is not a number; ignored';
      nanWarned = true;
      return;
    }
    if (!binWrites) {
      if (writes.length < 1000) writes[writes.length] = [String(target), String(channel), value];
      return;
    }
    if (wcount >= 1000) return;
    var t = typeof target === 'string' ? target : String(target);
    var c = typeof channel === 'string' ? channel : String(channel);
    var at;
    // A pair keeps its number for good, so one found here before is the same number.
    if (seqT[wcount] === t && seqC[wcount] === c) at = seqA[wcount];
    else {
      var byT = pairs[t];
      if (byT === undefined) {
        byT = create(null);
        pairs[t] = byT;
      }
      at = byT[c];
      if (at === undefined) {
        at = pairCount++;
        byT[c] = at;
        newPairs[newPairs.length] = [t, c];
        pairList[at] = [t, c];
      }
      seqT[wcount] = t;
      seqC[wcount] = c;
      seqA[wcount] = at;
    }
    if (2 * wcount + 2 > wcap) {
      var size = 2 * wcap;
      var bigger = new ABuf(size * 8);
      var more = new F64(bigger);
      for (var j = 0; j < 2 * wcount; j++) more[j] = wbuf[j];
      wbuf = more;
      wcap = size;
      wout = bigger;
      entry.out = bigger;
    }
    wbuf[2 * wcount] = at;
    wbuf[2 * wcount + 1] = value;
    wcount++;
  };
  // Remote (04, Remote control): drive(id, target, channel, value) is a set() on '@<id>/<target>', which the world
  // hands to robot id's remote core when this robot has a radio link to it. remotes() lists the remote teammates in reach.
  var setOwn = globalThis.set;
  globalThis.drive = function (id, target, channel, value) { setOwn('@' + Number(id) + '/' + String(target), channel, value); };
  globalThis.remotes = function () {
    var r = repairCall('remotes');
    var out = [];
    if (r === null || typeof r !== 'object') return out;
    var n = r.n;
    for (var i = 0, k = 0; i < r.s.length; i++, k += 12) {
      out[i] = { id: n[k], name: r.s[i], pos: { x: n[k + 1], y: n[k + 2] }, vel: { x: n[k + 3], y: n[k + 4] }, angle: n[k + 5], angVel: n[k + 6], mass: n[k + 7], energy: { stored: n[k + 8], capacity: n[k + 9] }, parts: n[k + 10], age: n[k + 11] };
    }
    return out;
  };
  // The first part, in parts order, of that type or with that tag that has the value: looked up in the parts kept per
  // type and tag (below), not by walking every part. A part's in and out cannot be replaced, so reading them off the
  // part is reading the real ones.
  globalThis.get = function (target, channel) {
    if (typeof target !== 'string') return undefined;
    if (index === null) buildIndex();
    var bucket = index[target];
    if (bucket === undefined) return undefined;
    for (var i = 0; i < bucket.length; i++) {
      var o = bucket[i];
      if (hasOwn.call(o.in, channel)) return o.in[channel];
      if (hasOwn.call(o.out, channel)) return o.out[channel];
    }
    return undefined;
  };
  // Skips the script's next n ticks (at most 30): the world calls nothing and makes this tick's set() calls again on
  // each of them (ScriptRunner). sleep(0) takes back an earlier call this tick. Not a number: no sleep, one log line.
  globalThis.sleep = function (n) {
    n = Number(n);
    if (!finite(n)) {
      if (!sleepWarned && logs.length < 5) logs[logs.length] = 'sleep(' + String(n) + '): not a number of ticks; it does not sleep';
      sleepWarned = true;
      sleepFor = 0;
      return;
    }
    sleepFor = n <= 0 ? 0 : n >= 30 ? 30 : n | 0;
  };
  globalThis.keys = {
    down: function (k) { return keyState.down.indexOf(ask(String(k))) >= 0; },
    pressed: function (k) { return keyState.pressed.indexOf(ask(String(k))) >= 0; },
    released: function (k) { return keyState.released.indexOf(ask(String(k))) >= 0; }
  };
  globalThis.log = function () {
    if (logs.length >= 5) return;
    var out = [];
    for (var i = 0; i < arguments.length; i++) {
      var a = arguments[i];
      var text;
      try { text = typeof a === 'object' ? stringify(a) : String(a); } catch (e) { text = '[unprintable]'; }
      out[out.length] = String(text);
    }
    logs[logs.length] = out.join(' ').slice(0, 300);
  };
  globalThis.clamp = function (v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; };
  globalThis.lerp = function (a, b, t) { return a + (b - a) * t; };
  globalThis.sign = function (v) { return v > 0 ? 1 : v < 0 ? -1 : 0; };
  // M9: the part objects, built once per layout and refilled from the numbers every tick. Private, so get() and
  // the refill never depend on what a script did to its own parts array or objects.
  // Captured before any user code, like parse and stringify. Every object and array below is made by parse or a
  // literal, and filled only through properties it already has, so a setter a script puts on Object.prototype or
  // Array.prototype never sees the refill (as with the old JSON input).
  var rows = [];
  var nulls = '[]';
  // Made again from the rows after the layout changes (null until then), for the refill: the rows' part objects in
  // order (each tick's parts is a copy of it; its constructor is its own undefined, so the copy is a plain array
  // whatever a script does to Array), their pos objects, how many numbers each part has, and the rows with values
  // grouped by the names they have (shapes), each group with where its rows' values start (counted from the first
  // part's numbers).
  var objs = null;
  var poses = null;
  // With lazyPoses (QuickJS), a part's place and angle are read from the numbers of the call that is running (F) when the
  // script reads them, not copied into every part on every call: the copy was the biggest part of a QuickJS refill
  // (Anvil-nano: 11% fewer instructions over a duel). A script sees the same values either way. On QuickJS each part
  // has getters of its own, closures on its row; with sharedGetters (V8) they are the same functions for every part
  // (Rows, below), each finding its row in the object it is called on: on V8 each part's own getters gave every part
  // object a hidden class of its own (a slow, dictionary object), which made the getters cost more than the copy.
  // QuickJS shares an object's shape whatever its getters are, and there a closure's row is quicker to reach than a
  // private field (shared getters: 16% more time reading every part's place). Each row knows where its numbers start (at, counted from the first part's); a row the
  // layout dropped keeps what it last read (sx, sy, sa), as the old copied values stayed in a part object a script held.
  // A script's own write lasts until the next call, as a copied value did (ox, oxAt: the call it was written in).
  var F = null;
  var gen = 0;
  var calls = 0;
  var BASE = 14;
  var widths = null;
  var shapes = null;
  // The lists for the refill with the parts in the gaps (old indices, in order) taken out: what refillLists would make
  // of the rows left, without going over every part again. A shape's rows keep their order; each row's values start
  // as many numbers earlier as the gaps before it held.
  function closeLists(gaps) {
    var W = widths;
    var oldN = W.length;
    var G = gaps.length;
    var gapAt = new Int32Array(G);
    var gapW = new Int32Array(G);
    var gone = 0;
    var at = 0;
    var i = 0;
    for (var g = 0; g < G; g++) {
      var a = gaps[g][0];
      var b = gaps[g][1];
      for (; i < a; i++) at += W[i];
      gapAt[g] = at;
      for (; i < b; i++) at += W[i];
      gapW[g] = at - gapAt[g];
      gone += b - a;
    }
    var nw = new Int32Array(oldN - gone);
    var k = 0;
    i = 0;
    for (var g = 0; g < G; g++) {
      var a = gaps[g][0];
      for (; i < a; i++) nw[k++] = W[i];
      i = gaps[g][1];
    }
    for (; i < oldN; i++) nw[k++] = W[i];
    widths = nw;
    for (var g = G - 1; g >= 0; g--) {
      copyWithin(objs, gaps[g][0], gaps[g][1]);
      if (poses !== null) copyWithin(poses, gaps[g][0], gaps[g][1]);
    }
    objs.length = oldN - gone;
    if (poses !== null) poses.length = oldN - gone;
    for (var c = 0; c < shapes.length; c++) {
      var sh = shapes[c];
      var srows = sh.rows;
      var sat = sh.at;
      var shift = 0;
      var g = 0;
      var kept = 0;
      for (var q = 0; q < sh.n; q++) {
        var start = sat[q] - 3;
        while (g < G && gapAt[g] + gapW[g] <= start) shift += gapW[g++];
        if (g < G && start >= gapAt[g]) continue;
        srows[kept] = srows[q];
        sat[kept] = sat[q] - shift;
        kept++;
      }
      sh.n = kept;
    }
  }
  function refillLists() {
    var n = rows.length;
    objs = parse(nulls);
    widths = new Int32Array(n);
    plainObjs = false;
    if (lazyPoses) {
      // Places and values are read when asked (readX, readV), so there are no pos list and no shapes to fill: only the
      // part objects in order and where each row's numbers start.
      if (!plainSlice) {
        defineProperty(objs, 'constructor', { value: undefined });
        plainObjs = true;
      }
      shapes = [];
      var at = BASE;
      for (var i = 0; i < n; i++) {
        var r = rows[i];
        objs[i] = r.o;
        r.at = at;
        r.gen = gen;
        var w = r.w;
        widths[i] = w;
        at += w;
      }
      return;
    }
    poses = parse(nulls);
    // Each shape in the rows gets its place in the list and its count.
    mark++;
    var kinds = 0;
    for (var i = 0; i < n; i++) {
      var s = rows[i].shape;
      if (s === null) continue;
      if (s.mark !== mark) {
        s.mark = mark;
        s.n = 0;
        s.place = kinds++;
      }
      s.n++;
    }
    shapes = parse(nullsFor(kinds));
    var at = 0;
    for (var i = 0; i < n; i++) {
      var r = rows[i];
      objs[i] = r.o;
      poses[i] = r.pos;
      r.at = BASE + at;
      r.gen = gen;
      var w = r.w;
      widths[i] = w;
      var s = r.shape;
      if (s !== null) {
        if (shapes[s.place] === null) {
          shapes[s.place] = s;
          s.rows = parse(nullsFor(s.n));
          s.at = new Int32Array(s.n);
          s.k = 0;
        }
        s.rows[s.k] = r;
        s.at[s.k] = at + 3;
        s.k++;
      }
      at += w;
    }
  }
  // One shape per different list of names: its rows while the layout stands, and the refill of their values, made once
  // for each shape: the names are written into the code, so QuickJS sets each value by its name directly instead of
  // looking a name up per value per tick (about half the cost of refilling a big robot).
  var mark = 0;
  var shapeTable = null;
  function shapeOf(inN, outN) {
    if (inN.length + outN.length === 0) return null;
    if (shapeTable === null) shapeTable = create(null);
    var key = stringify([inN, outN]);
    var s = shapeTable[key];
    if (s !== undefined) return s;
    var body = 'for (var q = 0; q < n; q++) { var r = rows[q]; var a = base + at[q]; var t = r.inO;';
    for (var j = 0; j < inN.length; j++) body += ' t' + member(inN[j]) + ' = f[a + ' + j + '];';
    body += ' t = r.outO;';
    for (var j = 0; j < outN.length; j++) body += ' t' + member(outN[j]) + ' = f[a + ' + (inN.length + j) + '];';
    s = { fill: newFunction('rows', 'at', 'n', 'f', 'base', body + ' }'), rows: null, at: null, n: 0, k: 0, mark: 0, place: 0 };
    shapeTable[key] = s;
    return s;
  }
  /** A name as code that reads that property: .name when it is a plain name, else ["name"]. */
  function member(name) {
    var plain = name.length > 0;
    for (var j = 0; plain && j < name.length; j++) {
      var c = charCode(name, j);
      plain = c === 36 || c === 95 || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || (j > 0 && c >= 48 && c <= 57);
    }
    return plain ? '.' + name : '[' + stringify(name) + ']';
  }
  var F64 = Float64Array;
  var freeze = Object.freeze;
  var seal = Object.seal;
  var defineProperty = Object.defineProperty;
  var create = Object.create;
  // Built-ins taken with their receiver bound, so nothing a script does to Array.prototype, String.prototype, or
  // Function.prototype reaches them.
  var bind = Function.prototype.call.bind(Function.prototype.bind);
  var call = Function.prototype.call;
  var indexOf = bind(call, Array.prototype.indexOf);
  var copyWithin = bind(call, Array.prototype.copyWithin);
  var slice = bind(call, Array.prototype.slice);
  var repeat = bind(call, String.prototype.repeat);
  var charCode = bind(call, String.prototype.charCodeAt);
  var keysOf = Object.keys;
  var getterOf = bind(call, Object.prototype.__lookupGetter__);
  var fixed = ['id', 'type', 'tags', 'pos', 'mass', 'in', 'out'];
  // The tick's contacts as numbers and their by lists (frame.ts, contactFrame), and the list made from them once the
  // script reads contacts (or what it wrote there).
  var describe = Object.getOwnPropertyDescriptor;
  // Each tick's parts is a copy of objs, a plain array whatever a script does to Array (slice makes its copy with
  // objs.constructor[Symbol.species]). While Array.prototype.constructor and Array[Symbol.species] are as they were,
  // slice makes a plain array anyway; only once a script has changed either does objs get a constructor of its own,
  // undefined, so the copy stays plain. It used to get one always, but on V8 (headless runs) an array with its own
  // constructor turns off the engine's fast slice, map and filter for the whole process: Anvil-nano spent 5% of a duel
  // in this one slice.
  var ArrayProto = Array.prototype;
  var ArrayCtor = Array;
  var speciesKey = Symbol.species;
  var speciesGet = describe(Array, Symbol.species).get;
  var plainObjs = false;
  function partsCopy() {
    // With lazyPoses and without plainSlice (QuickJS) objs always has its own constructor, undefined (refillLists): no
    // fast path to lose there, and no two descriptors to read every call. There a short list is copied by an array
    // literal (listCopy): slice made the same plain array at three times the cost (a missile's whole call, 15%).
    if (!plainSlice && objs.length <= LIT_MAX) return listCopy(objs);
    if (!plainObjs) {
      var c = describe(ArrayProto, 'constructor');
      var sp = describe(ArrayCtor, speciesKey);
      if (c === undefined || c.value !== ArrayCtor || sp === undefined || sp.get !== speciesGet) {
        defineProperty(objs, 'constructor', { value: undefined });
        plainObjs = true;
      }
    }
    return slice(objs);
  }
  var contactNums = null;
  // The view of the last contacts buffer (kept from call to call by the QuickJS host, like the numbers').
  var lastCBuf = null;
  var lastCF = null;
  var contactBy = null;
  var contactList = [];
  var contactMade = true;
  var SIDES = ['enemy', 'friend', 'none'];
  function contactsNow() {
    if (!contactMade) {
      contactList = makeContacts();
      contactMade = true;
    }
    return contactList;
  }
  function contactsSet(v) {
    contactList = v;
    contactMade = true;
  }
  /** What JSON.parse(JSON.stringify(contacts)) gives, from the numbers: -0 came as 0, a number not finite as null. */
  function makeContacts() {
    if (contactNums === null) return [];
    if (contactNums !== lastCBuf) {
      lastCF = new F64(contactNums);
      lastCBuf = contactNums;
    }
    var f = lastCF;
    var ok = f[0] === 1;
    var n = f[1];
    var list = nullList(n);
    var k = 2;
    var v;
    if (ok) {
      // Every number finite (the usual case): straight into the literals, in the same order. A by list of one sensor
      // (the usual one) is copied in place, without a call.
      for (var i = 0; i < n; i++, k += 13) {
        var b = contactBy[f[k + 12]];
        list[i] = { id: f[k], side: SIDES[f[k + 1]], core: f[k + 2] === 1, pos: { x: f[k + 3], y: f[k + 4] }, vel: { x: f[k + 5], y: f[k + 6] }, center: { x: f[k + 7], y: f[k + 8] }, mass: f[k + 9], parts: f[k + 10], distance: f[k + 11], by: b.length === 1 ? [b[0]] : copyOf(b) };
      }
      return list;
    }
    for (var i = 0; i < n; i++) {
      v = f[k++]; var id = ok || v - v === 0 ? v : null;
      var side = SIDES[f[k++]];
      var core = f[k++] === 1;
      v = f[k++]; var px = ok || v - v === 0 ? v : null;
      v = f[k++]; var py = ok || v - v === 0 ? v : null;
      v = f[k++]; var vx = ok || v - v === 0 ? v : null;
      v = f[k++]; var vy = ok || v - v === 0 ? v : null;
      v = f[k++]; var cx = ok || v - v === 0 ? v : null;
      v = f[k++]; var cy = ok || v - v === 0 ? v : null;
      v = f[k++]; var mass = ok || v - v === 0 ? v : null;
      v = f[k++]; var count = ok || v - v === 0 ? v : null;
      v = f[k++]; var distance = ok || v - v === 0 ? v : null;
      list[i] = { id: id, side: side, core: core, pos: { x: px, y: py }, vel: { x: vx, y: vy }, center: { x: cx, y: cy }, mass: mass, parts: count, distance: distance, by: copyOf(contactBy[f[k++]]) };
    }
    return list;
  }
  /** Each contact's own copy of its by list: literals for the usual short ones, else filled through its own indices. */
  function copyOf(b) {
    var n = b.length;
    if (n === 1) return [b[0]];
    if (n === 2) return [b[0], b[1]];
    if (n === 3) return [b[0], b[1], b[2]];
    var out = nullList(n);
    for (var i = 0; i < n; i++) out[i] = b[i];
    return out;
  }
  // M16: each part type's static numbers (partSpec.ts), as sent, and the ones already frozen for use. Every part of
  // a type shares one spec object, frozen all the way down the first time a part of that type is made.
  var specTable = create(null);
  var specReady = create(null);
  function deepFreeze(v) {
    if (v === null || typeof v !== 'object') return v;
    var names = keysOf(v);
    for (var j = 0; j < names.length; j++) deepFreeze(v[names[j]]);
    return freeze(v);
  }
  function specOf(type) {
    var ready = specReady[type];
    if (ready !== undefined) return ready;
    if (!hasOwn.call(specTable, type)) return undefined;
    return (specReady[type] = deepFreeze(specTable[type]));
  }
  var lock = { writable: false, configurable: false };
  // M16 review: the middle of a part of one cell is its position. Shared by all of them, so frozen.
  var noCenter = freeze({ x: 0, y: 0 });
  var cosOf = Math.cos;
  var sinOf = Math.sin;
  /**
   * 2026-12-01: a part's middle (its weight) in the world, as p.mid: pos plus center turned by angle + rot
   * degrees. pos is the part's first cell, so for a part wider than a cell (a bay, a reactor, a cannon) weighing by
   * pos puts the center of mass off by meters, and on a different side on a robot deployed flipped. A new object each
   * read; where pos is for a part of one cell, or one built without a center.
   */
  function midOf(o) {
    var c = o.center;
    var x = o.pos.x;
    var y = o.pos.y;
    if (c === undefined || (c.x === 0 && c.y === 0) || x === null || y === null) return { x: x, y: y };
    var a = o.angle + (o.rot * 3.141592653589793) / 180;
    var k = cosOf(a);
    var n = sinOf(a);
    return { x: x + k * c.x - n * c.y, y: y + n * c.x + k * c.y };
  }
  // The parts by type and by tag, each list in parts order, for get(): null until a get() needs it, then kept up to
  // date as the layout is patched (or dropped, when a patch moves parts about, and built again on the next get()).
  var index = null;
  /** '{"a":0,"b":0}' for the names, so parse makes the object with its keys in order. */
  function zeros(names) {
    var text = '{';
    for (var j = 0; j < names.length; j++) text += (j > 0 ? ',' : '') + stringify(names[j]) + ':0';
    return text + '}';
  }
  /** '[null,null,...]' with n nulls: parse makes an array whose every index is its own, ready to be filled. */
  function nullsFor(n) {
    return n === 0 ? '[]' : '[' + repeat('null,', n - 1) + 'null]';
  }
  // Short arrays made by an array literal, from a function written once per length (newFunction, as for shapes): the
  // literal makes the array in one step, with every index its own as parse makes them (no setter a script put on
  // Array.prototype sees it). On QuickJS parse of the same text cost ten times as much, and slice three times: a
  // missile reading its contacts made one such list every tick. Longer ones are made as before (a function for every
  // length of a big robot's parts would be thousands of them).
  var LIT_MAX = 64;
  var nullFns = create(null);
  var copyFns = create(null);
  /** A new array of n nulls, ready to be filled. */
  function nullList(n) {
    if (n > LIT_MAX) return parse(nullsFor(n));
    var fn = nullFns[n];
    if (fn === undefined) {
      var body = 'return [';
      for (var j = 0; j < n; j++) body += j > 0 ? ',null' : 'null';
      fn = newFunction(body + '];');
      nullFns[n] = fn;
    }
    return fn();
  }
  /** A plain array with the elements of o (at most LIT_MAX of them, every index its own), as slice(o) makes it. */
  function listCopy(o) {
    var n = o.length;
    var fn = copyFns[n];
    if (fn === undefined) {
      var body = 'return [';
      for (var j = 0; j < n; j++) body += (j > 0 ? ',o[' : 'o[') + j + ']';
      fn = newFunction('o', body + '];');
      copyFns[n] = fn;
    }
    return fn(o);
  }
  function num(v) { return v - v === 0 ? v : null; }
  function readX(r) { return r.oxAt === calls ? r.ox : r.gen !== gen ? r.sx : num(F[r.at]); }
  function readY(r) { return r.oyAt === calls ? r.oy : r.gen !== gen ? r.sy : num(F[r.at + 1]); }
  function readA(r) { return r.oaAt === calls ? r.oa : r.gen !== gen ? r.sa : num(F[r.at + 2]); }
  // With lazyPoses a part's in and out values are read the same way (value j: its in values, then its out values, as in
  // the numbers), with what a script wrote to one lasting until the next call (ov, ovAt), and a dropped row keeping what
  // it read (sv). Copying them into every part each call was most of a QuickJS call on a big robot (a titan of 2950
  // parts: 540 of 700 microseconds with nothing in tick()), and a script reads only a few of them.
  function readV(r, j) {
    var at = r.ovAt;
    if (at !== null && at[j] === calls) return r.ov[j];
    if (r.gen !== gen) return r.sv === null ? 0 : r.sv[j];
    return num(F[r.at + 3 + j]);
  }
  function writeV(r, j, v) {
    if (r.gen !== gen) {
      if (r.sv === null) r.sv = parse(zerosFor(r.inN.length + r.outN.length));
      r.sv[j] = v;
      return;
    }
    if (r.ovAt === null) {
      var n = r.inN.length + r.outN.length;
      r.ov = parse(zerosFor(n));
      r.ovAt = parse(nullsFor(n));
    }
    r.ov[j] = v;
    r.ovAt[j] = calls;
  }
  /** '[0,0,...]' with n zeros. */
  function zerosFor(n) {
    return n === 0 ? '[]' : '[' + repeat('0,', n - 1) + '0]';
  }
  /** Turns each value of a part's in or out object into a getter and setter on its row, in place (the keys keep their order). */
  function lazyValues(r, o, names, off) {
    for (var j = 0; j < names.length; j++) defineProperty(o, names[j], sharedGetters ? valueProp(off + j) : ownValueProp(r, off + j));
  }
  // A part's own getters (without sharedGetters). The getters below are readX, readY, readA and readV written out (and
  // num), one call per read instead of three: a titan's pilot reads thousands of places on some ticks.
  function ownValueProp(r, j) {
    return {
      get: function () {
        var at = r.ovAt;
        if (at !== null && at[j] === calls) return r.ov[j];
        if (r.gen !== gen) return r.sv === null ? 0 : r.sv[j];
        var v = F[r.at + 3 + j];
        return v - v === 0 ? v : null;
      },
      set: function (v) { writeV(r, j, v); },
      enumerable: true,
      configurable: true
    };
  }
  function ownPos(r) {
    return {
      get x() {
        if (r.oxAt === calls) return r.ox;
        if (r.gen !== gen) return r.sx;
        var v = F[r.at];
        return v - v === 0 ? v : null;
      },
      set x(v) { if (r.gen !== gen) r.sx = v; else { r.ox = v; r.oxAt = calls; } },
      get y() {
        if (r.oyAt === calls) return r.oy;
        if (r.gen !== gen) return r.sy;
        var v = F[r.at + 1];
        return v - v === 0 ? v : null;
      },
      set y(v) { if (r.gen !== gen) r.sy = v; else { r.oy = v; r.oyAt = calls; } }
    };
  }
  function ownAngle(r) {
    return {
      get: function () {
        if (r.oaAt === calls) return r.oa;
        if (r.gen !== gen) return r.sa;
        var v = F[r.at + 2];
        return v - v === 0 ? v : null;
      },
      set: function (v) { if (r.gen !== gen) r.sa = v; else { r.oa = v; r.oaAt = calls; } },
      enumerable: true,
      configurable: false
    };
  }
  // With sharedGetters (V8), the getters and setters of every part (with lazyPoses), and its mid: one function of each
  // for all parts, which finds the part's row in the object it is called on (#r, put there by stamp). V8 gives an object
  // whose accessors are other functions than its like's a hidden class of its own (a dictionary object), so with a
  // part's own getters every part, its pos, in and out were slow to read from any script. Class fields are private: no
  // key, no symbol, nothing JSON or a script's walk over the object can see.
  class RowBase {
    constructor(o) { return o; }
  }
  class Rows extends RowBase {
    #r;
    constructor(o, r) {
      super(o);
      this.#r = r;
    }
    static getX() {
      var r = this.#r;
      if (r.oxAt === calls) return r.ox;
      if (r.gen !== gen) return r.sx;
      var v = F[r.at];
      return v - v === 0 ? v : null;
    }
    static setX(v) { var r = this.#r; if (r.gen !== gen) r.sx = v; else { r.ox = v; r.oxAt = calls; } }
    static getY() {
      var r = this.#r;
      if (r.oyAt === calls) return r.oy;
      if (r.gen !== gen) return r.sy;
      var v = F[r.at + 1];
      return v - v === 0 ? v : null;
    }
    static setY(v) { var r = this.#r; if (r.gen !== gen) r.sy = v; else { r.oy = v; r.oyAt = calls; } }
    static getA() {
      var r = this.#r;
      if (r.oaAt === calls) return r.oa;
      if (r.gen !== gen) return r.sa;
      var v = F[r.at + 2];
      return v - v === 0 ? v : null;
    }
    static setA(v) { var r = this.#r; if (r.gen !== gen) r.sa = v; else { r.oa = v; r.oaAt = calls; } }
    static mid() { return midOf(this.#r.o); }
    static value(j) {
      return {
        get: function value() {
          var r = this.#r;
          var at = r.ovAt;
          if (at !== null && at[j] === calls) return r.ov[j];
          if (r.gen !== gen) return r.sv === null ? 0 : r.sv[j];
          var v = F[r.at + 3 + j];
          return v - v === 0 ? v : null;
        },
        set: function value(v) { writeV(this.#r, j, v); }
      };
    }
  }
  /** Puts row r in o, for the getters above. */
  function stamp(o, r) { new Rows(o, r); }
  // The descriptors, made once: the same getter and setter for every part, so every part object of one shape shares
  // V8's hidden class. Value j's (valueProp) are made the first time a part has a jth value. Each without a prototype,
  // so nothing a script puts on Object.prototype (a get, a value) is read as part of one.
  function accessor(get, set, enumerable, configurable) {
    var d = create(null);
    d.get = get;
    if (set !== undefined) d.set = set;
    d.enumerable = enumerable;
    d.configurable = configurable;
    return d;
  }
  var posX = accessor(Rows.getX, Rows.setX, true, true);
  var posY = accessor(Rows.getY, Rows.setY, true, true);
  var angleProp = accessor(Rows.getA, Rows.setA, true, false);
  var midProp = accessor(Rows.mid, undefined, false, false);
  var valueProps = create(null);
  function valueProp(j) {
    var d = valueProps[j];
    if (d === undefined) {
      var made = Rows.value(j);
      d = accessor(made.get, made.set, true, true);
      valueProps[j] = d;
    }
    return d;
  }
  // A data field added to a part being made, as the literal made it (writable, enumerable, configurable, then frozen).
  var field = create(null);
  field.value = undefined;
  field.writable = true;
  field.enumerable = true;
  field.configurable = true;
  function addField(o, name, v) {
    field.value = v;
    defineProperty(o, name, field);
    field.value = undefined;
  }
  /** A row the layout drops keeps what it read on the last call it was current in. */
  function drop(r) {
    if (!lazyPoses || r.gen !== gen) return;
    r.sx = readX(r);
    r.sy = readY(r);
    r.sa = readA(r);
    var n = r.inN.length + r.outN.length;
    if (n > 0) {
      var sv = parse(zerosFor(n));
      for (var j = 0; j < n; j++) sv[j] = readV(r, j);
      r.sv = sv;
    }
    r.gen = -1;
  }
  function dropRows(from, to) {
    for (var j = from; j < to; j++) drop(rows[j]);
  }
  /** After parts only went (a patch that closes up in place): each row's numbers start where the shorter list puts them. */
  function placeRows(from) {
    // Rows before the first gap are where they were (the lists were current, so every row was placed).
    var at = from > 0 ? rows[from - 1].at - BASE + widths[from - 1] : 0;
    for (var i = from; i < rows.length; i++) {
      var r = rows[i];
      r.at = BASE + at;
      r.gen = gen;
      at += widths[i];
    }
  }
  /** One part from its layout entry: [id, type, tags, mass, in names, out names], then (M16) rot and on when it has them, and its center [x, y] when it is not 0, 0. */
  function makeRow(l) {
    // Without lazyPoses, parse makes each with its keys in order, ready to be filled; with it, each key is a getter put
    // on an empty object in that order (lazyValues), the same keys with the same attributes.
    var inO = lazyPoses ? {} : parse(zeros(l[4]));
    var outO = lazyPoses ? {} : parse(zeros(l[5]));
    var pos = !lazyPoses ? { x: 0, y: 0 } : sharedGetters ? {} : null;
    var r = { pos: pos, type: l[1], tags: freeze(l[2]), inN: l[4], inO: inO, outN: l[5], outO: outO, o: null, shape: lazyPoses ? null : shapeOf(l[4], l[5]), at: 0, w: 3 + l[4].length + l[5].length, gen: -1, sx: 0, sy: 0, sa: 0, ox: 0, oxAt: -1, oy: 0, oyAt: -1, oa: 0, oaAt: -1, sv: null, ov: null, ovAt: null };
    var sp = specOf(r.type);
    var turned = l.length > 7 && l[6] !== null && l[7] !== null;
    var mid = turned ? (l.length > 8 && l[8] !== null ? freeze({ x: l[8][0], y: l[8][1] }) : noCenter) : null;
    var o;
    if (lazyPoses && !sharedGetters) {
      // Each with getters of its own, as literals (the same keys with the same attributes as without lazyPoses).
      if (l[4].length > 0) lazyValues(r, inO, l[4], 0);
      if (l[5].length > 0) lazyValues(r, outO, l[5], l[4].length);
      pos = ownPos(r);
      r.pos = pos;
      o = turned
        ? sp === undefined
          ? { id: l[0], type: r.type, tags: r.tags, pos: pos, angle: 0, mass: l[3], in: inO, out: outO, rot: l[6], on: l[7], center: mid }
          : { id: l[0], type: r.type, tags: r.tags, pos: pos, angle: 0, mass: l[3], in: inO, out: outO, rot: l[6], on: l[7], center: mid, spec: sp }
        : sp === undefined
          ? { id: l[0], type: r.type, tags: r.tags, pos: pos, angle: 0, mass: l[3], in: inO, out: outO }
          : { id: l[0], type: r.type, tags: r.tags, pos: pos, angle: 0, mass: l[3], in: inO, out: outO, spec: sp };
      defineProperty(o, 'angle', ownAngle(r));
      defineProperty(o, 'mid', { get: function () { return midOf(o); }, enumerable: false, configurable: false }); // not in its keys or JSON
      // Every field locked (angle is a getter), which is what freeze does in one call.
      freeze(o);
      seal(pos);
      seal(inO);
      seal(outO);
      r.o = o;
      return r;
    }
    if (lazyPoses) {
      stamp(inO, r);
      lazyValues(r, inO, l[4], 0);
      stamp(outO, r);
      lazyValues(r, outO, l[5], l[4].length);
      stamp(pos, r);
      defineProperty(pos, 'x', posX);
      defineProperty(pos, 'y', posY);
      // The same keys in the same order as the literals below, angle a getter in its place: the fields after it are
      // added (defineProperty, so no setter a script put on Object.prototype sees them), since V8 makes a slow object
      // of one whose field is turned into a getter, and the getter cannot be in a literal (one function for all parts).
      o = { id: l[0], type: r.type, tags: r.tags, pos: pos };
      defineProperty(o, 'angle', angleProp);
      addField(o, 'mass', l[3]);
      addField(o, 'in', inO);
      addField(o, 'out', outO);
      if (turned) {
        addField(o, 'rot', l[6]);
        addField(o, 'on', l[7]);
        addField(o, 'center', mid);
      }
      if (sp !== undefined) addField(o, 'spec', sp);
      stamp(o, r);
      defineProperty(o, 'mid', midProp); // not in its keys or JSON: what scripts saw before stays the same
      // Only the numbers change from tick to tick: nothing can be replaced, added, or deleted, so a script's own writes
      // last one tick at most. Every field is locked (angle is a getter), which is what freeze does in one call: each
      // data field read-only and every field fixed, the object closed.
      freeze(o);
      seal(pos);
      seal(inO);
      seal(outO);
      r.o = o;
      return r;
    }
    // How it was built turned, the joint that carries it (M16) and where its middle is come after out, and its type's spec last; each
    // only when the host sent it: without them a part is as it was before M16. Always a literal, never a property
    // added later, so a setter a script puts on Object.prototype never sees the part being made.
    if (turned) {
      o = sp === undefined
        ? { id: l[0], type: r.type, tags: r.tags, pos: pos, angle: 0, mass: l[3], in: inO, out: outO, rot: l[6], on: l[7], center: mid }
        : { id: l[0], type: r.type, tags: r.tags, pos: pos, angle: 0, mass: l[3], in: inO, out: outO, rot: l[6], on: l[7], center: mid, spec: sp };
      defineProperty(o, 'rot', lock);
      defineProperty(o, 'on', lock);
      defineProperty(o, 'center', lock);
    } else {
      o = sp === undefined
        ? { id: l[0], type: r.type, tags: r.tags, pos: pos, angle: 0, mass: l[3], in: inO, out: outO }
        : { id: l[0], type: r.type, tags: r.tags, pos: pos, angle: 0, mass: l[3], in: inO, out: outO, spec: sp };
    }
    stamp(o, r);
    defineProperty(o, 'mid', midProp); // not in its keys or JSON: what scripts saw before stays the same
    // Only the numbers change from tick to tick: nothing can be replaced, added, or deleted, so the refill always
    // reaches what the script sees and a script's own writes last one tick at most. Angle stays writable for the refill.
    if (sp !== undefined) defineProperty(o, 'spec', lock);
    for (var j = 0; j < fixed.length; j++) defineProperty(o, fixed[j], lock);
    seal(o);
    seal(pos);
    seal(inO);
    seal(outO);
    r.o = o;
    return r;
  }
  function setLayout(json) {
    dropRows(0, rows.length);
    gen++;
    var list = parse(json);
    nulls = nullsFor(list.length);
    rows = parse(nulls);
    for (var i = 0; i < list.length; i++) rows[i] = makeRow(list[i]);
    index = null;
    objs = null;
  }
  function put(key, o) {
    var bucket = index[key];
    if (bucket === undefined) index[key] = [o];
    else if (bucket[bucket.length - 1] !== o) bucket[bucket.length] = o;
  }
  function addIndex(r) {
    put(r.type, r.o);
    var tags = r.tags;
    for (var j = 0; j < tags.length; j++) put(tags[j], r.o);
  }
  function buildIndex() {
    index = create(null);
    for (var i = 0; i < rows.length; i++) addIndex(rows[i]);
  }
  /** Takes a part out of one list, or puts another in its place. */
  function swap(bucket, o, other) {
    var at = indexOf(bucket, o);
    if (at < 0) return;
    if (other !== null) {
      bucket[at] = other;
      return;
    }
    copyWithin(bucket, at, at + 1);
    bucket.length = bucket.length - 1;
  }
  function reindex(r, other) {
    swap(index[r.type], r.o, other);
    var tags = r.tags;
    for (var j = 0; j < tags.length; j++) swap(index[tags[j]], r.o, other);
  }
  // The layout after the robot changed, as a patch on the one held (frame.ts, layoutPatch): the parts that are as
  // they were keep their objects, so nothing is made again for them. A kept part object stays live across the change.
  function patchLayout(json) {
    var p = parse(json);
    var n = p[0];
    var ops = p[2];
    var live = index !== null;
    if (p[1] === 2) {
      // Only parts gone: the rest close up in place, last gap first, and so do the lists for the refill.
      if (objs !== null) closeLists(ops);
      for (var i = 0; i < ops.length; i++) dropRows(ops[i][0], ops[i][1]);
      for (var i = ops.length - 1; i >= 0; i--) {
        var gap = ops[i];
        if (live) for (var j = gap[0]; j < gap[1]; j++) reindex(rows[j], null);
        copyWithin(rows, gap[0], gap[1]);
      }
      rows.length = n;
      nulls = nullsFor(n);
      // Kept rows stay current (gen unchanged), at the places the shorter list gives them; without the lists they wait
      // for the refill, as every row does after the other kinds of change.
      if (objs !== null) {
        var first = rows.length;
        for (var i = 0; i < ops.length; i++) if (ops[i][0] < first) first = ops[i][0];
        placeRows(first);
      } else gen++;
      return;
    }
    objs = null;
    // Kept parts in their old order with new ones only after them (p[1] is 1): the lists for get() follow along.
    live = live && p[1] === 1;
    var text = nullsFor(n);
    var next = parse(text);
    var kept = new Uint8Array(rows.length);
    var k = 0;
    var seen = 0;
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      if (typeof op[0] === 'number') {
        // Old parts op[0] up to op[1], as they are.
        if (live) for (var j = seen; j < op[0]; j++) reindex(rows[j], null);
        for (var j = op[0]; j < op[1]; j++) { next[k++] = rows[j]; kept[j] = 1; }
        seen = op[1];
      } else {
        var r = makeRow(op);
        if (live) {
          if (op.length > 9) {
            // The old part op[9] with other values present: the new one stands where it stood.
            for (var j = seen; j < op[9]; j++) reindex(rows[j], null);
            reindex(rows[op[9]], r.o);
            seen = op[9] + 1;
          } else {
            addIndex(r);
          }
        }
        next[k++] = r;
      }
    }
    if (live) for (var j = seen; j < rows.length; j++) reindex(rows[j], null);
    else index = null;
    for (var j = 0; j < rows.length; j++) if (kept[j] === 0) drop(rows[j]);
    gen++;
    rows = next;
    nulls = text;
  }
  var noKeys = { down: [], pressed: [], released: [] };
  var lastExtras = '';
  var lastE = null;
  // The extras text of the last call: with binWrites the host sends none (undefined) when it is the same again.
  var lastText = '';
  // The view of the last numbers buffer: the QuickJS host hands the same buffer every call while the layout stands.
  var lastBuf = null;
  var lastF = null;
  function load(buf, extras, cbuf) {
    if (buf !== lastBuf) {
      lastF = new F64(buf);
      lastBuf = buf;
    }
    var f = lastF;
    F = f;
    calls++;
    // Every number finite (the usual case), or check each and hand over null as JSON would.
    var ok = f[0] === 1;
    var v;
    var k = 1;
    v = f[k++]; globalThis.frame = ok || v - v === 0 ? v : null;
    v = f[k++]; globalThis.dt = ok || v - v === 0 ? v : null;
    v = f[k++]; globalThis.time = ok || v - v === 0 ? v : null;
    v = f[k++]; var px = ok || v - v === 0 ? v : null;
    v = f[k++]; var py = ok || v - v === 0 ? v : null;
    v = f[k++]; var vx = ok || v - v === 0 ? v : null;
    v = f[k++]; var vy = ok || v - v === 0 ? v : null;
    v = f[k++]; var angle = ok || v - v === 0 ? v : null;
    v = f[k++]; var angVel = ok || v - v === 0 ? v : null;
    v = f[k++]; var mass = ok || v - v === 0 ? v : null;
    v = f[k++]; var stored = ok || v - v === 0 ? v : null;
    v = f[k++]; var capacity = ok || v - v === 0 ? v : null;
    v = f[k++]; var age = ok || v - v === 0 ? v : null;
    globalThis.self = { pos: { x: px, y: py }, vel: { x: vx, y: vy }, angle: angle, angVel: angVel, mass: mass, energy: { stored: stored, capacity: capacity }, age: age };
    if (objs === null) refillLists();
    var list = partsCopy();
    if (ok) {
      // Every part's place and angle, then the values of the parts that have any. Only the numbers are written, into
      // objects nothing outside this closure holds a setter on, so the order they are written in cannot be seen.
      var base = k;
      if (!lazyPoses) {
        // Every part's place and angle (with lazyPoses they are read from f when a script reads them, readX).
        var P = poses;
        var O = objs;
        var W = widths;
        var n = P.length;
        for (var i = 0; i < n; i++) {
          var pos = P[i];
          pos.x = f[k];
          pos.y = f[k + 1];
          O[i].angle = f[k + 2];
          k += W[i];
        }
      }
      // Every part's values, a shape at a time (with lazyPoses there are no shapes: they are read when a script reads them, readV).
      for (var g = 0; g < shapes.length; g++) {
        var s = shapes[g];
        s.fill(s.rows, s.at, s.n, f, base);
      }
    } else if (!lazyPoses) {
      // With lazyPoses there is nothing to write: a part's numbers are read when the script reads them, as null when not finite.
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        var pos = r.pos;
        v = f[k++]; pos.x = v - v === 0 ? v : null;
        v = f[k++]; pos.y = v - v === 0 ? v : null;
        v = f[k++]; r.o.angle = v - v === 0 ? v : null;
        var names = r.inN;
        var target = r.inO;
        for (var j = 0; j < names.length; j++) { v = f[k++]; target[names[j]] = v - v === 0 ? v : null; }
        names = r.outN;
        target = r.outO;
        for (var j = 0; j < names.length; j++) { v = f[k++]; target[names[j]] = v - v === 0 ? v : null; }
      }
    }
    globalThis.parts = list;
    // The same text as the last call's (keys and sight lists unchanged, no messages): what it gave then, with a new
    // empty inbox. Only the inbox reaches the script; the keys and the sight lists are copied before it sees them.
    if (extras === undefined) extras = lastText;
    else lastText = extras;
    var e;
    if (extras === '') e = null;
    else if (extras === lastExtras) e = lastE;
    else {
      e = parse(extras);
      lastExtras = e[2].length === 0 ? extras : '';
      lastE = e;
    }
    contactNums = cbuf === undefined ? null : cbuf;
    contactBy = e === null ? null : e[1];
    contactMade = false;
    // A script that put its own contacts in place of the one above (a function of that name) gets the list now.
    // The getter in place, looked up without making a descriptor: undefined when contacts is a plain value now or gone.
    if (getterOf(globalThis, 'contacts') !== contactsNow) globalThis.contacts = makeContacts();
    if (e === null) {
      keyState = noKeys;
      globalThis.inbox = [];
    } else {
      keyState = e[0];
      globalThis.inbox = e === lastE && lastExtras !== '' ? [] : e[2];
    }
    scans = 0;
    sends = 0;
    orders = 0;
    nanWarned = false;
    sleepWarned = false;
    sleepFor = 0;
    // The tick's lists of marks, logs and keys asked about: internal (only their contents go back), so emptied, not made again.
    marks.length = 0;
    if (!binWrites) writes = [];
    wcount = 0;
    logs.length = 0;
    asked.length = 0;
    // Tests only (the parity test compiles with inspect on): what the script sees, before it runs.
    if (inspecting) seen = stringify({ frame: globalThis.frame, dt: globalThis.dt, time: globalThis.time, self: globalThis.self, parts: globalThis.parts, keys: keyState, contacts: globalThis.contacts, inbox: globalThis.inbox });
  }
  function result() {
    return stringify({ writes: writes, logs: logs, marks: marks, keys: asked, sleep: sleepFor });
  }
  // With binWrites a call hands back a number, so the host reads no text the usual time: the count of its writes when
  // they are all on pairs the host has and there is nothing else to say but how long to sleep (the count plus 1024
  // times the ticks to sleep: the count is at most 1000, sleep at most 30), else -1 with JSON in the entry's text: the
  // count, the pairs numbered since the last JSON, logs, marks, keys and sleep.
  function resultCode() {
    // A toJSON a script put on objects or arrays changes the JSON result (and so breaks it, as it always did): that
    // result, as it was, with the writes made from the numbers. The pairs not sent yet go with a later result.
    if ('toJSON' in probeO || 'toJSON' in probeA) {
      writes = [];
      for (var i = 0; i < wcount; i++) {
        var pr = pairList[wbuf[2 * i]];
        writes[i] = [pr[0], pr[1], wbuf[2 * i + 1]];
      }
      entry.text = result();
      return -1;
    }
    if (newPairs.length === 0 && logs.length === 0 && marks.length === 0 && asked.length === 0) return wcount + sleepFor * 1024;
    entry.text = stringify({ n: wcount, pairs: newPairs, logs: logs, marks: marks, keys: asked, sleep: sleepFor });
    newPairs = [];
    return -1;
  }
  entry = {
    out: wout,
    text: '',
    layout: function (json) { setLayout(json); return ''; },
    // Parts made from here on take their spec from this table; parts already made keep the one they have.
    partSpecs: function (json) { specTable = parse(json); specReady = create(null); return ''; },
    patch: function (json) { patchLayout(json); return ''; },
    // The host's own buffer for the writes (QuickJS: one it can read in place, room for every write a call may make),
    // in place of the one made above, which stays held so the memory in use is what it was.
    useOut: function (buf) {
      if (!binWrites || !(buf instanceof ABuf) || buf.byteLength < 2 * 1000 * 8) return '';
      kept = wout;
      wout = buf;
      wbuf = new F64(buf);
      wcap = wbuf.length;
      entry.out = buf;
      return '';
    },
    setup: function (buf, extras, cbuf) {
      load(buf, extras, cbuf);
      globalThis.state = {};
      if (typeof globalThis.setup === 'function') globalThis.setup();
      return binWrites ? resultCode() : result();
    },
    tick: function (buf, extras, cbuf) {
      load(buf, extras, cbuf);
      if (typeof globalThis.tick === 'function') globalThis.tick();
      return binWrites ? resultCode() : result();
    },
    specs: function () { return stringify(specs); },
    // Host only (the parity test): what the script saw on its last call, taken before it ran, as one JSON text in
    // the order the old input had. Empty unless compiled with inspect on.
    inspect: function () { return seen; },
    hasTick: function () { return typeof globalThis.tick === 'function' ? 'true' : 'false'; }
  };
  return entry;
})(__seed, __params, typeof __scan === 'function' ? __scan : null, typeof __send === 'function' ? __send : null, __inspect === true, typeof __arena === 'object' ? __arena : null, typeof __repair === 'function' ? __repair : null, typeof __ground === 'object' ? __ground : null, typeof __lazyPoses === 'boolean' && __lazyPoses, typeof __binWrites === 'boolean' && __binWrites, typeof __plainSlice === 'boolean' && __plainSlice, typeof __sharedGetters === 'boolean' && __sharedGetters)
`;
