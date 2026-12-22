import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';
import { worldKeyCap } from '../app/keys';
import type { Store } from './store';
import { useStore } from './store';
import type { AppState } from './appState';
import { teamName } from '../world/deploySettings';
import { FAR_DISTANCES, robotsText } from '../world/removal';
import { Button, Popover, Slider } from './kit';

/** The terrain brush's sizes (radius, m) in the Brush menu. */
const BRUSH_SIZES = [
  { label: 'Small', r: 0.6 },
  { label: 'Medium', r: 1.6 },
  { label: 'Large', r: 3 },
  { label: 'Huge', r: 6 },
] as const;
/** Reloads the page on another terrain (or none), keeping the rest of the address (`?duel=` and its spots). */
function goTerrain(recipe: string | undefined): void {
  const q = new URLSearchParams(window.location.search);
  if (recipe === undefined) q.delete('terrain');
  else q.set('terrain', recipe);
  const s = q.toString();
  window.location.assign(`${window.location.pathname}${s ? `?${s}` : ''}`);
}

export interface WorldActions {
  worldTogglePause(): void;
  worldStep(): void;
  /** Straight to one speed of `TIME_SCALES` (the time panel's arrows). */
  worldSetSpeed(index: number): void;
  worldCamera(): void;
  worldHome(): void;
  worldToggleDebug(): void;
  worldToggleGrid(): void;
  worldToggleBackground(): void;
  worldReset(): void;
  clearDebris(): void;
  /** M16: arms or disarms the remove cursor (a click removes the robot under it). */
  toggleRemoving(): void;
  /** Arms or disarms the Move cursor: a click picks a robot up as it is, the next puts it down. */
  toggleMoving(): void;
  /** Arms or disarms the Strip cursor: a click or a drag takes the parts under it off a robot, never its core. */
  toggleStripping(): void;
  /** Terrain: arms the terrain brush with a material's char (' ' digs), or disarms it. */
  toggleBrush(mat: string): void;
  /** The terrain brush's radius from now on, m. */
  setBrushRadius(r: number): void;
  /** Terrain: saves the ground as it is now into worlds/ (asks for a name). */
  saveTerrain(): void;
  /** M16: removes every robot past Remove far away's distance from the camera, and picks that distance (meters). */
  removeFar(): void;
  setFarDistance(meters: number): void;
  /** M16: removes every robot of a team, with the pieces that broke off them. */
  removeTeam(team: number): void;
  saveReplay(): void;
  toggleUnlimitedEnergy(): void;
  /** Smooth: slow scripts may skip ticks so the frame rate holds (`app/scriptScheduler.ts`). */
  toggleSmooth(): void;
  /** Whether robot scripts run on the browser's own engine (`app/scriptEngine.ts`), and switching (reloads the page). */
  fastScripts: boolean;
  toggleFastScripts(): void;
  /** The Sandbox rule that turns off what smoke clouds and jammers do to sensors. */
  toggleNoSmokeOrJam(): void;
  /** The world rule Limping: hurt parts work worse, smoke and sputter. */
  toggleLimp(): void;
  /** Ion experiment: armor plates shield what is behind them from an ion burst. */
  toggleFaraday(): void;
  /** World rule Heat: lasers and guns warm and slow when hot, radiators cool them. */
  toggleHeat(): void;
  /** Stress (prototype): the structure rule and its X-ray view. */
  toggleStructure(): void;
  toggleXray(): void;
  toggleDeployTeam(): void;
  /** M15: sound off and on, its volume (0 to 1), and whether far sounds arrive late. */
  toggleMute(): void;
  setVolume(volume: number): void;
  toggleSoundDelay(): void;
  /** M9: drops `n` hovering drones, or `n` enemy drones a side for a battle, around the middle of the screen. */
  stress(kind: 'hover' | 'battle', n: number): void;
  toBuilder(): void;
}

const HOVER_COUNTS = [10, 25, 50, 100];

/**
 * The world bar (M16 step 7): a small bar in the middle of the bottom edge (back to the builder, and the team the next
 * robot joins) and two menus. View holds what changes how you see and hear the world; Sandbox holds what changes the
 * world. M16: Remove arms a cursor that takes robots out of the world one click at a time. Every row says its state and its key, and every world key works as it always did: the menus are only another
 * way to press them. Play, Step and the speed are in the time panel at the top left (`TimePanel.tsx`).
 */
export function WorldToolbar({ store, actions }: { store: Store<AppState>; actions: WorldActions }) {
  const v = useStore(store, (s) => s.world);
  if (!v) return null;
  const none = v.robots === 0;
  const onOff = (on: boolean): string => (on ? 'on' : 'off');
  return (
    <div class="transport plate" onContextMenu={(e) => e.preventDefault()}>
      <Button kind="go" onClick={actions.toBuilder} title="Back to the builder (Tab)">
        &#9664; Builder <kbd>Tab</kbd>
      </Button>
      <span class="sep" />
      <Button class={`team${v.deployTeam !== 0 ? ' enemy' : ''}`} onClick={actions.toggleDeployTeam} title="Which side the next robot you deploy joins: click to switch. You only control your own; enemies run their scripts.">
        <span class="lb">Team</span> {teamName(v.deployTeam)}
      </Button>
      <Button class="remove" on={v.removing} disabled={none && !v.removing} onClick={actions.toggleRemoving} title="Click robots to take them out of the world, one by one. Esc, a right click or this button again stops.">
        Remove
      </Button>
      <Button class="move" on={v.moving} disabled={none && !v.moving} onClick={actions.toggleMoving} title="Pick a robot up as it is, damage, energy and all, and put it down somewhere else: it comes up upright, Q and E turn it. The world pauses while you hold it. Esc, a right click or this button again stops.">
        Move
      </Button>
      <Button class="strip" on={v.stripping} disabled={none && !v.stripping} onClick={actions.toggleStripping} title="Click a part, or drag across a robot, to take parts off it, never its core: as if shot away, but quietly, and its repair may make them again. Logged in replays. Esc, a right click or this button again stops.">
        Strip
      </Button>
      {v.brush !== undefined && <BrushTools v={v} actions={actions} />}
      <BarMenu label="View" title="Camera, background, grid, debug and sound">
        {() => (
          <>
            <Row
              label={v.follow ? 'Next robot' : 'Follow the robot'}
              state={none ? 'no robots' : v.follow ? 'following' : 'camera is free'}
              cap={worldKeyCap('camera')}
              disabled={none}
              onPick={actions.worldCamera}
              title={v.follow ? 'Moves the camera, and control, to the next robot of yours' : 'The camera goes back to the robot it was on'}
            />
            <Row label="Home" state="the drop point" onPick={actions.worldHome} title="Camera back to where robots drop in" />
            <Row label="Background" state={v.scenery ? 'Industrial' : 'Plain'} onPick={actions.worldToggleBackground}
              title={v.scenery ? 'Switch to a plain background and keep the current grid setting' : 'Show the industrial skyline'} />
            <Row label="Grid" state={onOff(v.grid)} on={v.grid} cap={worldKeyCap('toggleGrid')} onPick={actions.worldToggleGrid} />
            <Row label="Debug overlay" state={onOff(v.debug)} on={v.debug} cap={worldKeyCap('toggleDebug')} onPick={actions.worldToggleDebug} title="Physics outlines, what sensors see, and the tick, hash and timing text at the top left" />
            <div class="mi-sep" />
            <Row
              label="Sound"
              state={v.sound.muted ? 'off' : v.sound.awake ? 'on' : 'on at your next click'}
              on={!v.sound.muted}
              onPick={actions.toggleMute}
              title={v.sound.awake ? 'Sound on or off' : 'A browser lets sound start only after a click or a key press'}
            />
            <div class={`wrow slide${v.sound.muted ? ' off' : ''}`} title="Volume">
              <span class="lb">Volume</span>
              <Slider value={v.sound.volume} min={0} max={1} step={0.05} disabled={v.sound.muted} label="volume" onChange={actions.setVolume} />
              <span class="st">{Math.round(v.sound.volume * 100)}%</span>
            </div>
            <Row label="Far sounds arrive late" state={onOff(v.sound.delay)} on={v.sound.delay} onPick={actions.toggleSoundDelay} title="At the speed of sound: a blast 340 m away is heard a second after its flash" />
          </>
        )}
      </BarMenu>
      <BarMenu label="Sandbox" title="World rules (Limping, Heat, Structure, energy), stress test, clearing up, replays" align="right">
        {(close) => (
          <>
            <div class="mi-head">World rules</div>
            <Row
              label="Limping"
              state={onOff(v.limp)}
              on={v.limp}
              onPick={actions.toggleLimp}
              title="Hurt parts work worse from the first hit: propellers and thrusters push less and sputter below half health, wheels, gyros and rotators lose torque, guns spray, lasers burn weaker, sensors see less far, damaged batteries leak. Hurt parts smoke."
            />
            <div class="mi-note">Hurt parts get weaker, smoke and sputter</div>
            <Row label="Heat" state={onOff(v.heat)} on={v.heat} onPick={actions.toggleHeat} title="Lasers and guns warm as they work and glow red, orange, then white. Past half hot they slow down (a thinner beam, slower fire), down to nothing when full. Radiators anywhere on the robot cool them, turrets too, while their fins face open air. Shoot the enemy's radiators to slow its weapons." />
            <div class="mi-note">Lasers and guns slow when hot, radiators cool them</div>
            <Row label="Structure: seams crack and snap" state={onOff(v.structure)} on={v.structure} onPick={actions.toggleStructure} title="Every seam between two parts carries a load: thrust, weight, hits and rams, worked out across every line through the robot like a beam. A face holds what its weaker part holds (tougher parts hold more, damaged parts less; wide joints hold bending as width squared). Past that it tires and cracks, and it snaps for good when worn out or hit hard: the robot splits there." />
            <div class="mi-note">Seams carry loads, crack and snap</div>
            <Row label="Stress X-ray  [/]" state={onOff(v.xray)} on={v.xray} onPick={actions.toggleXray} title="Dims the robots and colors every seam by its load: blue light, yellow 65%, white-hot at its rating, red past 150%. Cracks in white. Hover a seam for its numbers. Needs Structure on." />
            <Row
              label="Ion test: armor shields"
              state={onOff(v.faraday)}
              on={v.faraday}
              onPick={actions.toggleFaraday}
              title="An experiment for the ion cannon: armor plates shield the parts behind them (seen from where the bolt landed) from losing power, like a Faraday cage. Off: an ion burst reaches every powered part within 6 m, armor or not."
            />
            <Row label="Unlimited energy" state={onOff(v.unlimitedEnergy)} on={v.unlimitedEnergy} onPick={actions.toggleUnlimitedEnergy} title="Every part gets all the energy it asks for, and nothing drains" />
            <Row
              label="Smooth: slow scripts may skip ticks"
              state={onOff(v.smooth)}
              on={v.smooth}
              onPick={actions.toggleSmooth}
              title="For big fights. When scripts would make the game lag, the slowest sit out a tick and keep what they set; each still runs at least every 4th tick. A fresh run may then not repeat exactly, but its saved replay does."
            />
            <Row
              label="Fast scripts: the browser's own engine"
              state={onOff(actions.fastScripts)}
              on={actions.fastScripts}
              onPick={actions.toggleFastScripts}
              title="Robot scripts run on the browser's JavaScript engine instead of QuickJS: several times faster, the same results. Scripts it cannot vouch for (ones that catch errors, use eval or risky regular expressions) still run on QuickJS. Switching reloads the page."
            />
            <Row label="Smoke and jammers do nothing" state={onOff(v.noSmokeOrJam)} on={v.noSmokeOrJam} onPick={actions.toggleNoSmokeOrJam} title="Smoke pods and jammers still go off and show, but blind and hide nothing, and smoke no longer weakens lasers. Flares still fool sensors." />
            <div class="mi-sep" />
            <TerrainBlock save={v.brush !== undefined ? actions.saveTerrain : undefined} />
            <div class="mi-sep" />
            <div class="wblock" title="Drops a crowd of scripted robots around the middle of the screen, to see how the sim copes. Turn on Debug for the numbers, and Unlimited energy so the drones do not run dry and fall.">
              <div class="wb-head">Stress test</div>
              <div class="wb-line">
                <span class="lb">Hovering drones</span>
                {HOVER_COUNTS.map((n) => (
                  <Button
                    small
                    key={n}
                    onClick={() => {
                      close();
                      actions.stress('hover', n);
                    }}
                  >
                    {n}
                  </Button>
                ))}
              </div>
              <div class="wb-line">
                <span class="lb">A battle</span>
                <Button
                  small
                  onClick={() => {
                    close();
                    actions.stress('battle', 6);
                  }}
                >
                  6 against 6
                </Button>
              </div>
            </div>
            <div class="mi-sep" />
            <Row
              label="Clear debris"
              state=""
              disabled={none}
              onPick={() => {
                close();
                actions.clearDebris();
              }}
              title="Removes every robot nobody can control: debris, robots that lost their core, spent pieces"
            />
            <div class="wrow farrow" title="Removes every robot farther than this from the camera (the middle of the screen): a missile that flew off, a robot that left the arena. What you are looking at stays.">
              <button
                type="button"
                class="mi danger far-go"
                disabled={v.far.count === 0}
                onClick={() => {
                  close();
                  actions.removeFar();
                }}
              >
                Remove far from camera
              </button>
              <span class="seg" role="radiogroup" aria-label="how far">
                {FAR_DISTANCES.map((d) => (
                  <button type="button" key={d} class={d === v.far.distance ? 'on' : ''} role="radio" aria-checked={d === v.far.distance} title={`${d} m from the camera`} onClick={() => actions.setFarDistance(d)}>
                    {d === FAR_DISTANCES[FAR_DISTANCES.length - 1] ? `${d / 1000} km` : d / 1000}
                  </button>
                ))}
              </span>
              <span class="st">{v.far.count === 0 ? 'none' : v.far.count}</span>
            </div>
            {v.teams
              .filter((t) => t.team <= 2)
              .map((t) => (
                <Row
                  key={t.team}
                  label={`Remove all ${t.team === 0 ? 'yours' : teamName(t.team)}`}
                  state={robotsText(t.count)}
                  danger
                  onPick={() => {
                    close();
                    actions.removeTeam(t.team);
                  }}
                  title={`Removes every robot of ${t.team === 0 ? 'yours' : `the ${teamName(t.team)} team`}, the pieces that broke off them included`}
                />
              ))}
            <Row
              label="Save replay"
              state=""
              disabled={none}
              onPick={() => {
                close();
                actions.saveReplay();
              }}
              title="Saves this run to replays/ so the headless runner can rerun it exactly"
            />
            <Row
              label="Reset world"
              state={none ? 'empty' : `${v.robots} ${v.robots === 1 ? 'robot' : 'robots'}`}
              danger
              disabled={none}
              onPick={() => {
                close();
                actions.worldReset();
              }}
              title="Removes every robot from the world. It asks first. Your blueprints are not touched."
            />
          </>
        )}
      </BarMenu>
    </div>
  );
}

/** Terrain: the world's ground, plain or diggable dirt (`?terrain=flat`). Picking one reloads the page, robots cleared. */
function TerrainBlock({ save }: { save: (() => void) | undefined }) {
  const t = new URLSearchParams(window.location.search).get('terrain');
  return (
    <div class="wblock" title="The ground: plain, or flat dirt you can dig, blast and tunnel through (2 km wide, 40 m deep, bedrock under it; cells never fall). Picking one reloads the page (robots are cleared).">
      <div class="wb-head">Ground{t ? `: dirt (${t})` : ': plain'}</div>
      <div class="wb-line">
        <span class="seg" role="radiogroup" aria-label="ground">
          <button type="button" class={t ? '' : 'on'} role="radio" aria-checked={!t} title="The plain ground: nothing digs it" onClick={() => goTerrain(undefined)}>
            plain
          </button>
          <button type="button" class={t ? 'on' : ''} role="radio" aria-checked={!!t} title="Flat dirt you can dig" onClick={() => goTerrain('flat')}>
            dirt
          </button>
        </span>
        {save && (
          <Button small onClick={save} title="Saves the ground as it is now (dug, blasted, filled) into worlds/ as a world file: open it again with ?world=name, or fight on it with pnpm sim duel a b --world worlds/name.json">
            Save ground
          </Button>
        )}
      </div>
    </div>
  );
}

/** Terrain: Dig, Fill with dirt, and the brush's size. */
function BrushTools({ v, actions }: { v: { brush?: string | null; brushRadius: number }; actions: WorldActions }) {
  return (
    <>
      <Button class="dig" on={v.brush === ' '} onClick={() => actions.toggleBrush(' ')} title="Click or drag on the ground to dig it out (never bedrock). What is over it stays up. Logged in replays. Esc, a right click or this button again stops.">
        Dig
      </Button>
      <Button class="fill" on={v.brush === '.'} onClick={() => actions.toggleBrush('.')} title="Click or drag to fill air with dirt, never over a robot. It stays where you put it, in the air too. Logged in replays.">
        Fill
      </Button>
      <BarMenu label="Brush" title="How big the brush is">
        {() => (
          <>
            {BRUSH_SIZES.map((b) => (
              <Row key={b.label} label={b.label} state={`${b.r * 2} m across`} on={Math.abs(v.brushRadius - b.r) < 1e-6} onPick={() => actions.setBrushRadius(b.r)} />
            ))}
          </>
        )}
      </BarMenu>
    </>
  );
}

/** A bar button that opens a box of rows over it. Esc, a press anywhere else, or a resize closes it. Rows that only flip something leave it open, so the new state shows. */
function BarMenu({ label, title, align, children }: { label: string; title: string; align?: 'left' | 'right'; children(close: () => void): ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  return (
    <span ref={anchor} style={{ display: 'inline-flex' }}>
      <Button on={open} onClick={() => setOpen(!open)} title={title}>
        {label} <span class="caret">{open ? '▾' : '▴'}</span>
      </Button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} class="wmenu" {...(align ? { align } : {})}>
          <div class="wm-head h">{label}</div>
          {children(() => setOpen(false))}
        </Popover>
      )}
    </span>
  );
}

/** One menu row: what it is, its state now, and its key when it has one. */
function Row({ label, state, on, cap, onPick, disabled, danger, title }: { label: string; state: string; on?: boolean; cap?: string; onPick(): void; disabled?: boolean; danger?: boolean; title?: string }) {
  return (
    <button type="button" class={`mi wrow${danger ? ' danger' : ''}`} disabled={disabled} title={title} onClick={onPick} role={on !== undefined ? 'menuitemcheckbox' : 'menuitem'} aria-checked={on}>
      <span class="lb">{label}</span>
      <span class={`st${on ? ' lit' : ''}`}>{state}</span>
      <span class="kc">{cap !== undefined && <kbd>{cap}</kbd>}</span>
    </button>
  );
}
