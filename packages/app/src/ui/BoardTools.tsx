import { useMemo, useState } from 'preact/hooks';
import type { PartRegistry } from '@robots/sim-core';
import { boundsOf } from '../builder/measure';
import { PIXELS_PER_METER } from '../render/units';
import type { BuilderActions } from './actions';
import type { AppState } from './appState';
import { useStore, type Store } from './store';
import { Icon } from './Icon';
import { Sprite } from './kit';

export function BoardTools({ store, registry, actions }: { store: Store<AppState>; registry: PartRegistry; actions: BuilderActions }) {
  const xray = useStore(store, (s) => s.builder.xray);
  const [measure, setMeasure] = useState(true);
  const draft = useStore(store, (s) => s.builder.draft);
  const selection = useStore(store, (s) => s.builder.selection);
  const camera = useStore(store, (s) => s.boardCamera);
  const core = useStore(store, (s) => s.icons.core);
  const idle = useStore(store, ({ builder: b, scriptEditor }) =>
    !scriptEditor && !b.fill && !b.dragging && !b.held && !b.stamp && !b.copy && !b.eraser && !b.mirror.on);
  const box = useMemo(() => {
    if (!measure) return;
    const ids = selection.length ? new Set(selection) : undefined;
    return boundsOf(ids ? draft.parts.filter((p) => ids.has(p.id)) : draft.parts, registry);
  }, [draft, selection, measure, registry]);
  if (!camera) return null;
  const px = camera.zoom * PIXELS_PER_METER;
  const left = (x: number) => `calc(50% + ${(x - camera.x) * px}px)`;
  const top = (y: number) => `calc(50% + ${(camera.y - y) * px}px)`;
  const cx = Math.round(camera.x), cy = Math.round(camera.y);
  return (
    <>
      <div class="view-tools">
        <button class="btn" aria-pressed={measure} title="Show the width and height of the robot or selection" onClick={() => setMeasure(!measure)}>
          <Icon name="ruler" />Measure
        </button>
        <button class="btn" aria-pressed={xray} title="Mark the seams under heavy load with all engines at full throttle: yellow from 65% of what they hold, orange at 100% (blinking: it will snap), red from 150%. No marks: nothing is over 65%" onClick={() => actions.toggleXray()}>X-ray</button>
        <button class="btn" title="Fit the whole robot in view (Home)" onClick={() => actions.fitView()}><Icon name="fit" />Fit</button>
        {selection.length > 0 && <button class="btn" title="Fit selected parts in view (Shift+Home)" onClick={() => actions.fitView(true)}>Fit selected</button>}
      </div>
      {box && (
        <div class={`dimensions${selection.length ? ' selected' : ''}`} style={{
          left: left(box.left - .5), top: top(box.top + .5), width: box.width * px, height: box.height * px,
        }}>
          <div class="span-x"><span>{box.width} m</span></div>
          <div class="span-y"><span>{box.height} m</span></div>
        </div>
      )}
      {!draft.parts.length && idle && (
        <button class="first-core" onClick={() => actions.startCore(cx, cy)} title="Place your first core here" style={{
          left: left(cx), top: top(cy), width: Math.max(px, 36), height: Math.max(px, 36),
        }}>
          <Sprite src={core} size={Math.round(Math.max(px, 36))} />
          <span>+ Place core</span>
        </button>
      )}
    </>
  );
}
