import type { CompiledCircuit } from '../model/compile';
import type { StateMachine } from '../model/types';
import { naturalCompare } from '../boolean/expr';
import { parseBitPath } from '../boolean/truthTable';
import type { FlipFlop } from './cut';
import { shownPath } from './refusal';

export interface StateBit {
  /** Flip-flop path, `path[i]` for one lane of a wide one: the table column. */
  path: string;
  flipFlop: FlipFlop;
  lane: number;
  /** Board label on the Q net, without `main/`, `[i]` for a lane; null when unlabelled. */
  label: string | null;
  /** What a message or header calls the bit. */
  name: string;
}

export type BitOrder = 'record' | 'label' | 'path';

/** A user label on a net: not the canonical name, a pin alias or a chip's insides. */
export function netLabel(circuit: CompiledCircuit, net: number): string | null {
  const [canonical, ...aliases] = circuit.nets[net]!.paths;
  const labels = aliases.filter((p) => {
    const last = p.slice(p.lastIndexOf('/') + 1);
    return p !== canonical && !p.includes(':') && !last.includes('.') && !/^n\d+$/.test(last);
  });
  const sorted = [...new Set(labels)].map(shownPath).sort(naturalCompare);
  return sorted[0] ?? null;
}

export function stateBitsOf(circuit: CompiledCircuit, flops: readonly FlipFlop[]): StateBit[] {
  return flops.flatMap((ff) => {
    const label = netLabel(circuit, ff.visibleQ);
    return Array.from({ length: ff.width }, (_, lane) => {
      const suffix = ff.width === 1 ? '' : `[${lane}]`;
      return {
        path: `${ff.path}${suffix}`,
        flipFlop: ff,
        lane,
        label: label === null ? null : `${label}${suffix}`,
        name: label === null ? `${ff.name}${suffix}` : `${label}${suffix}`,
      };
    });
  });
}

/**
 * SPEC: MSB-first order of names: a trailing number counts down (S1 before S0, as
 * the course writes a state S1S0), an unnumbered name before its numbered
 * siblings, stems in natural order.
 */
export function compareBitNames(a: string, b: string): number {
  const split = (s: string) => {
    const { base, bit } = parseBitPath(s);
    const m = /^(.*?)(\d+)$/.exec(base);
    return { stem: m ? m[1]! : base, n: m ? Number(m[2]) : -1, lane: bit ?? -1 };
  };
  const x = split(a);
  const y = split(b);
  if (x.stem !== y.stem) return naturalCompare(x.stem, y.stem);
  const countDown = (p: number, q: number) => (p === -1 ? -1 : q === -1 ? 1 : q - p);
  if (x.n !== y.n) return countDown(x.n, y.n);
  if (x.lane !== y.lane) return countDown(x.lane, y.lane);
  return a < b ? -1 : a > b ? 1 : 0;
}

function resolveRecordBit(
  circuit: CompiledCircuit,
  bits: readonly StateBit[],
  recordPath: string,
): StateBit | undefined {
  const { base, bit } = parseBitPath(recordPath);
  for (const candidate of [base, `main/${base}`]) {
    const net = circuit.pathToNet.get(candidate);
    const prim = circuit.pathToPrimitive.get(candidate);
    const hit = bits.find(
      (b) =>
        (b.flipFlop.visibleQ === net || b.flipFlop.q === net || b.flipFlop.prim === prim) &&
        b.lane === (bit ?? 0) &&
        (bit !== undefined || b.flipFlop.width === 1),
    );
    if (hit) return hit;
  }
  return undefined;
}

/** A record's bits as state bits in its order, or null unless each names a distinct state bit. */
export function recordBits(
  circuit: CompiledCircuit,
  bits: readonly StateBit[],
  machine: StateMachine,
): StateBit[] | null {
  const ordered = machine.bits.map((p) => resolveRecordBit(circuit, bits, p));
  if (ordered.length === 0 || ordered.some((b) => b === undefined)) return null;
  if (new Set(ordered).size !== ordered.length) return null;
  return ordered as StateBit[];
}

function recordOrder(
  circuit: CompiledCircuit,
  bits: readonly StateBit[],
  machine: StateMachine,
): StateBit[] | null {
  const ordered = recordBits(circuit, bits, machine);
  return ordered && ordered.length === bits.length ? ordered : null;
}

/**
 * State bits MSB first: by the first record covering them all, else by Q net
 * label, else by flip-flop path. Path is the final tiebreaker, since two groups
 * may each label a net `Q0`.
 */
export function orderStateBits(
  circuit: CompiledCircuit,
  bits: readonly StateBit[],
  machines: readonly StateMachine[] = [],
): { bits: StateBit[]; order: BitOrder; machineId: string | null } {
  for (const machine of machines) {
    const ordered = recordOrder(circuit, bits, machine);
    if (ordered) return { bits: ordered, order: 'record', machineId: machine.id };
  }
  const byPath = (a: StateBit, b: StateBit) => compareBitNames(a.path, b.path);
  const sorted = [...bits].sort((a, b) => {
    if ((a.label === null) !== (b.label === null)) return a.label === null ? 1 : -1;
    if (a.label !== null && b.label !== null) {
      const byLabel = compareBitNames(a.label, b.label);
      if (byLabel !== 0) return byLabel;
    }
    return byPath(a, b);
  });
  const labelled = bits.some((b) => b.label !== null);
  return { bits: sorted, order: labelled ? 'label' : 'path', machineId: null };
}
