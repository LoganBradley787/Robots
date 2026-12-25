import { AnimatedSprite, Container, Graphics, Sprite, type Texture } from 'pixi.js';
import { faceDir, footprintBox, footprintOf, opposite, recipePlacement, rootPartId, rotateCell, rotateFace, rotationRadians, type Blueprint, type BodyGroup, type BodyId, type PartInstance, type PartRegistry, type PhysicsWorld, type PlacedPart, type Robot } from '@robots/sim-core';
import { interpolateState } from './interpolate';
import { bodyOrder, mountLayout, partLayout, type SpriteLayout } from './robotLayout';
import { burnStep } from './burnRing';
import { damageTint, heatTint } from './damageTint';
import { multiplyTint, teamTint } from './teamTint';
import { PIXELS_PER_METER, toScreen, toScreenAngle } from './units';
import { partSprites } from './partSprites';
import { glowAlpha, glowColor } from './heatGlow';

/** Ion (`weapons/ion.ts`): a part with no power is dark violet. */
const ION_DEAD_TINT = 0x4a3a78;

/** Looks up an fx animation's frames by name. */
export type Animations = (name: string) => Texture[];

/** A part effect driven by one input channel: 0 is off, the channel max is full. */
interface Effect {
  partId: string;
  channel: string;
  max: number;
  /** Propeller spin: plays faster with the channel, holds a frame at zero. */
  spin?: AnimatedSprite;
  /** Thruster flame: shown above zero, longer and brighter with the channel. */
  flame?: AnimatedSprite;
  /** Batch: a swiveling thruster's flame turns with its swivel input (up to `deg` degrees, counterclockwise positive) from `base`. */
  swivel?: { deg: number; base: number };
}

/** What a robot is drawn with: part frames, fx animations, and the registry (M12: a bay's recipe ghosts). */
export interface RobotDrawing {
  frame: (name: string) => Texture;
  animations?: Animations;
  registry?: PartRegistry;
  /** The brown over a burnt fuse at a step (`burnRing`). */
  burn?: (step: number) => Texture;
}

/** One rigid body's drawing: a Container that moves with it, its flames and glows behind its sprites. */
interface BodyView {
  bodyId: BodyId;
  view: Container;
  flames: Container;
}

/**
 * One part's drawing, kept while the part lasts (M16): when its robot is rebuilt it stays where it is, or moves to the
 * body (and the robot) the part is on now, instead of being drawn again.
 */
interface PartView {
  partId: string;
  body: BodyView;
  /** The part's offset from its body's origin it is drawn at, in meters: a new origin shifts it. */
  localX: number;
  localY: number;
  /** Its sprites, the last one its own (a stretchy cup's tiles come first). */
  sprites: Sprite[];
  /** The health it was last tinted for, and the lit look (M10 armed, M11 burning) it last showed. */
  health: number;
  /** The heat it was last tinted for, in steps. Undefined until it first is. */
  heat?: number;
  /** Ion look it was last tinted for: 0 none, 1 dead. */
  ion?: number;
  /** The team it was last tinted for: a part that moves to a robot of another team (a dock, an undock) tints again. */
  team?: number;
  /** The brown over it, from the first burn on, and the step that shows (`burnStep`). */
  burn?: Sprite;
  burnt?: number;
  plain?: Texture;
  lit?: Texture;
  on?: boolean;
  /** A glow over a flare (M11), shown while it burns and flickering. */
  glow?: Graphics;
  /** Heat: the glow over a warm laser, gun or radiator (on top of its sprites), its size in pixels, and the heat step it shows. */
  hot?: Graphics;
  hotW?: number;
  hotH?: number;
  hotStep?: number;
  effect?: Effect;
  /** Air: a part whose whole plate turns with its `deflect` input (a wing), up to `deg` degrees from `base`. */
  turn?: { sprite: Sprite; base: number; deg: number };
}

/** What a bay shows while it builds: `box` sits at the bay's place on its body, the faint parts and the bar in it. */
interface BayPreview {
  partId: string;
  /** What it was drawn from. */
  placed: PlacedPart;
  recipe: Blueprint;
  box: Container;
  ghosts: Container[];
  bar: Graphics;
  shown: number;
}

/** A robot body about to be drawn: its parts, each with the drawing it had if any, and the body view it takes over. */
interface GroupPlan {
  group: BodyGroup;
  parts: { part: PartInstance; view: PartView | undefined }[];
  body?: BodyView;
}

/**
 * Parts from which a body is a render group of its own (its flames another): Pixi lists it again only when it changes,
 * and moves it without touching its sprites. Each costs a draw call, so small robots share the layer's.
 */
const OWN_GROUP = 60;

/** One Container per rigid body, one Sprite per part at its body-local offset. Only containers move per frame. */
export class RobotView {
  readonly root = new Container();
  /** The robot's `version` this view was drawn for: a rebuild (damage, a split) redraws it (`syncAll`). */
  version: number;
  readonly robot: Robot;
  private readonly drawing: RobotDrawing;
  /** In draw order (joint bodies first). */
  private bodies: BodyView[] = [];
  private parts = new Map<string, PartView>();
  /** The mounts of joint parts, on the bodies they hang from: drawn again at every rebuild. */
  private mounts: Sprite[] = [];
  /**
   * What each fabricator bay is building (M12): its recipe's parts, bottom row first, shown faint one by one as the
   * build goes, and a progress bar across the bay's floor. Hidden while it holds a finished (real) copy.
   */
  private builds: BayPreview[] = [];
  /** The same by bay, kept through rebuilds: a robot under fire is rebuilt most ticks, and its bays look the same after. */
  private previews = new Map<string, BayPreview>();
  /** What holds the ghosts and bars of each body with bays, over its sprites: a group of its own, as they change all the time. */
  private works: Container[] = [];
  /** Batch: the rod of each piston, drawn on the head's body from its rest cell to where the head is now. */
  private rods: { partId: string; jointId: number; rod: Graphics; dx: number; dy: number; len?: number }[] = [];
  private frames = 0;

  /** A view of the robot drawn from scratch; `syncAll` keeps views up to date as robots are rebuilt. */
  constructor(robot: Robot, drawing: RobotDrawing, draw = true) {
    this.robot = robot;
    this.drawing = drawing;
    this.version = robot.version;
    if (draw) this.apply(this.plan(() => undefined));
  }

  /**
   * Brings the views up to date with the robots (M16): a robot gone loses its view, a new piece gets one, and a robot
   * rebuilt (it lost parts, split, or grew) is drawn again from the drawings it and the robots it broke from had. A
   * part still there keeps its sprites: on the same body they stay put, on another they move to that body's container,
   * and a body made of the parts of an old one takes over the old one's container (the one with most of its parts).
   * Only new parts are drawn new, and only the drawings of lost parts are destroyed. New views go on top of `layer`.
   */
  static syncAll(views: Map<number, RobotView>, robots: readonly Robot[], drawing: RobotDrawing, layer: Container): void {
    let changed = views.size !== robots.length;
    for (const r of robots) if (views.get(r.id)?.version !== r.version) changed = true;
    if (!changed) return;
    const live = new Map(robots.map((r) => [r.id, r]));
    // Views of robots rebuilt or gone give their drawings up; the parts still there are taken back below.
    const pools = new Map<number, Map<string, PartView>>();
    const parentOf = new Map<number, number>();
    const freed: BodyView[] = [];
    const gone: RobotView[] = [];
    for (const [id, v] of views) {
      const r = live.get(id);
      if (r !== undefined && r.version === v.version) continue;
      if (v.robot.brokeFrom !== undefined) parentOf.set(id, v.robot.brokeFrom);
      pools.set(id, v.release(freed));
      if (r !== undefined) continue;
      views.delete(id);
      gone.push(v);
    }
    for (const r of robots) if (r.brokeFrom !== undefined) parentOf.set(r.id, r.brokeFrom);
    // A part's drawing is with its robot's old view, or with the view of a robot it broke from (a piece of a piece
    // made since the last sync is two steps away).
    const take = (robotId: number, partId: string): PartView | undefined => {
      for (let at: number | undefined = robotId, hops = 0; at !== undefined && hops < 64; at = parentOf.get(at), hops++) {
        const pool = pools.get(at);
        const pv = pool?.get(partId);
        if (pv === undefined) continue;
        pool?.delete(partId);
        return pv;
      }
      return undefined;
    };
    const plans: { view: RobotView; groups: GroupPlan[] }[] = [];
    for (const r of robots) {
      let view = views.get(r.id);
      if (view !== undefined && !pools.has(r.id)) continue;
      if (view === undefined) {
        view = new RobotView(r, drawing, false);
        views.set(r.id, view);
        layer.addChild(view.root);
      }
      plans.push({ view, groups: view.plan((partId) => take(r.id, partId)) });
    }
    // Each old body goes to the new body with most of its parts; the others get new containers.
    const offers: { plan: GroupPlan; body: BodyView; count: number }[] = [];
    for (const { groups } of plans) {
      for (const plan of groups) {
        const count = new Map<BodyView, number>();
        for (const { view } of plan.parts) if (view) count.set(view.body, (count.get(view.body) ?? 0) + 1);
        for (const [body, n] of count) offers.push({ plan, body, count: n });
      }
    }
    offers.sort((a, b) => b.count - a.count);
    const claimed = new Set<BodyView>();
    for (const o of offers) {
      if (o.plan.body !== undefined || claimed.has(o.body)) continue;
      o.plan.body = o.body;
      claimed.add(o.body);
    }
    for (const { view, groups } of plans) view.apply(groups);
    // What is left is lost: on a body still drawn, part by part; the rest with their bodies.
    for (const pool of pools.values()) for (const pv of pool.values()) if (claimed.has(pv.body)) disposePart(pv);
    for (const b of freed) if (!claimed.has(b)) b.view.destroy({ children: true });
    for (const v of gone) {
      for (const p of v.previews.values()) p.box.destroy({ children: true });
      v.root.destroy({ children: true });
    }
  }

  /** Gives up this view's drawing for a redraw: its parts' drawings (returned) and its bodies (into `freed`). */
  private release(freed: BodyView[]): Map<string, PartView> {
    for (const m of this.mounts) m.destroy();
    for (const r of this.rods) r.rod.destroy();
    for (const p of this.previews.values()) p.box.removeFromParent();
    for (const w of this.works) w.destroy({ children: true });
    this.mounts = [];
    this.rods = [];
    this.builds = [];
    this.works = [];
    freed.push(...this.bodies);
    this.bodies = [];
    const parts = this.parts;
    this.parts = new Map();
    return parts;
  }

  /** The robot's bodies as they are now, each part with the drawing `take` finds for it. */
  private plan(take: (partId: string) => PartView | undefined): GroupPlan[] {
    return this.robot.groups.map((group) => {
      const parts: GroupPlan['parts'] = [];
      for (const id of group.partIds) {
        const part = this.robot.parts.get(id);
        if (part) parts.push({ part, view: take(id) });
      }
      return { group, parts };
    });
  }

  /** Draws the robot as planned: parts kept, moved or drawn new, then mounts, rods and bays, bodies in draw order. */
  private apply(groups: GroupPlan[]): void {
    const robot = this.robot;
    this.version = robot.version;
    const bodies = groups.map((g) => {
      const body = g.body ?? newBody();
      body.bodyId = g.group.bodyId;
      return body;
    });
    const parts = new Map<string, PartView>();
    groups.forEach((g, i) => {
      const body = bodies[i] as BodyView;
      for (const { part, view } of g.parts) parts.set(part.id, view ? movePart(view, part, body) : this.drawPart(part, body));
      if (g.parts.length >= OWN_GROUP) {
        body.view.enableRenderGroup();
        body.flames.enableRenderGroup();
      }
    });
    this.parts = parts;
    for (const g of robot.groups) {
      const m = mountLayout(robot, g);
      const parent = m ? bodies[m.parentGroup] : undefined;
      if (!m || !parent) continue;
      const sprite = this.sprite(m.sprite);
      parent.view.addChild(sprite);
      this.mounts.push(sprite);
    }
    const order = groups.map((g, i) => ({ group: g.group.index, body: bodies[i] as BodyView })).sort(bodyOrder(robot));
    for (const { group, body } of order) {
      this.addRod(group, body.view);
      if (this.drawing.registry) this.addBuilds(group, body.view, this.drawing.frame, this.drawing.registry);
    }
    // Bays lost, or on a piece that broke off.
    for (const [id, p] of this.previews) {
      if (p.box.parent) continue;
      p.box.destroy({ children: true });
      this.previews.delete(id);
    }
    this.bodies = order.map((o) => o.body);
    const views = this.bodies.map((b) => b.view);
    if (views.length !== this.root.children.length || views.some((v, i) => this.root.children[i] !== v)) {
      this.root.removeChildren();
      if (views.length > 0) this.root.addChild(...views);
    }
  }

  /** A sprite as laid out, at its place on its body. */
  private sprite(s: SpriteLayout): Sprite {
    const sprite = new Sprite(this.drawing.frame(s.frame));
    place(sprite, s);
    return sprite;
  }

  /** A part drawn new on a body: its sprites, and its glow and flame behind them. */
  private drawPart(part: PartInstance, body: BodyView): PartView {
    const { frame, animations } = this.drawing;
    const def = part.def;
    const pv: PartView = { partId: part.id, body, localX: part.localX, localY: part.localY, sprites: [], health: Number.NaN };
    const layout = partLayout(part);
    for (const s of layout) {
      let sprite: Sprite;
      if (s.animation && animations && s.channel) {
        const spin = new AnimatedSprite(animations(s.animation));
        spin.animationSpeed = 0;
        place(spin, s);
        (pv.effect ??= { partId: part.id, channel: s.channel, max: 1 }).spin = spin;
        sprite = spin;
      } else {
        sprite = this.sprite(s);
      }
      body.view.addChild(sprite);
      pv.sprites.push(sprite);
      if (s.overlay && animations && s.channel) {
        const flame = new AnimatedSprite(animations(s.overlay.name));
        flame.anchor.set(0.5, 0);
        flame.width = PIXELS_PER_METER;
        flame.height = PIXELS_PER_METER;
        const o = toScreen(s.overlay);
        flame.position.set(o.x, o.y);
        flame.rotation = toScreenAngle(s.rotation);
        flame.visible = false;
        flame.animationSpeed = 0.35;
        flame.play();
        const effect = (pv.effect ??= { partId: part.id, channel: s.channel, max: 1 });
        effect.flame = flame;
        const swivelDeg = def.behaviorConfig?.swivel ?? 0;
        if (swivelDeg > 0) effect.swivel = { deg: swivelDeg, base: s.rotation };
      }
    }
    if (pv.effect) pv.effect.max = def.inputs.find((c) => c.name === pv.effect?.channel)?.max ?? 1;
    const own = layout[layout.length - 1] as SpriteLayout;
    const turnDeg = def.behaviorConfig?.deflect ?? 0;
    if (turnDeg > 0 && def.inputs.some((c) => c.name === 'deflect') && !own.animation) pv.turn = { sprite: pv.sprites[pv.sprites.length - 1] as Sprite, base: own.rotation, deg: turnDeg };
    // A part that needs arming (M10) swaps to its armed frame once armed; a decoy (M11) to its lit frame while it burns.
    const litName = def.arming === true ? def.sprite.armedFrame : def.decoy !== undefined || def.jammer !== undefined ? def.sprite.litFrame : undefined;
    if (litName !== undefined && !own.animation && !def.sprite.tiles) {
      pv.plain = (pv.sprites[pv.sprites.length - 1] as Sprite).texture;
      pv.lit = frame(litName);
    }
    if (def.decoy !== undefined || def.jammer !== undefined) {
      const glow = new Graphics();
      // Batch: a jamming pod glows cyan instead of orange.
      const rings = def.jammer !== undefined ? ([[1.6, 0x2ab6d8, 0.12], [1.0, 0x4fe3ff, 0.22], [0.5, 0xc8f6ff, 0.5]] as const) : ([[1.6, 0xff8a2a, 0.12], [1.0, 0xffc04a, 0.22], [0.5, 0xfff2c0, 0.5]] as const);
      for (const [r, color, alpha] of rings) glow.circle(0, 0, r * PIXELS_PER_METER).fill({ color, alpha });
      glow.blendMode = 'add';
      const p = toScreen(own);
      glow.position.set(p.x, p.y);
      glow.visible = false;
      body.flames.addChild(glow);
      pv.glow = glow;
    }
    if (pv.effect?.flame) body.flames.addChild(pv.effect.flame);
    if (def.heat !== undefined || def.radiator !== undefined) {
      const hot = new Graphics();
      hot.blendMode = 'add';
      const p = toScreen(own);
      hot.position.set(p.x, p.y);
      hot.rotation = toScreenAngle(own.rotation);
      hot.visible = false;
      body.view.addChild(hot);
      pv.hot = hot;
      pv.hotW = own.w * PIXELS_PER_METER;
      pv.hotH = own.h * PIXELS_PER_METER;
    }
    return pv;
  }

  /**
   * Heat: a warm part glows on top of its sprite, red to orange to white, with a hot rim; past half full (where it
   * slows) the glow flickers. Redrawn only when its heat moves a step of a thirty-second.
   */
  private showHot(p: PartView, temp: number): void {
    const hot = p.hot as Graphics;
    const color = glowColor(temp);
    if (color === undefined) {
      hot.visible = false;
      p.hotStep = undefined;
      return;
    }
    hot.visible = true;
    const step = Math.round(temp * 32);
    if (step !== p.hotStep) {
      p.hotStep = step;
      const w = p.hotW ?? PIXELS_PER_METER;
      const h = p.hotH ?? PIXELS_PER_METER;
      const a = glowAlpha(temp);
      hot.clear();
      hot.rect(-w / 2 - 3, -h / 2 - 3, w + 6, h + 6).fill({ color, alpha: a * 0.35 });
      hot.rect(-w / 2, -h / 2, w, h).fill({ color, alpha: a * 0.6 }).stroke({ color, width: 3, alpha: Math.min(1, a + 0.15) });
    }
    hot.alpha = temp > 0.5 ? 0.75 + 0.25 * Math.sin(this.frames * 0.7 + hot.x * 0.01) : 1;
  }

  /** Batch: a piston's rod, on the body of its head (which slides), from the head back toward its sleeve. */
  private addRod(group: number, view: Container): void {
    const joint = this.robot.groups[group]?.joint;
    const part = joint ? this.robot.parts.get(joint.partId) : undefined;
    if (!joint || !part || part.def.joint?.kind !== 'prismatic') return;
    const way = faceDir(opposite(rotateFace(part.def.joint.mountFace, part.rot)));
    const rod = new Graphics();
    // Under the head's sprites (over the flames, which come first), so the plate covers its end.
    view.addChildAt(rod, 1);
    this.rods.push({ partId: part.id, jointId: joint.jointId, rod, dx: -way.x, dy: -way.y });
  }

  /** The preview of each bay on this body, over its sprites: the one it had, or a new one. */
  private addBuilds(group: number, view: Container, frame: (name: string) => Texture, registry: PartRegistry): void {
    let works: Container | undefined;
    for (const placed of this.robot.blueprint.parts) {
      if (placed.makes === undefined) continue;
      const bay = this.robot.parts.get(placed.id);
      if (!bay || bay.group !== group || !bay.def.fabricate) continue;
      const recipe = this.robot.blueprint.recipes?.find((r) => r.name === placed.makes)?.blueprint;
      if (!recipe) continue;
      let preview = this.previews.get(placed.id);
      if (preview?.placed !== placed || preview.recipe !== recipe) {
        preview?.box.destroy({ children: true });
        this.previews.delete(placed.id);
        preview = bayPreview(bay, placed, recipe, frame, registry);
        if (!preview) continue;
        this.previews.set(placed.id, preview);
      }
      if (works === undefined) {
        works = new Container();
        works.enableRenderGroup();
        view.addChild(works);
        this.works.push(works);
      }
      const at = toScreen({ x: bay.localX, y: bay.localY });
      preview.box.position.set(at.x, at.y);
      works.addChild(preview.box);
      this.builds.push(preview);
    }
  }

  /** A burnt part's brown at a step: one sprite over the part, only for parts that have burnt, on one shared texture a step. */
  private showBurn(p: PartView, part: PartInstance, step: number): void {
    const ring = this.drawing.burn?.(step);
    if (!ring) return;
    p.burnt = step;
    if (p.burn) {
      p.burn.texture = ring;
      return;
    }
    p.burn = new Sprite(ring);
    const layout = partLayout(part);
    place(p.burn, layout[layout.length - 1] as SpriteLayout);
    p.body.view.addChild(p.burn);
    // Takes the part's tint on the way out of `sync`.
    p.health = Number.NaN;
  }

  sync(physics: PhysicsWorld, alpha: number, value?: (partId: string, channel: string) => number | undefined): void {
    for (const b of this.bodies) {
      const s = interpolateState(physics.prevState(b.bodyId), physics.state(b.bodyId), alpha);
      const p = toScreen(s);
      b.view.position.set(p.x, p.y);
      b.view.rotation = toScreenAngle(s.angle);
    }
    for (const b of this.builds) {
      const bay = this.robot.parts.get(b.partId);
      const building = bay !== undefined && bay.holding !== true && (bay.progress ?? 0) > 0;
      const progress = building ? (bay?.progress ?? 0) : 0;
      const shown = building ? Math.min(b.ghosts.length, Math.floor(progress * b.ghosts.length) + 1) : 0;
      // Nothing building, and nothing of the last build still showing.
      if (shown === 0 && b.shown === 0) continue;
      b.shown = shown;
      b.ghosts.forEach((g, i) => (g.visible = i < shown));
      b.bar.visible = building;
      b.bar.scale.x = progress;
    }
    for (const r of this.rods) {
      const len = physics.sliderPosition(r.jointId);
      if (r.len !== undefined && Math.abs(len - r.len) < 0.002) continue;
      r.len = len;
      r.rod.clear();
      if (len < 0.02) continue;
      const w = 0.22 * PIXELS_PER_METER;
      const l = len * PIXELS_PER_METER;
      // The head's origin is its cell (the body origin, drawn at the view's origin); the rod's middle is half its length back.
      const c = toScreen({ x: (r.dx * len) / 2, y: (r.dy * len) / 2 });
      const vertical = r.dx === 0;
      const [rw, rh] = vertical ? [w, l] : [l, w];
      r.rod.rect(c.x - rw / 2, c.y - rh / 2, rw, rh).fill({ color: 0x8a9099 }).stroke({ color: 0x454a52, width: 2 });
    }
    this.frames++;
    for (const p of this.parts.values()) {
      const part = this.robot.parts.get(p.partId);
      if (!part) continue;
      const on = part.armed === true || (part.burn ?? 0) > 0;
      if (p.lit && on !== p.on) {
        p.on = on;
        const sprite = p.sprites[p.sprites.length - 1] as Sprite;
        sprite.texture = (on ? p.lit : p.plain) ?? sprite.texture;
        sprite.width = PIXELS_PER_METER * (part.def.footprint.length === 1 ? 1 : footprintBox(part.def, part.footprint).w);
        sprite.height = PIXELS_PER_METER * (part.def.footprint.length === 1 ? 1 : footprintBox(part.def, part.footprint).h);
      }
      // Steps of a sixteenth: a reactor's heat changes every tick, its tint need not.
      const heat = Math.round(Math.max(part.heat ?? 0, part.temp ?? 0) * 16) / 16;
      if (p.hot) this.showHot(p, part.temp ?? 0);
      const burnt = burnStep(part.burnt ?? 0);
      if (burnt !== (p.burnt ?? 0)) this.showBurn(p, part, burnt);
      // Ion: a dead part is drawn dark violet while it lasts (`status`, `weapons/ion.ts`).
      const ion = part.status?.ion !== undefined ? 1 : 0;
      if (part.health !== p.health || heat !== p.heat || ion !== (p.ion ?? 0) || this.robot.team !== p.team) {
        p.health = part.health;
        p.heat = heat;
        p.ion = ion;
        p.team = this.robot.team;
        const base = multiplyTint(multiplyTint(damageTint(part.health / part.def.health), heatTint(heat)), teamTint(this.robot.team));
        const tint = ion === 1 ? multiplyTint(base, ION_DEAD_TINT) : base;
        for (const sprite of p.sprites) sprite.tint = tint;
        if (p.burn) p.burn.tint = tint;
      }
      if (p.glow) {
        p.glow.visible = (part.burn ?? 0) > 0;
        if (p.glow.visible) p.glow.alpha = 0.75 + 0.25 * Math.sin(this.frames * 0.9 + p.glow.x);
      }
      if (p.turn) {
        const tilt = Math.max(-1, Math.min(1, value?.(p.partId, 'deflect') ?? 0)) * p.turn.deg * (Math.PI / 180);
        p.turn.sprite.rotation = toScreenAngle(p.turn.base + tilt);
      }
      const e = p.effect;
      if (!e) continue;
      const t = Math.max(0, Math.min(1, (value?.(e.partId, e.channel) ?? 0) / e.max));
      if (e.spin) {
        if (t > 0 && !e.spin.playing) e.spin.play();
        if (t === 0 && e.spin.playing) e.spin.gotoAndStop(0);
        e.spin.animationSpeed = 0.15 + 0.6 * t;
      }
      if (e.flame) {
        e.flame.visible = t > 0;
        // Out of sight: nothing about it matters until it lights.
        if (t === 0) continue;
        e.flame.alpha = 0.45 + 0.55 * t;
        e.flame.height = PIXELS_PER_METER * (0.45 + 0.75 * t);
        if (e.swivel) {
          const tilt = Math.max(-1, Math.min(1, value?.(e.partId, 'swivel') ?? 0)) * e.swivel.deg * (Math.PI / 180);
          e.flame.rotation = toScreenAngle(e.swivel.base + tilt);
        }
      }
    }
  }
}

/** A body's view: its container, with the container of its flames and glows first, so they draw behind its sprites. */
/** The faint copy of a bay's recipe, laid out where the finished one will sit, and its bar. Undefined when it does not fit. */
function bayPreview(bay: PartInstance, placed: PlacedPart, recipe: Blueprint, frame: (name: string) => Texture, registry: PartRegistry): BayPreview | undefined {
  const where = recipePlacement(placed, recipe, registry);
  const rootId = rootPartId(recipe, registry);
  const root = recipe.parts.find((p) => p.id === rootId);
  if (!where.ok || !root) return undefined;
  const box = new Container();
  const ghosts = recipe.parts
    .filter((p) => registry.has(p.part))
    .map((p) => {
      const off = rotateCell({ x: p.x - root.x, y: p.y - root.y }, where.rot);
      const rot = ((p.rot + where.rot) % 360) as 0 | 90 | 180 | 270;
      const def = registry.get(p.part);
      // One ghost per part, drawn as the part is (a sized bay in a recipe too).
      const c = new Container();
      for (const t of partSprites(def, rot, footprintOf(def, p.size))) {
        const s = new Sprite(frame(t.frame));
        s.anchor.set(0.5);
        s.width = PIXELS_PER_METER * t.w;
        s.height = PIXELS_PER_METER * t.h;
        if (t.flip) s.scale.x *= -1;
        const pos = toScreen({ x: where.at.x + off.x - bay.x + t.x, y: where.at.y + off.y - bay.y + t.y });
        s.position.set(pos.x, pos.y);
        s.rotation = toScreenAngle(rotationRadians(rot));
        c.addChild(s);
      }
      c.alpha = 0.4;
      c.visible = false;
      box.addChild(c);
      // The recipe sits in the bay as it is (turned only with the bay), so its own rows are the bay's, bottom first.
      return { s: c, order: p.y };
    })
    .sort((a, b) => a.order - b.order)
    .map((g) => g.s);
  // Drawn once at its full width and stretched to the progress.
  const bar = new Graphics();
  // Across the floor under the whole hollow, however wide the bay is.
  const width = footprintBox(bay.def, bay.footprint).w - 2;
  const p = toScreen(rotateCell({ x: (width - 1) / 2, y: -0.38 }, bay.rot));
  bar.rotation = toScreenAngle(rotationRadians(bay.rot));
  const barW = PIXELS_PER_METER * (width + 1.6);
  // From its left end, so stretching grows it to the right.
  bar.position.set(p.x - (Math.cos(bar.rotation) * barW) / 2, p.y - (Math.sin(bar.rotation) * barW) / 2);
  bar.rect(0, -3, barW, 6).fill({ color: 0x38d6ff, alpha: 0.9 });
  bar.visible = false;
  box.addChild(bar);
  return { partId: bay.id, placed, recipe, box, ghosts, bar, shown: 0 };
}

function newBody(): BodyView {
  const view = new Container();
  const flames = new Container();
  view.addChild(flames);
  return { bodyId: 0, view, flames };
}

/** Sets a sprite to its layout: centered, sized to its cells, mirrored if flipped, at its place on its body. */
function place(sprite: Sprite, s: SpriteLayout): void {
  sprite.anchor.set(0.5);
  sprite.width = PIXELS_PER_METER * s.w;
  sprite.height = PIXELS_PER_METER * s.h;
  if (s.flip) sprite.scale.x *= -1;
  const p = toScreen(s);
  sprite.position.set(p.x, p.y);
  sprite.rotation = toScreenAngle(s.rotation);
}

/**
 * A part's drawing onto the body it is on now: shifted by how far its body's origin moved (a body that lost its first
 * part starts at another), and into that body's containers if it was on another. Turned the same: a rebuilt body
 * keeps the angle of the one its parts were on.
 */
function movePart(pv: PartView, part: PartInstance, body: BodyView): PartView {
  const dx = part.localX - pv.localX;
  const dy = part.localY - pv.localY;
  if (dx !== 0 || dy !== 0) {
    const d = toScreen({ x: dx, y: dy });
    for (const s of pv.sprites) s.position.set(s.x + d.x, s.y + d.y);
    pv.burn?.position.set(pv.burn.x + d.x, pv.burn.y + d.y);
    pv.glow?.position.set(pv.glow.x + d.x, pv.glow.y + d.y);
    pv.hot?.position.set(pv.hot.x + d.x, pv.hot.y + d.y);
    pv.effect?.flame?.position.set(pv.effect.flame.x + d.x, pv.effect.flame.y + d.y);
    pv.localX = part.localX;
    pv.localY = part.localY;
  }
  if (pv.body !== body) {
    for (const s of pv.sprites) body.view.addChild(s);
    if (pv.burn) body.view.addChild(pv.burn);
    if (pv.glow) body.flames.addChild(pv.glow);
    if (pv.hot) body.view.addChild(pv.hot);
    if (pv.effect?.flame) body.flames.addChild(pv.effect.flame);
    pv.body = body;
  }
  return pv;
}

/** A lost part's drawing, gone from its body. */
function disposePart(pv: PartView): void {
  for (const s of pv.sprites) s.destroy();
  pv.burn?.destroy();
  pv.glow?.destroy();
  pv.hot?.destroy();
  pv.effect?.flame?.destroy();
}
