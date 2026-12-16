import { Container, Graphics, Text } from 'pixi.js';
import type { CameraState } from './camera';
import { PIXELS_PER_METER } from './units';

/** The scale sits just below y=0. Labels stay legible and follow the same transform as the terrain. */
export class GroundScale extends Container {
  private ticks = new Graphics();
  private labels: Text[] = [];
  private last = '';

  constructor() {
    super();
    this.addChild(this.ticks);
  }

  update(cam: CameraState, width: number, groundWidth: number): void {
    const px = cam.zoom * PIXELS_PER_METER;
    const unit = 10 ** Math.floor(Math.log10(110 / px));
    const step = [1, 2, 5, 10].find((n) => n * unit * px >= 110)! * unit;
    const start = Math.ceil(Math.max(-groundWidth / 2, cam.x - width / (2 * px)) / step);
    const end = Math.floor(Math.min(groundWidth / 2, cam.x + width / (2 * px)) / step);
    const key = [start, end, step, cam.zoom].join(',');
    if (this.last === key) return;
    this.last = key;
    this.scale.set(1 / cam.zoom);
    this.ticks.clear();
    let used = 0;
    for (let i = start; i <= end; i++) {
      const x = i * step * px;
      this.ticks.rect(x - 1, 2, 2, 9);
      let label = this.labels[used++];
      if (!label) {
        label = new Text({ style: { fontFamily: 'monospace', fontWeight: 'bold', fontSize: 11, fill: 0xdecda8 } });
        label.anchor.set(.5, 0);
        this.labels.push(label);
        this.addChild(label);
      }
      label.visible = true;
      label.position.set(x, 13);
      label.text = `${i * step} m`;
    }
    this.ticks.fill({ color: 0xe5d6ae, alpha: .8 });
    for (let i = used; i < this.labels.length; i++) this.labels[i]!.visible = false;
  }
}
