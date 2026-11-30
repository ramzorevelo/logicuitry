import type { CompiledCircuit, CompiledPrimitive } from '../model/compile';
import { getPrimitive } from '../sim/primitives/registry';
import { boolParam, intParam, widthParam } from '../sim/primitives/types';
import { splitSizes } from '../sim/primitives/structural';
import { spdtPosition } from '../sim/primitives/stimulus';
import { partName, refusal, visibleNetOf, type FsmRefusal } from './refusal';

/** One `dff` primitive: every lane of it is a state bit. */
export interface FlipFlop {
  prim: number;
  path: string;
  name: string;
  width: number;
  q: number;
  qn: number;
  /** Q as the board reads it, past a package output stage. */
  visibleQ: number;
  d: number;
  clock: number;
  hasPre: boolean;
  hasClr: boolean;
}

const CONSTANT_KINDS: ReadonlySet<string> = new Set(['vcc', 'gnd', 'constant']);
const CLOCK_SOURCE_KINDS: ReadonlySet<string> = new Set([
  'clock',
  'toggle',
  'button',
  'pattern',
  'timer555',
]);

const UNSUPPORTED: Readonly<Record<string, string>> = {
  dlatch: 'is a latch',
  srlatch: 'is a latch',
  register: 'is a register',
  counter: 'is a counter',
  shiftreg: 'is a shift register',
  ram: 'is a RAM',
};

export function isConstantNet(circuit: CompiledCircuit, net: number): boolean {
  const drivers = circuit.drivers[net]!;
  return (
    drivers.length > 0 && drivers.every((d) => CONSTANT_KINDS.has(circuit.primitives[d.prim]!.kind))
  );
}

/** A board-level refusal that holds whatever the flip-flops do. */
export function refuseStructure(circuit: CompiledCircuit): FsmRefusal | null {
  for (const prim of circuit.primitives) {
    const what = UNSUPPORTED[prim.kind];
    if (what) {
      const name = partName(circuit, prim);
      return refusal(
        'unsupportedPart',
        `${name} ${what}: analyse one flip-flop at a time, so replace it with 74LS74s`,
        [prim.path],
      );
    }
  }
  for (const prim of circuit.primitives)
    if (
      getPrimitive(prim.kind)
        .pins(prim.params)
        .some((p) => p.dir === 'inout')
    )
      return refusal(
        'bidirectional',
        `${partName(circuit, prim)} has a bidirectional pin, so the board has no state table`,
        [prim.path],
      );
  return null;
}

function flipFlopOf(circuit: CompiledCircuit, index: number): FlipFlop {
  const prim = circuit.primitives[index]!;
  const chain = visibleNetOf(circuit, prim.outputs[0]!, prim.packageInstance);
  return {
    prim: index,
    path: prim.path,
    name: partName(circuit, prim),
    width: widthParam(prim.params),
    q: prim.outputs[0]!,
    qn: prim.outputs[1]!,
    visibleQ: chain[chain.length - 1]!,
    d: prim.inputs[0]!,
    clock: prim.inputs[1]!,
    hasPre: boolParam(prim.params, 'asyncSet'),
    hasClr: boolParam(prim.params, 'asyncClear'),
  };
}

function drivesNothing(circuit: CompiledCircuit, ff: FlipFlop): boolean {
  const pkg = circuit.primitives[ff.prim]!.packageInstance;
  return [ff.q, ff.qn].every((n) => {
    const chain = visibleNetOf(circuit, n, pkg);
    return circuit.fanout[chain[chain.length - 1]!]!.length === 0;
  });
}

const deadNet = (circuit: CompiledCircuit, net: number, inputNets: ReadonlySet<number>) =>
  isConstantNet(circuit, net) || (circuit.drivers[net]!.length === 0 && !inputNets.has(net));

/**
 * Every `dff`, split into state bits and unused sections.
 * SPEC: a flip-flop that drives nothing and whose clock or D is tied off or
 * left open (the spare half of a 74LS74, an unwired '175 section) is not part
 * of the machine; one that drives nothing but loads live logic on the clock
 * stays a state bit.
 */
export function findFlipFlops(
  circuit: CompiledCircuit,
  inputNets: ReadonlySet<number>,
): { used: FlipFlop[]; unused: FlipFlop[] } {
  const used: FlipFlop[] = [];
  const unused: FlipFlop[] = [];
  circuit.primitives.forEach((prim, i) => {
    if (prim.kind !== 'dff') return;
    const ff = flipFlopOf(circuit, i);
    const spare =
      drivesNothing(circuit, ff) &&
      (deadNet(circuit, ff.clock, inputNets) || deadNet(circuit, ff.d, inputNets));
    (spare ? unused : used).push(ff);
  });
  return { used, unused };
}

/** One bit of a net: where a clock travels, lane by lane, through bus hops. */
export interface Lane {
  net: number;
  lane: number;
}

/** A board input column, resolved: the clock may be one of them. */
export interface InputColumn {
  path: string;
  net: number;
  bit: number;
}

type ClockDriver = (
  | { kind: 'source'; path: string }
  | { kind: 'constant' }
  | { kind: 'floating' }
  | { kind: 'flipFlop'; prim: number }
  | { kind: 'gate'; prim: number }
) & { at: Lane; chain: Lane[]; hops: number[] };

const offsetOf = (sizes: readonly number[], slot: number) =>
  sizes.slice(0, slot).reduce((a, b) => a + b, 0);

/** Only a bus tap drives part of its net; every other driver drives each lane. */
function drivesLane(prim: CompiledPrimitive, lane: number): boolean {
  if (prim.kind !== 'tapdrive') return true;
  const lo = intParam(prim.params, 'lo', 0);
  return lane >= lo && lane < lo + intParam(prim.params, 'width', 1);
}

/**
 * The same clock lane one wire back through a structural hop (package output
 * stage, bus tap, split, merge, the closed throw of an SPDT), or null when
 * `prim` computes something.
 * SPEC: an SPDT passes its common only to the throw its saved position closes.
 */
function hopBack(prim: CompiledPrimitive, slot: number, lane: number): Lane | null | 'open' {
  switch (prim.kind) {
    case 'tristate':
      return prim.packageInstance === undefined ? null : { net: prim.inputs[0]!, lane };
    case 'tapdrive':
      return { net: prim.inputs[0]!, lane: lane - intParam(prim.params, 'lo', 0) };
    case 'tapread':
      return { net: prim.inputs[0]!, lane: lane + intParam(prim.params, 'lo', 0) };
    case 'split':
      return { net: prim.inputs[0]!, lane: offsetOf(splitSizes(prim.params), slot) + lane };
    case 'merge': {
      const sizes = splitSizes(prim.params);
      const i = sizes.findIndex((w, k) => lane < offsetOf(sizes, k) + w);
      return { net: prim.inputs[i]!, lane: lane - offsetOf(sizes, i) };
    }
    case 'spdt':
      return (slot === 0) === (spdtPosition(prim.params) === 'a')
        ? { net: prim.inputs[0]!, lane }
        : 'open';
    default:
      return null;
  }
}

function clockDriver(
  circuit: CompiledCircuit,
  at: Lane,
  inputs: readonly InputColumn[],
  chain: Lane[] = [],
  hops: number[] = [],
): ClockDriver {
  const trail = { at, chain: [...chain, at], hops };
  const input = inputs.find((c) => c.net === at.net && c.bit === at.lane);
  if (input) return { kind: 'source', path: input.path, ...trail };
  const drivers = circuit.drivers[at.net]!.filter((d) =>
    drivesLane(circuit.primitives[d.prim]!, at.lane),
  );
  if (drivers.length === 0) return { kind: 'floating', ...trail };
  if (isConstantNet(circuit, at.net)) return { kind: 'constant', ...trail };
  const { prim: index, out } = drivers[0]!;
  if (drivers.length > 1) return { kind: 'gate', prim: index, ...trail };
  const prim = circuit.primitives[index]!;
  const back = hopBack(prim, out, at.lane);
  if (back === 'open') return { kind: 'floating', ...trail };
  if (back) return clockDriver(circuit, back, inputs, trail.chain, [...hops, index]);
  if (prim.kind === 'dff') return { kind: 'flipFlop', prim: index, ...trail };
  if (CLOCK_SOURCE_KINDS.has(prim.kind)) return { kind: 'source', path: prim.path, ...trail };
  return { kind: 'gate', prim: index, ...trail };
}

export interface ClockSource {
  /** Path of the source: a Clock part, switch, button or In port column. */
  source: string;
  /** The source's own lane: an input column there is the clock, not a variable. */
  at: Lane;
  /** Every lane the clock travels on, flip-flop CLK nets included. */
  lanes: Lane[];
}

/**
 * The one clock every state flip-flop shares, straight from a source; a
 * tunnel, bus tap, split or merge on the way is wiring, not a gate.
 */
export function findClock(
  circuit: CompiledCircuit,
  flops: readonly FlipFlop[],
  inputs: readonly InputColumn[],
): ClockSource | FsmRefusal {
  const drivers = flops.map((ff) => clockDriver(circuit, { net: ff.clock, lane: 0 }, inputs));
  const ripple = drivers.findIndex((d) => d.kind === 'flipFlop');
  if (ripple >= 0) {
    const from = circuit.primitives[(drivers[ripple] as { prim: number }).prim]!;
    return refusal(
      'rippleClock',
      `${flops[ripple]!.name} is clocked by ${partName(circuit, from)}: a ripple counter has no single clock, so it has no state table`,
      [flops[ripple]!.path, from.path],
    );
  }
  const gated = drivers.findIndex((d) => d.kind === 'gate');
  if (gated >= 0) {
    const gate = circuit.primitives[(drivers[gated] as { prim: number }).prim]!;
    return refusal(
      'clockThroughGate',
      `The clock of ${flops[gated]!.name} passes through ${partName(circuit, gate)}: wire CLK straight from the clock source`,
      [flops[gated]!.path, gate.path],
    );
  }
  const dead = drivers.findIndex((d) => d.kind === 'constant' || d.kind === 'floating');
  if (dead >= 0) {
    const how = drivers[dead]!.kind === 'constant' ? 'is tied to a constant' : 'is not connected';
    return refusal('constantClock', `The CLK of ${flops[dead]!.name} ${how}, so it never clocks`, [
      flops[dead]!.path,
    ]);
  }
  const sourceKey = (d: ClockDriver) => `${d.at.net}:${d.at.lane}`;
  const other = drivers.findIndex((d) => sourceKey(d) !== sourceKey(drivers[0]!));
  if (other >= 0) {
    const a = flops[0]!;
    const b = flops[other]!;
    return refusal(
      'multipleClocks',
      `${a.name} and ${b.name} are clocked from different nets: the analysis needs one clock`,
      [a.path, b.path],
    );
  }
  const stateFlops = new Set(flops.map((ff) => ff.prim));
  const hops = new Set(drivers.flatMap((d) => d.hops));
  const lanes = drivers.flatMap((d) => d.chain);
  // SPEC: other readers are checked only where the clock is one wire, not on a shared bus.
  const wires = [...new Set(lanes.map((l) => l.net))].filter((n) => circuit.nets[n]!.width === 1);
  for (const net of wires)
    for (const reader of circuit.fanout[net]!) {
      const prim = circuit.primitives[reader]!;
      if (prim.outputs.length === 0 || hops.has(reader)) continue;
      if (prim.kind === 'dff' && !stateFlops.has(reader)) continue;
      const onlyClock =
        stateFlops.has(reader) && prim.inputs.every((n, slot) => n !== net || slot === 1);
      if (!onlyClock)
        return refusal(
          'clockFeedsLogic',
          `The clock also feeds ${partName(circuit, prim)}: the analysis needs CLK on flip-flop clocks only`,
          [prim.path],
        );
    }
  const first = drivers[0] as ClockDriver & { path: string };
  return { source: first.path, at: first.at, lanes };
}

/**
 * Primitives left on a combinational cycle once every flip-flop is cut, as
 * primitive indices in order; empty when there is none.
 */
export function loopAfterCut(circuit: CompiledCircuit): number[] {
  const nodes = circuit.primitives
    .map((p, i) => (p.kind !== 'dff' && p.outputs.length > 0 ? i : -1))
    .filter((i) => i >= 0);
  const isNode = new Set(nodes);
  const succ = new Map<number, number[]>();
  const pred = new Map<number, number[]>(nodes.map((i) => [i, []]));
  for (const i of nodes) {
    const to = new Set<number>();
    for (const out of circuit.primitives[i]!.outputs)
      for (const r of circuit.fanout[out]!) if (isNode.has(r)) to.add(r);
    succ.set(i, [...to]);
    for (const j of to) pred.get(j)!.push(i);
  }
  const live = new Set(nodes);
  // Peel sources, then sinks: what survives both sits on a cycle.
  const peel = (links: Map<number, number[]>, back: Map<number, number[]>): void => {
    const count = new Map(nodes.map((i) => [i, links.get(i)!.filter((j) => live.has(j)).length]));
    const queue = nodes.filter((i) => live.has(i) && count.get(i) === 0);
    while (queue.length > 0) {
      const i = queue.pop()!;
      live.delete(i);
      for (const j of back.get(i)!) {
        if (!live.has(j)) continue;
        const c = count.get(j)! - 1;
        count.set(j, c);
        if (c === 0) queue.push(j);
      }
    }
  };
  peel(pred, succ);
  peel(succ, pred);
  return nodes.filter((i) => live.has(i));
}

export function loopRefusal(circuit: CompiledCircuit, prims: readonly number[]): FsmRefusal {
  const names = [...new Set(prims.map((i) => partName(circuit, circuit.primitives[i]!)))];
  return refusal(
    'combinationalLoop',
    `A combinational loop is left after cutting at the flip-flops, through ${names.slice(0, 3).join(', ')}`,
    prims.map((i) => circuit.primitives[i]!.path),
  );
}
