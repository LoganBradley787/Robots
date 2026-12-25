import { buildSky } from './Sky';
import { Application, Container, Graphics } from 'pixi.js';

export class Renderer {
  readonly app = new Application();
  /** Scene switching controls visibility. The Background preference controls renderability. */
  readonly sky = buildSky();
  /** Everything in world space goes in here; the camera transforms this container. */
  readonly world = new Container();
  /** Layers inside the world, back to front: grid and terrain, robots, debug outlines. */
  readonly backdrop = new Container();
  readonly bodies = new Container();
  readonly debug = new Graphics();
  /** The builder screen's scene; shown instead of `world` while building. */
  readonly builder = new Container();

  async init(parent: HTMLElement): Promise<void> {
    await this.app.init({
      resizeTo: window,
      background: 0x202934,
      antialias: true,
      resolution: window.devicePixelRatio || 1,
      autoDensity: true,
      preference: 'webgl',
    });
    parent.appendChild(this.app.canvas);
    this.app.stage.addChild(this.sky, this.world, this.builder);
    this.builder.visible = false;
    this.world.addChild(this.backdrop, this.bodies, this.debug);
    // A render group keeps its own list of what to draw, and moves as one on the graphics card. Without them a flame
    // that lights anywhere has Pixi list every sprite of the world again, every frame (two titans: about 6000).
    for (const group of [this.world, this.backdrop, this.bodies, this.builder]) group.enableRenderGroup();
  }

  showScene(scene: 'world' | 'builder'): void {
    this.sky.visible = scene === 'world';
    this.world.visible = scene === 'world';
    this.builder.visible = scene === 'builder';
  }

  get screenWidth(): number {
    return this.app.screen.width;
  }

  get screenHeight(): number {
    return this.app.screen.height;
  }
}
