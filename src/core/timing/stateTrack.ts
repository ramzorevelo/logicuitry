import * as bv from '../value/busValue';
import type { CompiledCircuit } from '../model/compile';
import type { StateMachine } from '../model/types';
import type { NetChangeRecord } from '../sim/kernel';

export const STATE_TRACK_KIND = 'fsm';
const STATE_TRACK_PREFIX = 'fsm:';

/** Cannot collide with a component path (`main/...`) or a lane row (`...#n`). */
export const stateTrackPath = (machineId: string): string => `${STATE_TRACK_PREFIX}${machineId}`;

export const isStateTrackPath = (path: string): boolean => path.startsWith(STATE_TRACK_PREFIX);

interface BitSource {
  net: number;
  /** Lane of a wide net, 0 for a 1-bit net. */
  lane: number;
}

/** `main/ff.q` or `main/bus[3]`; undefined when the path no longer names a net. */
function resolveBit(circuit: CompiledCircuit, path: string): BitSource | undefined {
  const m = /^(.*)\[(\d+)\]$/.exec(path);
  const base = m ? m[1]! : path;
  const lane = m ? Number(m[2]) : 0;
  let net = circuit.pathToNet.get(base);
  if (net === undefined) {
    const prim = circuit.pathToPrimitive.get(base);
    if (prim !== undefined) net = circuit.primitives[prim]!.outputs[0];
  }
  if (net === undefined) return undefined;
  // A bare path to a wide net is ambiguous: only `path[i]` picks a lane.
  const width = circuit.nets[net]!.width;
  if (m ? lane >= width : width > 1) return undefined;
  return { net, lane };
}

/** bits[0] is the MSB; an unresolved bit stays X for the whole run. */
export function stateBitSamples(
  machine: StateMachine,
  circuit: CompiledCircuit,
  records: readonly NetChangeRecord[],
): { times: number[]; values: bv.BusValue[] } {
  const n = machine.bits.length;
  const sources = machine.bits.map((p) => resolveBit(circuit, p));
  const bitsOfNet = new Map<number, number[]>();
  sources.forEach((src, i) => {
    if (!src) return;
    const list = bitsOfNet.get(src.net) ?? [];
    list.push(i);
    bitsOfNet.set(src.net, list);
  });

  // Per bit position (code bit n-1-i): 0, 1, 2 = X, 3 = Z.
  const bit: number[] = Array.from({ length: n }, () => 2);
  const times: number[] = [];
  const values: bv.BusValue[] = [];
  for (const r of records) {
    const touched = bitsOfNet.get(r.net);
    if (!touched) continue;
    for (const i of touched) {
      const lane = sources[i]!.lane;
      const one = bv.slice(r.value, lane, 1);
      bit[i] = one.z ? 3 : one.x ? 2 : one.v ? 1 : 0;
    }
    let v = 0;
    let x = 0;
    let z = 0;
    bit.forEach((s, i) => {
      const mask = 1 << (n - 1 - i);
      if (s === 1) v |= mask;
      else if (s === 2) x |= mask;
      else if (s === 3) z |= mask;
    });
    const value = bv.norm({ v, x, z }, n);
    if (times.length && times[times.length - 1] === r.time) values[values.length - 1] = value;
    else {
      times.push(r.time);
      values.push(value);
    }
  }
  return { times, values };
}

/** Name of a known code, else its bits MSB first with `?` for an X or Z bit. */
export function stateLabeler(
  machine: StateMachine,
): (value: bv.BusValue, width: number) => { label: string; mixed: boolean } {
  return (value, width) => {
    const unknown = (value.x | value.z) !== 0;
    if (!unknown) {
      const named = machine.states.find((s) => s.code === value.v);
      if (named) return { label: named.name, mixed: false };
    }
    let label = '';
    for (let i = width - 1; i >= 0; i--) {
      const bit = 1 << i;
      label += (value.x | value.z) & bit ? '?' : value.v & bit ? '1' : '0';
    }
    return { label, mixed: unknown };
  };
}
