// A state machine's generated circuit on a board: column layout, the new board Generate opens,
// a group added to the open board, and Update from diagram's rebuild of a linked group. Pure over
// a theme, so tests drive it.

import { encodeStates } from '../../core/fsm/encode';
import { machineHash } from '../../core/fsm/hash';
import {
  isTerminalRole,
  synthesizeMachine,
  type FsmColumn,
  type FsmNetlist,
} from '../../core/fsm/synth';
import type { Machine } from '../../core/fsm/types';
import { componentPaths } from '../../core/model/compile';
import { nextGroupColor } from '../../core/model/palette';
import { MAX_STATE_BITS } from '../../core/model/stateMachine';
import type {
  Board,
  ChipLibrary,
  Circuit,
  Component,
  FsmGenOptions,
  Group,
  Junction,
  Point,
  StateMachine,
  Wire,
  WireEnd,
} from '../../core/model/types';
import { resolveComponentPins, symbolBounds } from '../../render/glyphs/symbol';
import type { Theme } from '../../render/theme';
import { autoRoute, type RoutableComponent, type RoutablePin } from './autoRoute';
import { circuitDrawnBounds } from './fitView';
import { swapSetOf, untangledInputs, type PinLink } from './fsmInputOrder';

const COLUMNS: readonly FsmColumn[] = ['inputs', 'next', 'flops', 'out', 'leds'];
/** Grid steps between two bodies stacked in one column. */
const ROW_GAP = 3;
/** Grid steps between two layers, plus one per net that needs a vertical lane there. */
const LAYER_GAP = 6;
/** Group id of the circuit on a freshly generated board. */
export const GENERATED_GROUP_ID = 'fsm1';

const GENERATED_ORIGIN: Point = { x: 64, y: 96 };

export const DEFAULT_GEN_OPTIONS: FsmGenOptions = { build: 'gates', logic: 'sop', clock: 'source' };

/** Component, wire and junction ids of a generated group all start with this. */
export const generatedPrefix = (groupId: string): string => `${groupId}_`;

const splitRef = (ref: string): [string, string] => {
  const cut = ref.lastIndexOf('.');
  return [ref.slice(0, cut), ref.slice(cut + 1)];
};

function routableOf(c: Component, theme: Theme, lib: ChipLibrary): RoutableComponent {
  const def = c.defId ? lib.get(c.defId) : undefined;
  const { bounds, pins } = symbolBounds(c, theme, def);
  const dirs = new Map(resolveComponentPins(c, def).map((p) => [p.name, p.dir]));
  const routable = new Map<string, RoutablePin>();
  for (const [name, pos] of pins) {
    const dir = dirs.get(name);
    if (dir) routable.set(name, { pos, dir });
  }
  return { id: c.id, bounds, pins: routable };
}

/** Longest run of same-column drivers in front of each part, so a column's gates read left to
 *  right (inverters, then ANDs, then ORs). Feedback across columns does not count. */
function layersOf(net: FsmNetlist): Map<string, number> {
  const column = new Map(net.parts.map((p) => [p.id, p.column]));
  const drivers = new Map<string, string[]>();
  for (const [from, to] of net.links) {
    const [src] = splitRef(from);
    const [dst] = splitRef(to);
    if (src === dst || column.get(src) !== column.get(dst)) continue;
    drivers.set(dst, [...(drivers.get(dst) ?? []), src]);
  }
  const depth = new Map<string, number>();
  const walking = new Set<string>();
  const walk = (id: string): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (walking.has(id)) return 0;
    walking.add(id);
    const ups = drivers.get(id) ?? [];
    const d = ups.length ? Math.max(...ups.map(walk)) + 1 : 0;
    walking.delete(id);
    depth.set(id, d);
    return d;
  };
  for (const p of net.parts) walk(p.id);
  return depth;
}

/**
 * The netlist as a laid-out circuit in `groupId`, its top-left body at `origin`: columns inputs |
 * next-state logic | flip-flops | output logic | LEDs, each split into layers by depth, wires
 * auto-routed (the Q feedback runs back left). Ids are the group's prefix plus the part's role.
 */
export function layoutMachineNet(
  net: FsmNetlist,
  groupId: string,
  origin: Point,
  theme: Theme,
  lib: ChipLibrary,
): Circuit {
  const grid = theme.gridSchematic;
  const prefix = generatedPrefix(groupId);
  const idOf = (role: string) => prefix + role;
  const comps: Component[] = net.parts.map((p) => ({
    id: idOf(p.id),
    kind: p.kind as Component['kind'],
    group: groupId,
    pos: { x: 0, y: 0 },
    ...(p.defId ? { defId: p.defId } : {}),
    ...(p.label ? { label: p.label } : {}),
    ...(p.params ? { params: { ...p.params } } : {}),
  }));
  const byRole = new Map(net.parts.map((p, i) => [p.id, comps[i]!]));
  const layers = layersOf(net);

  const slots = new Map<string, Component[]>();
  const slotKey = (col: number, layer: number) => `${col}:${layer}`;
  net.parts.forEach((p) => {
    const key = slotKey(COLUMNS.indexOf(p.column), layers.get(p.id) ?? 0);
    slots.set(key, [...(slots.get(key) ?? []), byRole.get(p.id)!]);
  });
  const ordered = [...slots.keys()].sort((a, b) => {
    const [ca, la] = a.split(':').map(Number) as [number, number];
    const [cb, lb] = b.split(':').map(Number) as [number, number];
    return ca - cb || la - lb;
  });

  const lanesInto = (members: readonly Component[]): number => {
    const ids = new Set(members.map((c) => c.id));
    const sources = new Set<string>();
    for (const [from, to] of net.links) if (ids.has(idOf(splitRef(to)[0]))) sources.add(from);
    return sources.size;
  };
  const snap = (v: number) => Math.round(v / grid) * grid;
  const boundsOf = (c: Component) =>
    symbolBounds(c, theme, c.defId ? lib.get(c.defId) : undefined).bounds;
  const driversOf = new Map<string, string[]>();
  for (const [from, to] of net.links) {
    const dst = idOf(splitRef(to)[0]);
    driversOf.set(dst, [...(driversOf.get(dst) ?? []), idOf(splitRef(from)[0])]);
  }
  /** Body centre y of each part already placed: only earlier layers, so feedback never pulls. */
  const centreY = new Map<string, number>();
  let x = 0;
  for (const key of ordered) {
    const members = slots.get(key)!;
    x += snap((LAYER_GAP + lanesInto(members)) * grid);
    // Barycentre order: each part beside the parts that drive it, so its wires run level instead
    // of crossing the layer. A part with no placed driver keeps its netlist place at the top.
    const target = (c: Component): number | undefined => {
      const ys = (driversOf.get(c.id) ?? []).flatMap((d) => {
        const y = centreY.get(d);
        return y === undefined ? [] : [y];
      });
      return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : undefined;
    };
    const placed = members
      .map((c, i) => ({ c, i, t: target(c) }))
      .sort((a, b) => (a.t ?? -Infinity) - (b.t ?? -Infinity) || a.i - b.i);
    let y = 0;
    let width = 0;
    for (const { c, t } of placed) {
      const bounds = boundsOf(c);
      const top = t === undefined ? y : Math.max(y, snap(t - bounds.h / 2));
      // Bounds are measured at the origin, so their offset is the body's overhang.
      c.pos = { x: snap(x - bounds.x), y: snap(top - bounds.y) };
      centreY.set(c.id, top + bounds.h / 2);
      y = top + bounds.h + ROW_GAP * grid;
      width = Math.max(width, bounds.w);
    }
    x += width;
  }

  const byId = new Map(comps.map((c) => [c.id, c]));
  const pinsOf = new Map<string, Map<string, Point>>();
  const pinAt = (ref: string): Point => {
    const [id, pin] = splitRef(ref);
    let pins = pinsOf.get(id);
    if (!pins) {
      const c = byId.get(id)!;
      pins = symbolBounds(c, theme, c.defId ? lib.get(c.defId) : undefined).pins;
      pinsOf.set(id, pins);
    }
    return pins.get(pin)!;
  };
  const routables = comps.map((c) => routableOf(c, theme, lib));
  const route = (links: readonly PinLink[]) =>
    autoRoute({
      components: routables,
      wires: links.map(([from, to], i): Wire => {
        const [a, ap] = splitRef(from);
        const [b, bp] = splitRef(to);
        return {
          id: `${prefix}w${i + 1}`,
          a: { kind: 'pin', component: a, pin: ap },
          b: { kind: 'pin', component: b, pin: bp },
          points: [],
        };
      }),
      junctions: [],
      grid,
    });
  const links = net.links.map(([from, to]): PinLink => [prefix + from, prefix + to]);
  // A package board routes several times slower, and re-routing it per try cost seconds.
  const packaged = comps.some((c) => c.kind === 'chip');
  const routed = packaged
    ? route(links)
    : untangledInputs(
        links,
        (ref) => {
          const [id, pin] = splitRef(ref);
          return swapSetOf(byId.get(id)!, pin);
        },
        pinAt,
        route,
        grid,
      ).routed;

  // The router names its own junctions and wires; renamed into the group's prefix so an update
  // can tell generated wiring from wiring someone drew.
  const jIds = new Map(routed.junctions.map((j, i) => [j.id, `${prefix}j${i + 1}`]));
  const renameEnd = (e: WireEnd): WireEnd =>
    e.kind === 'junction' ? { kind: 'junction', junction: jIds.get(e.junction)! } : e;

  const minX = Math.min(...comps.map((c) => c.pos.x));
  const minY = Math.min(...comps.map((c) => c.pos.y));
  const dx = origin.x - minX;
  const dy = origin.y - minY;
  const shift = (p: Point): Point => ({ x: p.x + dx, y: p.y + dy });
  return {
    components: comps.map((c) => ({ ...c, pos: shift(c.pos) })),
    wires: routed.wires.map((w, i) => ({
      ...w,
      id: `${prefix}w${i + 1}`,
      a: renameEnd(w.a),
      b: renameEnd(w.b),
      points: w.points.map(shift),
    })),
    junctions: routed.junctions.map((j): Junction => ({ id: jIds.get(j.id)!, pos: shift(j.pos) })),
  };
}

export type Generated<T> = ({ ok: true } & T) | { ok: false; reason: string };

/**
 * Names the generated group's flip-flop codes, so the state track and Analyze read state names.
 * Keyed by the group id; undefined when the register is too wide for a record.
 */
export function generatedStateRecord(
  circuit: Circuit,
  groupId: string,
  m: Machine,
  net: FsmNetlist,
): StateMachine | undefined {
  const enc = encodeStates(m);
  if (!enc.ok || net.stateBits.length > MAX_STATE_BITS) return undefined;
  const paths = componentPaths(circuit, 'main/');
  const prefix = generatedPrefix(groupId);
  const kindOf = new Map(circuit.components.map((c) => [c.id, c.kind]));
  const bits = net.stateBits.map((ref) => {
    const dot = ref.indexOf('.');
    const id = prefix + ref.slice(0, dot);
    // A flip-flop primitive's own path reads its Q; a package names the pin.
    return kindOf.get(id) === 'chip' ? `${paths.get(id)!}${ref.slice(dot)}` : paths.get(id)!;
  });
  const states = m.states.map((s) => ({ name: s.name, code: parseInt(enc.codes.get(s.id)!, 2) }));
  const reset = m.states.find((s) => s.id === m.reset)?.name;
  const group = circuit.groups?.find((g) => g.id === groupId);
  return { id: groupId, name: group?.name ?? m.name, bits, states, ...(reset ? { reset } : {}) };
}

/** `records` with the one keyed `id` replaced by `record`, or dropped when there is none. */
export function withStateRecord(
  records: readonly StateMachine[] | undefined,
  id: string,
  record: StateMachine | undefined,
): StateMachine[] | undefined {
  const rest = (records ?? []).filter((r) => r.id !== id);
  const next = record ? [...rest, record] : rest;
  return next.length ? next : undefined;
}

/** The board Generate opens: one top-level group named after the machine, linked to it. */
export function generatedBoard(
  m: Machine,
  options: FsmGenOptions,
  base: Board,
  theme: Theme,
  lib: ChipLibrary,
): Generated<{ board: Board }> {
  const synth = synthesizeMachine(m, options);
  if (!synth.ok) return synth;
  const body = layoutMachineNet(synth.net, GENERATED_GROUP_ID, GENERATED_ORIGIN, theme, lib);
  const group: Group = {
    id: GENERATED_GROUP_ID,
    name: m.name,
    color: nextGroupColor([]),
    tab: true,
    fsm: { machineId: m.id, machineName: m.name, hash: machineHash(m), options: { ...options } },
  };
  const circuit: Circuit = { ...body, groups: [group] };
  const record = generatedStateRecord(circuit, GENERATED_GROUP_ID, m, synth.net);
  const board: Board = {
    ...base,
    id: m.id,
    name: m.name,
    ...circuit,
    probes: [],
    view: { x: 0, y: 0, zoom: 1 },
  };
  if (record) board.stateMachines = [record];
  else delete board.stateMachines;
  return { ok: true, board };
}

/** Grid units between the board's content and a group added beside it. */
const ADD_GAP = 8;

/** The first `fsm<n>` that no group, and no part, wire or junction id prefix, already uses. */
export function freeGroupId(circuit: Circuit): string {
  const groupIds = new Set((circuit.groups ?? []).map((g) => g.id));
  const ids = [...circuit.components, ...circuit.wires, ...circuit.junctions].map((x) => x.id);
  for (let n = 1; ; n++) {
    const id = `fsm${n}`;
    const prefix = generatedPrefix(id);
    if (!groupIds.has(id) && !ids.some((x) => x.startsWith(prefix))) return id;
  }
}

// Net paths are scoped by group name, so a second copy of a machine needs its own.
function freeGroupName(groups: readonly Group[], name: string): string {
  const taken = new Set(groups.map((g) => g.name));
  if (!taken.has(name)) return name;
  let n = 2;
  while (taken.has(`${name} ${n}`)) n++;
  return `${name} ${n}`;
}

/** The machine as a new linked group right of what the circuit already draws, tops aligned. */
export function addedGroup(
  circuit: Circuit,
  m: Machine,
  options: FsmGenOptions,
  theme: Theme,
  lib: ChipLibrary,
): Generated<{ circuit: Circuit; groupId: string; stateRecord: StateMachine | undefined }> {
  const synth = synthesizeMachine(m, options);
  if (!synth.ok) return synth;
  const groups = circuit.groups ?? [];
  const id = freeGroupId(circuit);
  const group: Group = {
    id,
    name: freeGroupName(groups, m.name),
    color: nextGroupColor(groups),
    tab: true,
    fsm: { machineId: m.id, machineName: m.name, hash: machineHash(m), options: { ...options } },
  };
  const grid = theme.gridSchematic;
  const snap = (v: number) => Math.round(v / grid) * grid;
  const existing = circuitDrawnBounds(circuit, lib, theme);
  let body: Circuit;
  if (existing) {
    // Measured once at the origin: the group frame and captions overhang the parts' own corner.
    // Moved rather than laid out again, since each layout routes the board several times.
    const trial = layoutMachineNet(synth.net, id, { x: 0, y: 0 }, theme, lib);
    const own = circuitDrawnBounds({ ...trial, groups: [group] }, lib, theme)!;
    const dx = snap(existing.x + existing.w + ADD_GAP * grid - own.x);
    const dy = snap(existing.y - own.y);
    const move = (p: Point): Point => ({ x: p.x + dx, y: p.y + dy });
    body = {
      components: trial.components.map((c) => ({ ...c, pos: move(c.pos) })),
      wires: trial.wires.map((w) => ({ ...w, points: w.points.map(move) })),
      junctions: trial.junctions.map((j) => ({ ...j, pos: move(j.pos) })),
    };
  } else body = layoutMachineNet(synth.net, id, GENERATED_ORIGIN, theme, lib);
  const grown: Circuit = {
    components: [...circuit.components, ...body.components],
    wires: [...circuit.wires, ...body.wires],
    junctions: [...circuit.junctions, ...body.junctions],
    groups: [...groups, group],
  };
  return {
    ok: true,
    groupId: id,
    circuit: grown,
    stateRecord: generatedStateRecord(grown, id, m, synth.net),
  };
}

export interface UpdateReport {
  machineName: string;
  added: number;
  kept: number;
  /** Generated parts the new machine no longer needs. */
  dropped: number;
  /** Outside wires that follow a switch, LED, clock or reset to its new place. */
  reattached: string[];
  removedWires: string[];
  /** Parts someone placed inside the generated group. */
  removedParts: string[];
}

/**
 * Switches and LEDs are roled by position, so deleting an input would shift every later one onto
 * its neighbour's id. Matched by label first (the same signal keeps its part and its wires), then
 * by role (a rename keeps the part); anything left gets an id clear of both.
 */
function keepTerminalIds(fresh: Circuit, old: readonly Component[], prefix: string): Circuit {
  const terminal = (c: Component) => isTerminalRole(c.id.slice(prefix.length));
  const oldTerminals = old.filter(terminal);
  const freshTerminals = fresh.components.filter(terminal);
  const kindOf = (c: Component) => c.kind;
  const map = new Map<string, string>();
  const claimed = new Set<string>();
  for (const c of freshTerminals) {
    const same = oldTerminals.find(
      (o) => kindOf(o) === kindOf(c) && o.label === c.label && !claimed.has(o.id),
    );
    if (same) {
      map.set(c.id, same.id);
      claimed.add(same.id);
    }
  }
  const freshLabels = new Set(freshTerminals.map((c) => c.label));
  for (const c of freshTerminals) {
    if (map.has(c.id)) continue;
    const byRole = oldTerminals.find((o) => o.id === c.id);
    if (byRole && !claimed.has(byRole.id) && !freshLabels.has(byRole.label)) {
      map.set(c.id, c.id);
      claimed.add(c.id);
    }
  }
  const taken = new Set([...fresh.components.map((c) => c.id), ...old.map((c) => c.id)]);
  for (const c of freshTerminals) {
    if (map.has(c.id)) continue;
    if (!claimed.has(c.id) && !old.some((o) => o.id === c.id)) {
      map.set(c.id, c.id);
      continue;
    }
    let n = 2;
    while (taken.has(`${c.id}_${n}`)) n++;
    taken.add(`${c.id}_${n}`);
    map.set(c.id, `${c.id}_${n}`);
  }
  if ([...map].every(([a, b]) => a === b)) return fresh;
  const id = (x: string) => map.get(x) ?? x;
  const end = (e: WireEnd): WireEnd =>
    e.kind === 'pin' ? { ...e, component: id(e.component) } : e;
  return {
    ...fresh,
    components: fresh.components.map((c) => ({ ...c, id: id(c.id) })),
    wires: fresh.wires.map((w) => ({ ...w, a: end(w.a), b: end(w.b) })),
  };
}

/** Wires joined through junctions, each run once. */
function wireClusters(wires: readonly Wire[]): Wire[][] {
  const byJunction = new Map<string, Wire[]>();
  for (const w of wires)
    for (const e of [w.a, w.b])
      if (e.kind === 'junction')
        byJunction.set(e.junction, [...(byJunction.get(e.junction) ?? []), w]);
  const seen = new Set<string>();
  const clusters: Wire[][] = [];
  for (const w of wires) {
    if (seen.has(w.id)) continue;
    seen.add(w.id);
    const cluster: Wire[] = [];
    const queue = [w];
    while (queue.length > 0) {
      const cur = queue.pop()!;
      cluster.push(cur);
      for (const e of [cur.a, cur.b]) {
        if (e.kind !== 'junction') continue;
        for (const next of byJunction.get(e.junction) ?? [])
          if (!seen.has(next.id)) {
            seen.add(next.id);
            queue.push(next);
          }
      }
    }
    clusters.push(cluster);
  }
  return clusters;
}

/** Every group nested in `id`, itself included. */
function groupTree(groups: readonly Group[], id: string): Set<string> {
  const tree = new Set([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const g of groups)
      if (g.parent && tree.has(g.parent) && !tree.has(g.id)) {
        tree.add(g.id);
        grew = true;
      }
  }
  return tree;
}

/**
 * Update from diagram: the group's generated parts and wiring rebuilt from `m` with the stored
 * options, at the group's old top-left. Parts whose role survives keep their id; a wire from
 * outside to a switch, LED, clock or reset follows it; any other wire into the group, and parts
 * someone added inside it, go and are listed.
 */
export function updateFromMachine(
  circuit: Circuit,
  groupId: string,
  m: Machine,
  theme: Theme,
  lib: ChipLibrary,
): Generated<{ circuit: Circuit; report: UpdateReport; stateRecord: StateMachine | undefined }> {
  const groups = circuit.groups ?? [];
  const group = groups.find((g) => g.id === groupId);
  if (!group?.fsm) return { ok: false, reason: 'This group is not linked to a machine' };
  const synth = synthesizeMachine(m, group.fsm.options);
  if (!synth.ok) return synth;

  const tree = groupTree(groups, groupId);
  const prefix = generatedPrefix(groupId);
  // A generated part regrouped elsewhere is still this group's: rebuilding beside it would mint its
  // id twice.
  const inside = circuit.components.filter(
    (c) => (c.group !== undefined && tree.has(c.group)) || c.id.startsWith(prefix),
  );
  const origin =
    inside.length > 0
      ? {
          x: Math.min(...inside.map((c) => c.pos.x)),
          y: Math.min(...inside.map((c) => c.pos.y)),
        }
      : { x: 0, y: 0 };
  const fresh = keepTerminalIds(
    layoutMachineNet(synth.net, groupId, origin, theme, lib),
    inside.filter((c) => c.id.startsWith(prefix)),
    prefix,
  );
  const freshById = new Map(fresh.components.map((c) => [c.id, c]));
  const insideIds = new Set(inside.map((c) => c.id));
  const oldById = new Map(inside.map((c) => [c.id, c]));
  const named = (c: Component | undefined, id: string) => c?.label || id.replace(prefix, '');

  const describeEnd = (e: WireEnd): string => {
    if (e.kind === 'pin') {
      const c = circuit.components.find((x) => x.id === e.component);
      return `${named(c, e.component)} ${e.pin}`;
    }
    return e.kind === 'junction' ? 'a junction' : e.kind === 'tap' ? 'a bus tap' : 'a free end';
  };
  const describe = (w: Wire) => `${describeEnd(w.a)} to ${describeEnd(w.b)}`;

  const generatedPart = (e: WireEnd) =>
    e.kind === 'pin' && insideIds.has(e.component) && e.component.startsWith(prefix);
  // Wiring among generated parts is replaced whole, even after a Tidy renamed its wires and
  // junctions: a run of wires joined by junctions is internal when every pin it reaches is one.
  const internal = new Set<string>();
  const internalJunctions = new Set<string>();
  for (const cluster of wireClusters(circuit.wires)) {
    const ends = cluster.flatMap((w) => [w.a, w.b]);
    if (!ends.some(generatedPart)) continue;
    if (!ends.every((e) => generatedPart(e) || e.kind === 'junction')) continue;
    for (const w of cluster) internal.add(w.id);
    for (const e of ends) if (e.kind === 'junction') internalJunctions.add(e.junction);
  }
  const dropped = (w: Wire) => internal.has(w.id) || w.id.startsWith(prefix);
  const droppedWireIds = new Set(circuit.wires.filter(dropped).map((w) => w.id));
  const droppedJunction = (id: string) => id.startsWith(prefix) || internalJunctions.has(id);

  const reattached: string[] = [];
  const removedWires: string[] = [];
  let keptWires: Wire[] = [];
  for (const w of circuit.wires) {
    if (dropped(w)) continue;
    const ends = [w.a, w.b];
    // Generated wiring someone split with a junction of their own: still generated.
    if (ends.some(generatedPart) && ends.every((e) => generatedPart(e) || e.kind === 'junction'))
      continue;
    const touches = (e: WireEnd) =>
      (e.kind === 'pin' && insideIds.has(e.component)) ||
      (e.kind === 'junction' && droppedJunction(e.junction)) ||
      (e.kind === 'tap' && droppedWireIds.has(e.wire));
    if (!ends.some(touches)) {
      keptWires.push(w);
      continue;
    }
    const follows = (e: WireEnd) => {
      if (!touches(e)) return true;
      if (!generatedPart(e) || e.kind !== 'pin') return false;
      return isTerminalRole(e.component.slice(prefix.length)) && freshById.has(e.component);
    };
    if (!ends.every(follows)) {
      removedWires.push(describe(w));
      continue;
    }
    const moved = ends.some((e) => {
      if (e.kind !== 'pin' || !insideIds.has(e.component)) return false;
      const before = oldById.get(e.component)!.pos;
      const after = freshById.get(e.component)!.pos;
      return before.x !== after.x || before.y !== after.y;
    });
    reattached.push(describe(w));
    // Bends drawn for the old place would kink toward where the part no longer is.
    keptWires.push(moved ? { ...w, points: [] } : w);
  }

  // A wire left on a junction nothing else reaches any more would hang in the air.
  const freshJunctions = new Set(fresh.junctions.map((j) => j.id));
  for (let changed = true; changed; ) {
    changed = false;
    const uses = new Map<string, number>();
    for (const w of keptWires)
      for (const e of [w.a, w.b])
        if (e.kind === 'junction') uses.set(e.junction, (uses.get(e.junction) ?? 0) + 1);
    const orphan = (e: WireEnd) =>
      e.kind === 'junction' && !freshJunctions.has(e.junction) && (uses.get(e.junction) ?? 0) < 2;
    const next = keptWires.filter((w) => {
      if (![w.a, w.b].some(orphan)) return true;
      removedWires.push(describe(w));
      return false;
    });
    changed = next.length !== keptWires.length;
    keptWires = next;
  }
  const liveJunctions = new Set(
    keptWires.flatMap((w) =>
      [w.a, w.b].flatMap((e) => (e.kind === 'junction' ? [e.junction] : [])),
    ),
  );

  const removedParts = inside
    .filter((c) => !c.id.startsWith(prefix))
    .map((c) => named(c, c.id))
    .sort();
  const oldGenerated = inside.filter((c) => c.id.startsWith(prefix));
  const kept = oldGenerated.filter((c) => freshById.has(c.id)).length;
  const nested = new Set([...tree].filter((id) => id !== groupId));
  const fsm = { ...group.fsm, machineName: m.name, hash: machineHash(m) };
  const rebuilt: Circuit = {
    ...circuit,
    components: [...circuit.components.filter((c) => !insideIds.has(c.id)), ...fresh.components],
    wires: [...keptWires, ...fresh.wires],
    junctions: [
      ...circuit.junctions.filter((j) => !droppedJunction(j.id) && liveJunctions.has(j.id)),
      ...fresh.junctions,
    ],
    groups: groups
      .filter((g) => !nested.has(g.id))
      .map((g) => (g.id === groupId ? { ...g, fsm } : g)),
  };

  return {
    ok: true,
    circuit: rebuilt,
    stateRecord: generatedStateRecord(rebuilt, groupId, m, synth.net),
    report: {
      machineName: m.name,
      added: fresh.components.length - kept,
      kept,
      dropped: oldGenerated.length - kept,
      reattached,
      removedWires,
      removedParts,
    },
  };
}
