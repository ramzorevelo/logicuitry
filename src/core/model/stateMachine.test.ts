import { describe, expect, it } from 'vitest';
import { reconcileStateMachines } from './stateMachine';
import type { Circuit, Component, Group, StateMachine } from './types';

const link = {
  machineId: 'm',
  machineName: 'M',
  hash: 'h',
  options: { build: 'gates', logic: 'sop', clock: 'source' },
} as const;
const linked = (id: string, name: string): Group => ({
  id,
  name,
  fsm: { ...link, options: { ...link.options } },
});
const part = (id: string, label: string, group?: string, kind = 'dff'): Component =>
  ({ id, kind, label, pos: { x: 0, y: 0 }, ...(group ? { group } : {}) }) as Component;
const circuit = (components: Component[], groups: Group[] = []): Circuit => ({
  components,
  wires: [],
  junctions: [],
  groups,
});
const record = (id: string, name: string, bits: string[]): StateMachine => ({
  id,
  name,
  bits,
  states: [
    { name: 'A', code: 0 },
    { name: 'B', code: 1 },
  ],
});

/** A generated group: a primitive flip-flop and a 74LS74 package. */
const lights = (name: string, ff = 'Q1') =>
  circuit([part('f', ff, 'g1'), part('u', 'U1', 'g1', 'chip')], [linked('g1', name)]);

describe('reconcileStateMachines', () => {
  it('a group rename moves its bit paths and renames its own record', () => {
    const r = record('g1', 'Lights', ['main/Lights/Q1', 'main/Lights/U1.1Q']);
    expect(reconcileStateMachines([r], lights('Lights'), lights('Road'))).toEqual([
      record('g1', 'Road', ['main/Road/Q1', 'main/Road/U1.1Q']),
    ]);
  });

  it('a relabelled flip-flop takes its bit along, pin and lane kept', () => {
    const r = record('m', 'M', ['main/Lights/Q1', 'main/Lights/Q1[2]', 'main/Lights/U1.1Q']);
    const out = reconcileStateMachines([r], lights('Lights'), lights('Lights', 'A'))!;
    expect(out[0]!.bits).toEqual(['main/Lights/A', 'main/Lights/A[2]', 'main/Lights/U1.1Q']);
  });

  it('a part moved out of its group takes its bit along', () => {
    const before = circuit([part('f', 'Q1', 'g1'), part('k', 'K', 'g1')], [linked('g1', 'L')]);
    const after = circuit([part('f', 'Q1'), part('k', 'K', 'g1')], [linked('g1', 'L')]);
    const out = reconcileStateMachines([record('count', 'C', ['main/L/Q1'])], before, after)!;
    expect(out[0]!.bits).toEqual(['main/Q1']);
  });

  it('keeps a hand-written record name but still moves its paths', () => {
    const out = reconcileStateMachines(
      [record('count', 'Counter', ['main/Lights/Q1'])],
      lights('Lights'),
      lights('Road'),
    )!;
    expect(out[0]!.name).toBe('Counter');
    expect(out[0]!.bits).toEqual(['main/Road/Q1']);
  });

  it('rewrites each path once when two groups swap names', () => {
    const two = (a: string, b: string) =>
      circuit([part('f', 'Q1', 'g1'), part('h', 'Q1', 'g2')], [linked('g1', a), linked('g2', b)]);
    const out = reconcileStateMachines(
      [record('m', 'M', ['main/A/Q1', 'main/B/Q1'])],
      two('A', 'B'),
      two('B', 'A'),
    )!;
    expect(out[0]!.bits).toEqual(['main/B/Q1', 'main/A/Q1']);
  });

  it('an emptied or removed generated group drops its own record and nothing else', () => {
    const keep = record('count', 'Counter', ['main/X']);
    const own = record('g1', 'L', ['main/L/Q1']);
    const emptied = circuit([], [linked('g1', 'L')]);
    expect(reconcileStateMachines([own, keep], lights('L'), emptied)).toEqual([keep]);
    expect(reconcileStateMachines([own], lights('L'), circuit([]))).toBeUndefined();
  });

  it('leaves a record alone when an unlinked group of the same id goes', () => {
    const rs = [record('g1', 'L', ['main/X'])];
    const plain = circuit([part('f', 'Q1', 'g1')], [{ id: 'g1', name: 'L' }]);
    expect(reconcileStateMachines(rs, plain, circuit([part('f', 'Q1')]))).toEqual(rs);
  });

  it('returns the records unchanged when nothing moved', () => {
    const rs = [record('g1', 'L', ['main/L/Q1'])];
    expect(reconcileStateMachines(rs, lights('L'), lights('L'))).toEqual(rs);
    expect(reconcileStateMachines(undefined, circuit([]), circuit([]))).toBeUndefined();
  });
});
