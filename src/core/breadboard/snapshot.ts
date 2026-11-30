// Netlist snapshot of a schematic, per bit, in breadboard terms: designated
// parts, their leads, and which leads share a net. Walks the drawing itself,
// so a schematic that does not compile still has a snapshot.

import { naturalCompare } from '../boolean/expr';
import { GATE_KINDS, isPackageDef } from '../challenge/allowed';
import { UnionFind, packagePins } from '../checks/nets';
import type { Board, ChipLibrary, Circuit, Component, ComponentKind } from '../model/types';
import { gateInputs, gateOptions } from '../parts/bom';
import { getPackage } from '../parts/packages';
import { getPrimitive, hasPrimitive } from '../sim/primitives/registry';
import { contactToGround, ledActiveLow } from '../sim/primitives/stimulus';
import { splitSizes } from '../sim/primitives/structural';
import { intParam, widthParam } from '../sim/primitives/types';
import { packGates, type LooseGate } from './packing';
import type {
  BbEndpoint,
  PackedGate,
  SkippedComponent,
  Snapshot,
  SnapshotNet,
  SnapshotPart,
} from './types';

/** A gate key the Parts list had no valid choice for, and the part used. */
export interface DefaultedChoice {
  key: string;
  part: string;
}

export interface SnapshotResult {
  snapshot: Snapshot;
  defaulted: DefaultedChoice[];
}

type PhysicalKind = SnapshotPart['kind'];

/** A breadboard part found by the walk, keyed by its id chain (plus `[bit]` for a wide one). */
interface Found {
  key: string;
  kind: PhysicalKind;
  part?: string;
  color?: string;
}

/** A lead of `owner` (a found part's key, or a gate path) on a sim node. */
interface Lead {
  owner: string;
  pin: string;
  node: string;
}

interface GateBit {
  path: string;
  part: string;
  /** Gate lane (`a`, `b`, `y`) -> node. */
  lanes: Map<string, string>;
}

interface NameHint {
  node: string;
  name: string;
  depth: number;
  /** 0 net label or tunnel, 1 toggle or button label, 2 LED label: lower wins. */
  tier: number;
}

const VCC = 'rail|VCC';
const GND = 'rail|GND';
const ROOT = 'main/';

const DESIGNATOR_PREFIX: Record<PhysicalKind, string> = {
  dip: 'U',
  switch: 'S',
  button: 'SW',
  led: 'D',
};
const KIND_ORDER: readonly PhysicalKind[] = ['dip', 'switch', 'button', 'led'];

/** Kinds that only join or name nets, or tie them to a rail: never a part, never skipped. */
const WIRING = new Set<ComponentKind>([
  'netlabel',
  'tunnel',
  'split',
  'merge',
  'tapdrive',
  'tapread',
  'vcc',
  'gnd',
  'constant',
]);
const NOT_YET = new Set<ComponentKind>([
  'clock',
  'pattern',
  'timer555',
  'sevenseg',
  'busdisplay',
  'ledmatrix',
  'spdt',
]);

const NO_PHYSICAL = 'no physical part';

const pinKey = (comp: string, pin: string) => `pin:${comp}:${pin}`;
const wireKey = (wire: string) => `w:${wire}`;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/** Pin name -> width of one component, or undefined when it has no pins we can read. */
function pinWidths(comp: Component, lib: ChipLibrary): Map<string, number> | undefined {
  if (comp.kind === 'chip') {
    const def = comp.defId ? lib.get(comp.defId) : undefined;
    return def ? new Map(def.pins.map((p) => [p.name, p.width])) : undefined;
  }
  if (!hasPrimitive(comp.kind)) return undefined;
  try {
    return new Map(
      getPrimitive(comp.kind)
        .pins(comp.params ?? {})
        .filter((p) => p.dir !== 'passive')
        .map((p) => [p.name, p.width]),
    );
  } catch {
    return undefined;
  }
}

function gateLabel(kind: ComponentKind, inputs: number): string {
  const name = kind.toUpperCase();
  return inputs === 1 ? name : `${inputs}-input ${name}`;
}

class Walker {
  readonly uf = new UnionFind();
  readonly found: Found[] = [];
  readonly leads: Lead[] = [];
  readonly gates: GateBit[] = [];
  readonly skipped: SkippedComponent[] = [];
  readonly names: NameHint[] = [];
  readonly defaulted = new Map<string, string>();

  constructor(
    private readonly lib: ChipLibrary,
    private readonly choices: Readonly<Record<string, string>>,
  ) {}

  /** `boundary` maps a def's port component id to its parent-side node per bit, LSB first. */
  walk(
    circuit: Circuit,
    prefix: string,
    depth: number,
    boundary: ReadonlyMap<string, string[]>,
    onPath: ReadonlySet<string>,
  ): void {
    const local = new UnionFind();
    for (const w of circuit.wires)
      for (const end of [w.a, w.b]) {
        if (end.kind === 'pin') local.union(wireKey(w.id), pinKey(end.component, end.pin));
        else if (end.kind === 'junction') local.union(wireKey(w.id), `jct:${end.junction}`);
      }
    const anchors = new Map<string, string>();
    const joinBy = (scope: string, key: string) => {
      const anchor = anchors.get(scope);
      if (anchor) local.union(anchor, key);
      else anchors.set(scope, key);
    };
    for (const c of circuit.components) {
      if (c.kind === 'netlabel') {
        const name = (c.label ?? '').trim();
        if (name) joinBy(JSON.stringify(['label', c.group ?? '', name]), pinKey(c.id, 'a'));
      } else if (c.kind === 'tunnel') {
        const name = String(c.params?.['name'] ?? '');
        if (name) joinBy(JSON.stringify(['tunnel', name]), pinKey(c.id, 'p'));
      } else if (c.kind !== 'chip' && hasPrimitive(c.kind)) {
        for (const tied of getPrimitive(c.kind).tiedPins ?? [])
          for (const p of tied.slice(1)) local.union(pinKey(c.id, tied[0]!), pinKey(c.id, p));
      }
    }

    const node = (key: string, bit: number) => `${prefix}|${local.find(key)}|${bit}`;
    const widths = new Map<string, Map<string, number> | undefined>();
    const netWidth = new Map<string, number>();
    for (const c of circuit.components) {
      const pins = pinWidths(c, this.lib);
      widths.set(c.id, pins);
      for (const [name, width] of pins ?? []) {
        const root = local.find(pinKey(c.id, name));
        netWidth.set(root, Math.max(netWidth.get(root) ?? 0, width));
      }
    }
    const widthOf = (key: string) => netWidth.get(local.find(key)) ?? 1;
    /** Bit `bit` of lane `lane`, whether drawn as one wide pin or expanded to one pin per bit. */
    const laneNode = (c: Component, lane: string, bit: number): string | undefined => {
      const pins = widths.get(c.id);
      if (pins?.has(lane)) return node(pinKey(c.id, lane), bit);
      if (pins?.has(`${lane}${bit}`)) return node(pinKey(c.id, `${lane}${bit}`), 0);
      return undefined;
    };

    for (const w of circuit.wires) {
      const tap = w.a.kind === 'tap' ? w.a : w.b.kind === 'tap' ? w.b : undefined;
      if (!tap || !circuit.wires.some((bus) => bus.id === tap.wire)) continue;
      const { hi, lo } = tap.range;
      if (!Number.isInteger(hi) || !Number.isInteger(lo) || lo < 0 || hi < lo) continue;
      if (hi >= widthOf(wireKey(tap.wire))) continue;
      for (const i of range(hi - lo + 1))
        this.uf.union(node(wireKey(w.id), i), node(wireKey(tap.wire), lo + i));
    }

    const relative = prefix.slice(ROOT.length);
    const groupName = (c: Component) => {
      if (!c.group) return '';
      return `${circuit.groups?.find((g) => g.id === c.group)?.name ?? c.group}/`;
    };
    const hint = (key: string, base: string, tier = 0) => {
      const w = widthOf(key);
      for (const b of range(w))
        this.names.push({ node: node(key, b), name: w > 1 ? `${base}[${b}]` : base, depth, tier });
    };
    const hintLabel = (c: Component, pin: string, tier: number) => {
      const name = (c.label ?? '').trim();
      if (name) hint(pinKey(c.id, pin), relative + name, tier);
    };

    for (const c of circuit.components) {
      const path = prefix + c.id;
      const skip = (reason: string) => this.skipped.push({ path, reason });
      const params = c.params ?? {};
      if (c.kind === 'netlabel') {
        const name = (c.label ?? '').trim();
        if (name) hint(pinKey(c.id, 'a'), relative + groupName(c) + name);
        continue;
      }
      if (c.kind === 'tunnel') {
        const name = String(params['name'] ?? '');
        if (name) hint(pinKey(c.id, 'p'), relative + name);
        continue;
      }
      if (c.kind === 'chip') {
        this.chip(c, path, depth, node, onPath, skip);
        continue;
      }
      if (c.kind === 'inport' || c.kind === 'outport') {
        const outer = boundary.get(c.id);
        if (!outer) {
          if (depth === 0) skip('a port has no physical part');
          continue;
        }
        const lane = c.kind === 'inport' ? 'y' : 'a';
        outer.forEach((n, b) => {
          const inner = laneNode(c, lane, b);
          if (inner) this.uf.union(n, inner);
        });
        continue;
      }
      if (!widths.get(c.id)) {
        if (!WIRING.has(c.kind)) skip(NO_PHYSICAL);
        continue;
      }
      if (c.kind === 'vcc' || c.kind === 'gnd') {
        this.uf.union(node(pinKey(c.id, 'p'), 0), c.kind === 'vcc' ? VCC : GND);
      } else if (c.kind === 'constant') {
        const value = intParam(params, 'value', 0);
        for (const b of range(widthParam(params)))
          this.uf.union(node(pinKey(c.id, 'y'), b), (value >>> b) & 1 ? VCC : GND);
      } else if (c.kind === 'split' || c.kind === 'merge') {
        let sizes: number[];
        try {
          sizes = splitSizes(params);
        } catch {
          continue;
        }
        const side = c.kind === 'split' ? 'o' : 'i';
        let offset = 0;
        sizes.forEach((size, k) => {
          for (const j of range(size))
            this.uf.union(
              node(pinKey(c.id, 'bus'), offset + j),
              node(pinKey(c.id, `${side}${k}`), j),
            );
          offset += size;
        });
      } else if (GATE_KINDS.has(c.kind)) {
        this.gate(c, path, laneNode, skip);
      } else if (c.kind === 'toggle') {
        hintLabel(c, 'y', 1);
        this.bits(c, path, (key, b) => {
          this.found.push({ key, kind: 'switch' });
          this.lead(key, '2', laneNode(c, 'y', b));
          this.lead(key, '1', GND);
          this.lead(key, '3', VCC);
        });
      } else if (c.kind === 'led') {
        const color = typeof params['color'] === 'string' ? params['color'] : 'red';
        const low = ledActiveLow(params);
        hintLabel(c, 'a', 2);
        this.bits(c, path, (key, b) => {
          this.found.push({ key, kind: 'led', color });
          this.lead(key, low ? 'K' : 'A', laneNode(c, 'a', b));
          this.lead(key, low ? 'A' : 'K', low ? VCC : GND);
        });
      } else if (c.kind === 'button') {
        hintLabel(c, 'y', 1);
        this.found.push({ key: path, kind: 'button' });
        this.lead(path, '2', laneNode(c, 'y', 0));
        this.lead(path, '1', contactToGround(params) ? GND : VCC);
      } else if (c.kind === 'pullup' || c.kind === 'pulldown') {
        skip('place a resistor on the breadboard');
      } else if (NOT_YET.has(c.kind)) {
        skip('no breadboard part yet');
      } else if (!WIRING.has(c.kind)) {
        skip(NO_PHYSICAL);
      }
    }
  }

  private lead(owner: string, pin: string, node: string | undefined): void {
    if (node) this.leads.push({ owner, pin, node });
  }

  private bits(c: Component, path: string, each: (key: string, bit: number) => void): void {
    const w = widthParam(c.params ?? {});
    for (const b of range(w)) each(w > 1 ? `${path}[${b}]` : path, b);
  }

  private gate(
    c: Component,
    path: string,
    laneNode: (c: Component, lane: string, bit: number) => string | undefined,
    skip: (reason: string) => void,
  ): void {
    const inputs = gateInputs(c);
    const key = `${c.kind}:${inputs}`;
    const options = gateOptions(c.kind, inputs);
    if (options.length === 0) {
      skip(`no 74LS package for ${gateLabel(c.kind, inputs)}`);
      return;
    }
    let part = options.find((o) => o.part === this.choices[key])?.part;
    if (!part) {
      part = options[0]!.part;
      this.defaulted.set(key, part);
    }
    const lanes = inputs === 1 ? ['a', 'y'] : ['a', 'b', 'y'];
    this.bits(c, path, (gatePath, b) => {
      const map = new Map<string, string>();
      for (const lane of lanes) {
        const n = laneNode(c, lane, b);
        if (n) map.set(lane, n);
      }
      this.gates.push({ path: gatePath, part: part, lanes: map });
    });
  }

  private chip(
    c: Component,
    path: string,
    depth: number,
    node: (key: string, bit: number) => string,
    onPath: ReadonlySet<string>,
    skip: (reason: string) => void,
  ): void {
    const def = c.defId ? this.lib.get(c.defId) : undefined;
    if (!def) {
      skip('chip definition not found');
      return;
    }
    if (isPackageDef(def)) {
      const pins = packagePins(def);
      if (!pins) {
        skip(`no pinout for ${def.id}`);
        return;
      }
      this.found.push({ key: path, kind: 'dip', part: def.id });
      for (const p of def.pins) {
        const info = pins.get(p.name);
        if (!info || info.fn === 'nc') continue;
        const n = node(pinKey(c.id, p.name), 0);
        this.lead(path, String(info.number), n);
        if (info.fn === 'vcc') this.uf.union(n, VCC);
        if (info.fn === 'gnd') this.uf.union(n, GND);
      }
      return;
    }
    if (onPath.has(def.id)) {
      skip('chip contains itself');
      return;
    }
    const inner = new Map(
      def.pins.map((p) => [
        p.boundComponent,
        range(p.width).map((b) => node(pinKey(c.id, p.name), b)),
      ]),
    );
    this.walk(def, `${path}/`, depth + 1, inner, new Set(onPath).add(def.id));
  }
}

/** Package pin number per (section, function), for one part. */
function sectionPin(part: string, section: number, fn: string): string | undefined {
  const pin = getPackage(part)?.pins.find((p) => p.gate === section && p.fn === fn);
  return pin ? String(pin.pin) : undefined;
}

function supplyPins(part: string): { vcc: string[]; gnd: string[] } {
  const pins = getPackage(part)?.pins ?? [];
  const of = (fn: string) => pins.filter((p) => p.fn === fn).map((p) => String(p.pin));
  return { vcc: of('vcc'), gnd: of('gnd') };
}

interface Candidate {
  kind: PhysicalKind;
  /** Identity: the id chain, or for a new packed DIP its first gate's. */
  key: string;
  part?: string;
  color?: string;
  from: string[];
  /** Designator this part already had. */
  id?: string;
}

function designatorNumber(id: string, prefix: string): number | undefined {
  const m = /^([A-Z]+)(\d+)$/.exec(id);
  return m && m[1] === prefix ? Number(m[2]) : undefined;
}

/** Existing parts keep their designators; new ones take the lowest number free in this and the previous snapshot. */
function designate(candidates: Candidate[], prev: readonly SnapshotPart[]): Map<Candidate, string> {
  const out = new Map<Candidate, string>();
  const taken = new Map<string, Set<number>>(
    KIND_ORDER.map((k) => [DESIGNATOR_PREFIX[k], new Set<number>()]),
  );
  const take = (id: string) => {
    for (const [prefix, used] of taken) {
      const n = designatorNumber(id, prefix);
      if (n !== undefined) used.add(n);
    }
  };
  prev.forEach((p) => take(p.id));
  for (const c of candidates)
    if (c.id) {
      out.set(c, c.id);
      take(c.id);
    }
  const fresh = candidates.filter((c) => !c.id).sort((a, b) => naturalCompare(a.key, b.key));
  for (const c of fresh) {
    const prefix = DESIGNATOR_PREFIX[c.kind];
    const used = taken.get(prefix)!;
    let n = 1;
    while (used.has(n)) n++;
    used.add(n);
    out.set(c, `${prefix}${n}`);
  }
  return out;
}

const endpointOrder = (a: BbEndpoint, b: BbEndpoint) =>
  naturalCompare(a.part, b.part) || naturalCompare(a.pin, b.pin);

/**
 * The schematic as breadboard parts and nets. With `prev`, a part that
 * survives keeps its designator and a packed gate keeps its section.
 */
export function takeSnapshot(board: Board, lib: ChipLibrary, prev?: Snapshot): SnapshotResult {
  const walker = new Walker(lib, board.partChoices ?? {});
  walker.walk(board, ROOT, 0, new Map(), new Set());
  const { uf } = walker;

  const looseGates: LooseGate[] = walker.gates.map((g) => ({ path: g.path, part: g.part }));
  const packing = packGates(looseGates, prev);

  const prevParts = prev?.parts ?? [];
  const prevByKey = new Map<string, SnapshotPart>();
  for (const p of prevParts) if (p.from.length === 1) prevByKey.set(`${p.kind}|${p.from[0]}`, p);
  const packedIds = new Set(prev?.packing.map((g) => g.dip));

  const candidates: Candidate[] = walker.found.map((f) => {
    const was = prevByKey.get(`${f.kind}|${f.key}`);
    const keeps = was && !packedIds.has(was.id) && was.part === f.part;
    return {
      kind: f.kind,
      key: f.key,
      from: [f.key],
      ...(f.part ? { part: f.part } : {}),
      ...(f.color ? { color: f.color } : {}),
      ...(keeps ? { id: was.id } : {}),
    };
  });
  const dipCandidates = new Map<string, Candidate>();
  for (const dip of packing.dips) {
    const from = dip.sections.filter((s): s is string => s !== undefined);
    const c: Candidate = {
      kind: 'dip',
      key: [...from].sort(naturalCompare)[0]!,
      part: dip.part,
      from,
      ...(dip.fresh ? {} : { id: dip.id }),
    };
    dipCandidates.set(dip.id, c);
    candidates.push(c);
  }
  const ids = designate(candidates, prevParts);
  const idOf = new Map<string, string>(
    walker.found.map((f, i) => [f.key, ids.get(candidates[i]!)!]),
  );

  const gatePacking: PackedGate[] = packing.gates.map((g) => ({
    ...g,
    dip: ids.get(dipCandidates.get(g.dip)!)!,
  }));

  const leads: { endpoint: BbEndpoint; node: string }[] = walker.leads.map((l) => ({
    endpoint: { part: idOf.get(l.owner)!, pin: l.pin },
    node: l.node,
  }));
  const gateByPath = new Map(walker.gates.map((g) => [g.path, g]));
  for (const g of gatePacking) {
    const bit = gateByPath.get(g.path)!;
    for (const [lane, node] of bit.lanes) {
      const pin = sectionPin(bit.part, g.section, lane);
      if (pin) leads.push({ endpoint: { part: g.dip, pin }, node });
    }
  }
  for (const dip of packing.dips) {
    const id = ids.get(dipCandidates.get(dip.id)!)!;
    const { vcc, gnd } = supplyPins(dip.part);
    vcc.forEach((pin) => leads.push({ endpoint: { part: id, pin }, node: VCC }));
    gnd.forEach((pin) => leads.push({ endpoint: { part: id, pin }, node: GND }));
  }

  const byRoot = new Map<string, Map<string, BbEndpoint>>();
  for (const { endpoint, node } of leads) {
    const root = uf.find(node);
    const set = byRoot.get(root) ?? new Map<string, BbEndpoint>();
    set.set(`${endpoint.part}.${endpoint.pin}`, endpoint);
    byRoot.set(root, set);
  }
  const hintByRoot = new Map<string, string>();
  const hints = [...walker.names].sort(
    (a, b) => a.tier - b.tier || a.depth - b.depth || naturalCompare(a.name, b.name),
  );
  for (const h of hints) {
    const root = uf.find(h.node);
    if (!hintByRoot.has(root)) hintByRoot.set(root, h.name);
  }
  const vccRoot = uf.find(VCC);
  const gndRoot = uf.find(GND);
  const nets: SnapshotNet[] = [];
  const usedNames = new Set<string>(['VCC', 'GND']);
  const drafts = [...byRoot].map(([root, set]) => ({
    root,
    endpoints: [...set.values()].sort(endpointOrder),
  }));
  for (const { root, endpoints } of drafts) {
    const rail = root === vccRoot ? 'VCC' : root === gndRoot ? 'GND' : undefined;
    if (!rail && endpoints.length < 2) continue;
    if (rail) {
      nets.push({ name: rail, endpoints, rail });
      continue;
    }
    const first = endpoints[0]!;
    const hinted = hintByRoot.get(root);
    const name = hinted && !usedNames.has(hinted) ? hinted : `${first.part}.${first.pin}`;
    usedNames.add(name);
    nets.push({ name, endpoints });
  }
  const railRank = (n: SnapshotNet) => (n.rail === 'VCC' ? 0 : n.rail === 'GND' ? 1 : 2);
  nets.sort((a, b) => railRank(a) - railRank(b) || naturalCompare(a.name, b.name));

  const parts: SnapshotPart[] = candidates
    .map((c) => ({
      id: ids.get(c)!,
      kind: c.kind,
      ...(c.part ? { part: c.part } : {}),
      ...(c.color ? { color: c.color } : {}),
      from: c.from,
    }))
    .sort(
      (a, b) =>
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || naturalCompare(a.id, b.id),
    );

  return {
    snapshot: {
      parts,
      nets,
      packing: gatePacking.sort((a, b) => naturalCompare(a.path, b.path)),
      skipped: walker.skipped.sort((a, b) => naturalCompare(a.path, b.path)),
    },
    defaulted: [...walker.defaulted]
      .map(([key, part]) => ({ key, part }))
      .sort((a, b) => naturalCompare(a.key, b.key)),
  };
}
