import { describe, expect, it } from 'vitest';
import { blockingReason, machineChecks } from './check';
import { encodeStates, seedCustomCodes } from './encode';
import { machineEquations } from './equations';
import { snailMachine, trafficLightMachine } from './examples';
import { outputsNow, stepMachine } from './step';
import { outputTable, stateTable } from './table';
import type { Machine } from './types';

const withArrow = (m: Machine, id: string, cond: string): Machine => ({
  ...m,
  arrows: m.arrows.map((a) => (a.id === id ? { ...a, cond } : a)),
});

describe('checks', () => {
  it('pass for both textbook machines', () => {
    expect(machineChecks(trafficLightMachine())).toEqual([]);
    expect(machineChecks(snailMachine())).toEqual([]);
  });

  it('name the state and the input combination, in input order', () => {
    const overlap = machineChecks(withArrow(trafficLightMachine(), 'a4', 'TA'));
    expect(overlap.map((c) => c.text)).toEqual([
      'S2: no arrow when TA=0 TB=0',
      'S2: S2 and S3 both match when TA=1 TB=1',
    ]);
    expect(blockingReason(overlap)).toBe('Fix the Checks first: S2: no arrow when TA=0 TB=0');
  });

  it('flag a condition that does not parse, and states it cuts off', () => {
    const m = withArrow(trafficLightMachine(), 'a2', 'TC');
    const kinds = machineChecks(m).map((c) => c.kind);
    expect(kinds).toContain('parse');
    expect(kinds).toContain('missing');
    expect(kinds).toContain('unreachable');
  });
});

describe('stepping', () => {
  it('walks the traffic light S0, S1, S2, then holds S2 while TB', () => {
    const m = trafficLightMachine();
    const go = (s: string, TA: 0 | 1, TB: 0 | 1) => {
      const r = stepMachine(m, s, { TA, TB });
      if (!r.ok) throw new Error(r.reason);
      return r.next;
    };
    expect(go('s0', 1, 0)).toBe('s0');
    expect(go('s0', 0, 0)).toBe('s1');
    expect(go('s1', 0, 0)).toBe('s2');
    expect(go('s2', 0, 1)).toBe('s2');
    expect(go('s2', 0, 0)).toBe('s3');
    expect(go('s3', 1, 1)).toBe('s0');
  });

  it('gives Mealy outputs from the inputs before the edge', () => {
    const m = snailMachine();
    expect(outputsNow(m, 's1', { A: 1 })).toEqual({ Y: '1' });
    expect(outputsNow(m, 's1', { A: 0 })).toEqual({ Y: '0' });
    expect(outputsNow(trafficLightMachine(), 's2', { TA: 0, TB: 0 })).toEqual({
      LA: '10',
      LB: '00',
    });
  });

  it('refuses an edge with no arrow and keeps the state', () => {
    const m = withArrow(trafficLightMachine(), 'a4', 'TA');
    expect(stepMachine(m, 's2', { TA: 0, TB: 0 })).toEqual({
      ok: false,
      reason: 'S2 has no arrow for TA=0 TB=0.',
    });
    expect(stepMachine(m, 's2', { TA: 1, TB: 1 })).toMatchObject({ ok: false });
  });
});

describe('encodings', () => {
  it('assigns binary, Gray and one-hot codes in state order', () => {
    const m = trafficLightMachine();
    const codes = (kind: Machine['encoding']['kind']) => {
      const e = encodeStates({ ...m, encoding: { kind } });
      if (!e.ok) throw new Error(e.errors.join());
      return [...e.codes.values()];
    };
    expect(codes('binary')).toEqual(['00', '01', '10', '11']);
    expect(codes('gray')).toEqual(['00', '01', '11', '10']);
    expect(codes('onehot')).toEqual(['0001', '0010', '0100', '1000']);
  });

  it('checks custom codes for gaps, widths and clashes', () => {
    const m = trafficLightMachine();
    const custom = (codes: Record<string, string>) =>
      encodeStates({ ...m, encoding: { kind: 'custom', codes } });
    expect(custom({ s0: '00', s1: '01', s2: '11', s3: '10' }).ok).toBe(true);
    expect(custom({ s0: '00', s1: '01', s2: '11' })).toEqual({
      ok: false,
      errors: ['S3 has no code'],
    });
    expect(custom({ s0: '0', s1: '1', s2: '0', s3: '1' })).toMatchObject({ ok: false });
    expect(custom({ s0: '00', s1: '00', s2: '11', s3: '10' })).toEqual({
      ok: false,
      errors: ['S0 and S1 share the code 00'],
    });
    expect(seedCustomCodes({ ...m, encoding: { kind: 'gray' } })).toEqual({
      s0: '00',
      s1: '01',
      s2: '11',
      s3: '10',
    });
  });
});

describe('state tables', () => {
  it('compacts the traffic light to the textbook rows', () => {
    const rows = stateTable(trafficLightMachine(), { compact: true });
    const text = rows.map(
      (r) => `${r.stateId} ${r.inputs} ${r.next.kind === 'state' ? r.next.id : r.next.kind}`,
    );
    expect(text).toEqual(['s0 0X s1', 's0 1X s0', 's1 XX s2', 's2 X0 s3', 's2 X1 s2', 's3 XX s0']);
  });

  it('covers exactly the full rows when compacted', () => {
    for (const m of [trafficLightMachine(), snailMachine()]) {
      const full = stateTable(m);
      const compact = stateTable(m, { compact: true });
      const expand = (pattern: string): string[] =>
        pattern.includes('X')
          ? [...expand(pattern.replace('X', '0')), ...expand(pattern.replace('X', '1'))]
          : [pattern];
      const fromCompact = compact
        .flatMap((r) =>
          expand(r.inputs).map((i) => JSON.stringify([r.stateId, i, r.next, r.outputs])),
        )
        .sort();
      const fromFull = full
        .map((r) => JSON.stringify([r.stateId, r.inputs, r.next, r.outputs]))
        .sort();
      expect(fromCompact).toEqual(fromFull);
    }
  });

  it("adds unused codes as don't-care rows", () => {
    const m = { ...trafficLightMachine(), states: trafficLightMachine().states.slice(0, 3) };
    const rows = stateTable(m, { compact: true, unusedCodes: true });
    expect(rows.at(-1)).toMatchObject({
      stateId: null,
      code: '11',
      inputs: 'XX',
      next: { kind: 'dc' },
    });
  });

  it('lists Moore outputs per state', () => {
    expect(
      outputTable(trafficLightMachine()).map((r) => `${r.code} ${r.outputs.join(' ')}`),
    ).toEqual(['00 00 10', '01 01 10', '10 10 00', '11 10 01']);
  });
});

describe('equations', () => {
  const texts = (m: Machine) => {
    const e = machineEquations(m);
    if (!e.ok) throw new Error(e.reason);
    return [...e.next, ...e.outputs].map((q) => `${q.lhs} = ${q.text}`);
  };

  it('give the textbook traffic-light equations in binary', () => {
    const got = texts(trafficLightMachine());
    expect(got[1]).toBe("D0 = Q1'Q0'TA' + Q1Q0'TB'");
    expect(got.slice(2)).toEqual(['LA1 = Q1', "LA0 = Q1'Q0", "LB1 = Q1'", 'LB0 = Q1Q0']);
    // D1 = Q1 XOR Q0 as a two-level cover.
    expect(got[0]).toBe("D1 = Q1'Q0 + Q1Q0'");
  });

  it('read one-hot equations off the arrows', () => {
    expect(texts({ ...trafficLightMachine(), encoding: { kind: 'onehot' } })).toEqual([
      "D3 = Q2TB'",
      'D2 = Q1 + Q2TB',
      "D1 = Q0TA'",
      'D0 = Q0TA + Q3',
      'LA1 = Q2 + Q3',
      'LA0 = Q1',
      'LB1 = Q0 + Q1',
      'LB0 = Q3',
    ]);
  });

  it('give the snail its Mealy equations', () => {
    expect(texts(snailMachine())).toEqual(["D0 = A'", 'Y = Q0A']);
  });

  it('wait for the checks, and for the variable cap', () => {
    expect(machineEquations(withArrow(trafficLightMachine(), 'a4', 'TA'))).toMatchObject({
      ok: false,
    });
    const wide: Machine = {
      ...trafficLightMachine(),
      inputs: ['TA', 'TB', 'A', 'B', 'C', 'D', 'E'],
    };
    const r = machineEquations({ ...wide, encoding: { kind: 'binary' } });
    expect(r).toMatchObject({ ok: false });
    if (!r.ok) expect(r.reason).toMatch(/9 variables/);
  });
});

describe('scale guards', () => {
  it('skips unused-code rows a 16-bit custom code would explode into', () => {
    const big: Machine = {
      ...trafficLightMachine(),
      states: Array.from({ length: 16 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, x: 0, y: 0 })),
      arrows: [],
      encoding: {
        kind: 'custom',
        codes: Object.fromEntries(
          Array.from({ length: 16 }, (_, i) => [`s${i}`, (1 << i).toString(2).padStart(16, '0')]),
        ),
      },
    };
    const rows = stateTable(big, { compact: true, unusedCodes: true });
    expect(rows.every((r) => r.stateId !== null)).toBe(true);
    expect(machineChecks(big).some((c) => c.kind === 'limit')).toBe(true);
  });
});
