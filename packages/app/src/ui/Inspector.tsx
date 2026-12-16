import { massProfile } from '../builder/measure';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { defaultSize, footprintOf, partMass, type Blueprint, type PartDef, type PartRegistry, type PlacedPart } from '@robots/sim-core';
import { autoLabel } from '../builder/bindings';
import type { Store } from './store';
import { useStore } from './store';
import type { AppState, InspectorTab } from './appState';
import type { AppActions } from './App';
import type { PartActions } from './actions';
import { BindingsPanel, type BindingActions } from './BindingsPanel';
import { InputRows } from './InputRows';
import { ScriptsPanel } from './ScriptsPanel';
import { Problems } from './Problems';
import { PartNumbers } from './Drawer';
import { Button, Check, Popover, Select, Sprite, Tabs, type SelectOption, type TabSpec } from './kit';
import { formatDuration, MOD, num } from './format';
import { partInputs } from '../builder/scriptView';

/**
 * The inspector (M16), at the right. Part: what is selected, built from its definition (it took over everything the
 * floating part menu did). Robot: the whole machine's numbers. Keys and Behaviors: its controls and scripts.
 * Problems stays pinned under every tab.
 */
export function Inspector({ store, registry, actions }: { store: Store<AppState>; registry: PartRegistry; actions: AppActions }) {
  const want = useStore(store, (s) => s.panel.tab);
  const selected = useStore(store, (s) => s.builder.selection.length);
  const focus = useStore(store, (s) => s.builder.partFocus);
  // Selecting something, or right-clicking a part, turns to the Part tab. After that the tabs are the player's.
  const some = selected > 0;
  const seen = useRef({ some, focus });
  useEffect(() => {
    const was = seen.current;
    seen.current = { some, focus };
    if ((some && !was.some) || (some && focus !== was.focus)) actions.showTab('part');
  }, [some, focus]);
  const tabs: TabSpec<InspectorTab>[] = [
    ...(some ? [{ id: 'part' as const, label: selected === 1 ? 'Part' : `${selected} parts` }] : []),
    { id: 'robot', label: 'Robot' },
    { id: 'keys', label: 'Keys' },
    { id: 'behaviors', label: 'Behaviors' },
  ];
  const tab = tabs.some((t) => t.id === want) ? want : 'robot';
  return (
    <div class="insp plate" onContextMenu={(e) => e.preventDefault()}>
      <Tabs tabs={tabs} value={tab} onChange={actions.showTab} />
      <div class="scroll">
        {tab === 'part' && <PartTab store={store} registry={registry} actions={actions} />}
        {tab === 'robot' && (
          <RobotTab
            light={actions.lightParts}
            store={store}
            registry={registry}
            select={(ids) => {
              // Selecting from here is asking to see them.
              actions.putDown();
              actions.select(ids);
              actions.showTab('part');
            }}
          />
        )}
        {tab === 'keys' && <BindingsPanel store={store} registry={registry} actions={actions} />}
        {tab === 'behaviors' && <ScriptsPanel store={store} registry={registry} actions={actions} />}
      </div>
      <Problems store={store} registry={registry} actions={actions} />
    </div>
  );
}

/** Every group (explicit tag) on the robot with how many parts carry it, by name. A part's own id is not a group. */
function groupsOf(bp: Blueprint): Array<{ tag: string; ids: string[] }> {
  const groups = new Map<string, string[]>();
  for (const p of bp.parts) for (const t of p.tags) if (t !== p.id) groups.set(t, [...(groups.get(t) ?? []), p.id]);
  return [...groups].map(([tag, ids]) => ({ tag, ids })).sort((a, b) => a.tag.localeCompare(b.tag));
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

function PartTab({ store, registry, actions }: { store: Store<AppState>; registry: PartRegistry; actions: PartActions & BindingActions & Pick<AppActions, 'revealScript' | 'duplicate' | 'showTab'> }) {
  const draft = useStore(store, (s) => s.builder.draft);
  const controls = useStore(store, (s) => s.builder.controls);
  const cores = useStore(store, (s) => s.builder.cores.length);
  const selection = useStore(store, (s) => s.builder.selection);
  const icons = useStore(store, (s) => s.icons);
  const files = useStore(store, (s) => s.doc.files);
  const docFile = useStore(store, (s) => s.doc.file);
  const parts = draft.parts.filter((p) => selection.includes(p.id));
  if (parts.length === 0) return null;
  const ids = parts.map((p) => p.id);
  const defOf = (p: PlacedPart): PartDef | undefined => (registry.has(p.part) ? registry.get(p.part) : undefined);
  const massOf = (p: PlacedPart): number => {
    const d = defOf(p);
    return d ? partMass(d, footprintOf(d, p.size)) : 0;
  };
  const one = parts.length === 1 ? parts[0] : undefined;
  const def = one ? defOf(one) : undefined;
  // What drives each of its inputs today: keys and scripts, by the name they use for it.
  const driven = useMemo(() => (one ? partInputs(draft, registry, one.id) : undefined), [draft, one?.id]);
  // Swap to works on parts of one kind.
  const sameType = parts.every((p) => p.part === parts[0]?.part) ? parts[0]?.part : undefined;

  // The options a definition has: each shows only when a selected part has it, and edits every part that does.
  const autoParts = parts.filter((p) => autoLabel(registry, p) !== undefined);
  const autoOn = autoParts.filter((p) => p.auto !== false).length;
  const armParts = parts.filter((p) => defOf(p)?.arming === true);
  const armedOn = armParts.filter((p) => p.armed === true).length;
  const makers = parts.filter((p) => defOf(p)?.fabricate !== undefined);
  const makes = new Set(makers.map((p) => p.makes ?? ''));
  const making = makes.size === 1 ? [...makes][0] : undefined;
  const stretchy = parts.filter((p) => defOf(p)?.stretch !== undefined);
  const first = stretchy[0];
  const firstDef = first ? defOf(first) : undefined;
  const size: [number, number] = first && firstDef ? (first.size ?? defaultSize(firstDef) ?? [1, 1]) : [1, 1];
  const mixedSize = stretchy.some((p) => JSON.stringify(p.size) !== JSON.stringify(first?.size));
  const resize = (dw: number, dh: number): void => actions.resize(stretchy.map((p) => p.id), dw, dh);
  const anyOption = autoParts.length > 0 || armParts.length > 0 || stretchy.length > 0 || makers.length > 0;
  const makeOptions: SelectOption[] = [
    { value: '', label: 'nothing' },
    ...(draft.recipes ?? []).map((r) => ({ value: `recipe:${r.name}`, label: r.name, group: 'In this robot' })),
    ...files.filter((f) => f.file !== docFile).map((f) => ({ value: `file:${f.file}`, label: f.name, group: 'A copy of a saved robot' })),
  ];

  // Several parts: what they are, by kind.
  const byKind = new Map<string, { name: string; count: number }>();
  for (const p of parts) {
    const e = byKind.get(p.part) ?? { name: defOf(p)?.name ?? p.part, count: 0 };
    e.count++;
    byKind.set(p.part, e);
  }

  return (
    <>
      <div class="sec">
        {one ? (
          <>
            <div class="phead">
              <Sprite src={icons[one.part]} size={52} rot={one.rot} />
              <div>
                <div class="t h">{def?.name ?? one.part}</div>
                {def?.about !== undefined && <div class="about">{def.about}</div>}
                {!def && <div class="about bad-text">No part is called "{one.part}".</div>}
              </div>
            </div>
            <div style={{ marginTop: '8px' }}>
              {def && <PartNumbers def={def} mass={massOf(one)} />}
              <div class="kv" title="its cell on the board, and how far it is turned (counterclockwise)">
                <span>Cell, turn</span>
                <b>
                  {one.x}, {one.y}, {one.rot}&deg;
                </b>
              </div>
              <div class="kv" title="what a key or a script calls this one part">
                <span>Its own name</span>
                <b>{one.id}</b>
              </div>
            </div>
          </>
        ) : (
          <>
            <div class="phead">
              <div class="t h">{parts.length} parts</div>
            </div>
            <div style={{ marginTop: '8px' }}>
              {[...byKind].map(([type, k]) => (
                <div class="kv" key={type}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Sprite src={icons[type]} size={18} />
                    {k.name}
                  </span>
                  <b>{k.count}</b>
                </div>
              ))}
              <div class="kv">
                <span>Mass together</span>
                <b>{num(parts.reduce((m, p) => m + massOf(p), 0))} kg</b>
              </div>
            </div>
          </>
        )}
      </div>

      {one && def && <InputRows draft={draft} registry={registry} part={one} def={def} controls={controls} cores={cores} driven={driven} actions={actions} />}
      {one && def && driven && driven.mayDrive.length > 0 && def.inputs.length > 0 && (
        <div class="sec">
          <p class="honest">
            {driven.mayDrive.map((m, i) => (
              <>
                {i > 0 ? ', ' : ''}
                <button type="button" class="linkish" key={`${m.core ?? ''}${m.id}`} onClick={() => actions.revealScript(m.core, m.id)}>
                  {m.id}.js
                </button>
              </>
            ))}{' '}
            {driven.mayDrive.length === 1 ? 'picks' : 'pick'} parts in {driven.mayDrive.length === 1 ? 'its' : 'their'} own code, so {driven.mayDrive.length === 1 ? 'it' : 'they'} may drive this part too.
          </p>
        </div>
      )}

      {one && def && def.outputs.length > 0 && (
        <div class="sec">
          <div class="h">
            Reports <span>what a script can read</span>
          </div>
          {def.outputs.map((c) => (
            <div class="kv" key={c.name}>
              <span class="mono">{c.name}</span>
              <b class="dim">
                {num(c.min)} to {num(c.max)}
              </b>
            </div>
          ))}
        </div>
      )}

      <Groups draft={draft} ids={ids} actions={actions} />

      <div class="sec">
        <div class="h">{anyOption ? 'Settings' : 'Do'}</div>
        {autoParts.length > 0 && (
          <Check checked={autoOn === autoParts.length ? true : autoOn === 0 ? false : 'mixed'} onChange={(on) => actions.setAuto(autoParts.map((p) => p.id), on)}>
            Auto keys <span class="dim">{autoParts.length === 1 && autoParts[0] ? autoLabel(registry, autoParts[0]) : `on for ${autoOn} of ${autoParts.length}`}</span>
          </Check>
        )}
        {autoParts.length > 0 && draft.autoControls === false && <p class="dim small">Auto keys are off for this whole robot (Keys tab).</p>}
        {armParts.length > 0 && (
          <Check
            checked={armedOn === armParts.length ? true : armedOn === 0 ? false : 'mixed'}
            onChange={(on) => actions.setArmed(armParts.map((p) => p.id), on)}
            title="Until it is armed it is a plain part: it breaks without a blast and ignores its trigger. A key or a script arms it (its arm input), for good."
          >
            Armed at start <span class="dim">{armParts.length === 1 ? (armedOn === 1 ? 'live from the start' : 'safe until armed') : `${armedOn} of ${armParts.length}`}</span>
          </Check>
        )}
        {stretchy.length > 0 && (
          <div title="The size of its hollow: what it builds must fit inside. Parts in the way show up in Problems.">
            <div class="stepper">
              <span>Hollow</span>
              <Button small icon onClick={() => resize(-1, 0)} label="narrower">
                -
              </Button>
              <span class="v">{mixedSize ? 'mixed' : `${size[0]} wide`}</span>
              <Button small icon onClick={() => resize(1, 0)} label="wider">
                +
              </Button>
            </div>
            <div class="stepper">
              <span />
              <Button small icon onClick={() => resize(0, -1)} label="shorter">
                -
              </Button>
              <span class="v">{mixedSize ? 'mixed' : `${size[1]} tall`}</span>
              <Button small icon onClick={() => resize(0, 1)} label="taller">
                +
              </Button>
            </div>
          </div>
        )}
        {makers.length > 0 && (
          <div class="opt" title="What it builds: a copy of a robot, out of this robot's energy, held until its release input lets it go. It must fit the hollow (Problems says if not).">
            <span>Makes</span>
            <Select
              value={making === undefined ? undefined : making === '' ? '' : `recipe:${making}`}
              options={makeOptions}
              placeholder="(several)"
              label="what it makes"
              onChange={(v) => {
                const to = makers.map((p) => p.id);
                if (v === '') actions.setMakes(to, undefined);
                else if (v.startsWith('recipe:')) actions.setMakes(to, { recipe: v.slice(7) });
                else if (v.startsWith('file:')) actions.setMakes(to, { file: v.slice(5) });
              }}
            />
          </div>
        )}
        <div class="acts">
          <Button onClick={() => actions.rotate(1)} title="Turn a quarter counterclockwise (R)">
            Turn &#8634;
          </Button>
          <Button onClick={() => actions.rotate(-1)} title="Turn a quarter clockwise (Shift+R)">
            Turn &#8635;
          </Button>
          {sameType !== undefined && registry.has(sameType) && <SwapTo type={sameType} count={parts.length} registry={registry} icons={icons} onPick={(t) => actions.swapTo(ids, t)} />}
          <Button onClick={actions.duplicate} title={`A copy in your hand, with its groups and settings (${MOD}+D). Click the board to place it.`}>
            Duplicate
          </Button>
          <Button kind="danger" onClick={actions.deleteSelection} title="Remove (Delete)">
            Remove
          </Button>
        </div>
      </div>
    </>
  );
}

/**
 * Swap to (M16): pick another part and the selected ones become it where they stand, keeping their place, turn, groups
 * and the settings that still apply. What happened is said after it, with Undo; nothing is asked first.
 */
function SwapTo({ type, count, registry, icons, onPick }: { type: string; count: number; registry: PartRegistry; icons: Record<string, string>; onPick(type: string): void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const anchor = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) {
      setQ('');
      return;
    }
    // The box is placed, then shown: it can take the keys a frame later.
    const f = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(f);
  }, [open]);
  const words = q.trim().toLowerCase().split(/\s+/).filter((w) => w !== '');
  const found = registry.list().filter((d) => d.id !== type && words.every((w) => `${d.name} ${d.id} ${d.category ?? ''}`.toLowerCase().includes(w)));
  const pick = (id: string): void => {
    setOpen(false);
    onPick(id);
  };
  return (
    <span ref={anchor}>
      <Button on={open} onClick={() => setOpen((v) => !v)} title={`Turn ${count === 1 ? 'it' : `these ${count}`} into another part, here. It keeps its place, turn, groups and the settings that still apply.`}>
        Swap to
      </Button>
      {open && (
        <Popover anchor={anchor} onClose={() => setOpen(false)} align="right" class="swap-pop">
          <input
            ref={input}
            class="field"
            placeholder="Swap to which part?"
            aria-label="search parts to swap to"
            spellcheck={false}
            value={q}
            onInput={(e) => setQ((e.target as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && found[0]) pick(found[0].id);
            }}
          />
          <div class="tiles">
            {found.map((d) => (
              <button type="button" class="tile" key={d.id} title={d.about ?? d.name} onClick={() => pick(d.id)}>
                <Sprite src={icons[d.id]} size={34} />
                <span>{d.name}</span>
              </button>
            ))}
          </div>
          {found.length === 0 && <p class="empty">No part is called that.</p>}
        </Popover>
      )}
    </span>
  );
}

/** Groups as chips: lit when every selected part is in it, dashed when some are. A click puts them all in, or takes them all out. */
function Groups({ draft, ids, actions }: { draft: Blueprint; ids: string[]; actions: Pick<PartActions, 'addTag' | 'removeTag'> }) {
  const [adding, setAdding] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Before paint, so the first keys typed land in the field and not on the board.
  useLayoutEffect(() => {
    if (adding) input.current?.focus();
  }, [adding]);
  const groups = groupsOf(draft);
  return (
    <div class="sec">
      <div class="h">
        Groups <span>name parts to drive them together</span>
      </div>
      {groups.map((g) => {
        const mine = g.ids.filter((id) => ids.includes(id)).length;
        const all = mine === ids.length;
        return (
          <button
            type="button"
            key={g.tag}
            class={`chip${all ? ' on' : mine > 0 ? ' part' : ''}`}
            aria-pressed={all}
            title={all ? `In "${g.tag}". Click to take ${ids.length === 1 ? 'it' : 'them'} out.` : `Click to add ${ids.length === 1 ? 'it' : 'them'} to "${g.tag}".`}
            onClick={() => (all ? actions.removeTag(ids, g.tag) : actions.addTag(ids, g.tag))}
          >
            {g.tag}
            <span class="n">{mine > 0 && !all ? `${mine}/${ids.length}` : g.ids.length}</span>
          </button>
        );
      })}
      {adding ? (
        <input
          ref={input}
          class="field chip-input"
          placeholder="group name, then Enter"
          aria-label="new group name"
          spellcheck={false}
          onBlur={() => setAdding(false)}
          onKeyDown={(e) => {
            const el = e.target as HTMLInputElement;
            if (e.key === 'Enter') {
              const t = el.value.trim();
              if (t !== '') actions.addTag(ids, t);
              setAdding(false);
            } else if (e.key === 'Escape') setAdding(false);
          }}
        />
      ) : (
        <button type="button" class="chip add" onClick={() => setAdding(true)}>
          + new group
        </button>
      )}
    </div>
  );
}

function RobotTab({ store, registry, select, light }: {
  store: Store<AppState>;
  registry: PartRegistry;
  select(ids: string[]): void;
  light(ids: readonly string[] | undefined): void;
}) {
  useEffect(() => () => light(undefined), [light]);
  const stats = useStore(store, (s) => s.builder.stats);
  const draft = useStore(store, (s) => s.builder.draft);
  const icons = useStore(store, (s) => s.icons);
  // Reactors pay for part of the draw; what they cover does not run down.
  const net = stats.fullDraw - stats.power;
  const lasts = net > 0 ? stats.energy / net : undefined;
  const profile = useMemo(() => massProfile(draft.parts, registry), [draft, registry]);
  const off = profile ? stats.comX - (profile.bounds.left + profile.bounds.right) / 2 : 0;
  const at = profile ? .5 + off / profile.bounds.width : .5;
  const [column, setColumn] = useState<string>();
  const [order, setOrder] = useState<'count' | 'kg' | 'draw'>('count');
  const kinds = useMemo(() => {
    const byType = new Map<string, { type: string; ids: string[]; kg: number; draw: number; count: number }>();
    for (const p of draft.parts) {
      const row = byType.get(p.part) ?? { type: p.part, ids: [], kg: 0, draw: 0, count: 0 };
      row.ids.push(p.id);
      row.count++;
      if (registry.has(p.part)) {
        const def = registry.get(p.part);
        row.kg += partMass(def, footprintOf(def, p.size));
        row.draw += def.powerDraw;
      }
      byType.set(p.part, row);
    }
    return [...byType.values()].sort((a, b) => b[order] - a[order]);
  }, [draft, registry, order]);
  const groups = groupsOf(draft);
  return (
    <>
      <div class="sec stats">
        <div class="h">Mass distribution <span>{plural(stats.parts, 'part')}</span></div>
        <div class="instrument">
          <div class="mass-readout">
            <strong>{num(stats.massKg, 1)} <small>kg</small></strong>
            <span>{profile ? `${profile.bounds.width} × ${profile.bounds.height} m` : '—'}</span>
          </div>
          <div class="profile">
            {profile?.columns.map((c) => {
              const range = c.left === c.right ? String(c.left) : `${c.left} to ${c.right}`;
              const description = `x = ${range} · ${num(c.mass)} kg · ${plural(c.ids.length, 'part')}`;
              const preview = () => { setColumn(description); light(c.ids); };
              const clear = () => { setColumn(undefined); light(undefined); };
              return (
                <button type="button" key={c.left} title={description} aria-label={description} disabled={!c.ids.length}
                  onPointerEnter={preview} onPointerLeave={clear}
                  onFocus={preview} onBlur={clear}
                  onClick={() => { light(undefined); select(c.ids); }}>
                  <i style={{ height: `${profile.peak ? 100 * c.mass / profile.peak : 0}%` }} />
                </button>
              );
            })}
            {stats.massKg > 0 && <span class="fulcrum" style={{ left: `${at * 100}%` }} />}
          </div>
          <div class="kv" title={`Center of mass at (${num(stats.comX)}, ${num(stats.comY)})`}>
            <span>Balance</span>
            <b>{!stats.massKg ? '—' : Math.abs(off) < .05 ? 'Centered' : `${num(Math.abs(off), 1)} m ${off > 0 ? 'right' : 'left'}`}</b>
          </div>
        </div>
        <p class="dim small">{column ?? (profile ? 'Click a column to select its parts.' : 'Place a core or open a saved robot.')}</p>
      </div>
      <div class="sec budget">
        <div class="h">Energy <span>Full power</span></div>
        <div class="kv"><span>Stored capacity</span><b>{num(stats.energy)}</b></div>
        <div class="kv"><span>Generation</span><b>{stats.power > 0 && '+'}{num(stats.power)}/s</b></div>
        <div class="kv"><span>Consumption</span><b>{stats.fullDraw > 0 && '−'}{num(stats.fullDraw)}/s</b></div>
        <div class="kv"><span>Net change</span><b>{net < 0 ? '+' : ''}{num(-net)}/s</b></div>
        <div class="kv duration"><span>Estimated run time</span><b>{!stats.parts ? '—' : lasts === undefined ? 'Continuous' : formatDuration(lasts)}</b></div>
      </div>
      <div class="sec">
        <div class="h">Components <span>{plural(kinds.length, 'type')}</span></div>
        {kinds.length === 0 ? <p class="dim">Placed parts will appear here.</p> : (
          <div class="parts-head">
            <span>Sort by</span>
            {(['count', 'kg', 'draw'] as const).map((key) => (
              <button type="button" key={key} aria-pressed={order === key} onClick={() => setOrder(key)}
                title={key === 'draw' ? 'Highest energy use per second first' : key === 'kg' ? 'Heaviest types first' : 'Most common first'}>
                {key === 'count' ? 'Qty' : key === 'draw' ? 'Use/s' : key}{order === key && ' ↓'}
              </button>
            ))}
          </div>
        )}
        {kinds.map(({ type, ids, kg, draw }) => (
          <button type="button" class="kind-row" key={type} onPointerEnter={() => light(ids)} onPointerLeave={() => light(undefined)}
            onClick={() => select(ids)} title={`Select ${ids.length === 1 ? 'it' : 'all ' + ids.length} · ${num(kg)} kg · ${num(draw)} energy/s`}>
            <span><Sprite src={icons[type]} size={19} />{registry.has(type) ? registry.get(type).name : type}</span>
            <b>{ids.length}</b><b>{num(kg)}</b><b>{draw ? num(draw) : '—'}</b>
          </button>
        ))}
      </div>
      <div class="sec">
        <div class="h">
          Groups <span>{groups.length}</span>
        </div>
        {groups.length === 0 && <p class="dim">Select parts and give them a group name to control them together.</p>}
        {groups.map((g) => (
          <button type="button" class="chip" key={g.tag} onClick={() => select(g.ids)}>
            {g.tag}
            <span class="n">{g.ids.length}</span>
          </button>
        ))}
      </div>
    </>
  );
}
