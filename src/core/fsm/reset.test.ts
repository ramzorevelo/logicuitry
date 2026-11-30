import { describe, expect, it } from 'vitest';
import { comp } from '../model/testFixtures';
import type { Component } from '../model/types';
import { analysisOf, circuit, nextTable } from './fsmFixtures';

/** Two T flip-flops f1 (MSB) and f0 on CLK, plus the given reset wiring. */
function pair(params: [object, object], parts: Component[], links: string[]) {
  return circuit(
    [
      comp('clk', 'clock'),
      comp('f1', 'dff', params[0] as Record<string, boolean>),
      comp('f0', 'dff', params[1] as Record<string, boolean>),
      comp('l1', 'led', undefined, 'B1'),
      comp('l0', 'led', undefined, 'B0'),
      comp('n1', 'netlabel', undefined, 'Q1'),
      comp('n0', 'netlabel', undefined, 'Q0'),
      ...parts,
    ],
    [
      'clk.y-f1.clk',
      'clk.y-f0.clk',
      'f1.qn-f1.d',
      'f0.qn-f0.d',
      'f1.q-l1.a',
      'f0.q-l0.a',
      'f1.q-n1.a',
      'f0.q-n0.a',
      ...links,
    ],
  );
}

const both = { asyncSet: true, asyncClear: true };

describe('reset state', () => {
  it('reads an active-high reset through an inverter: PRE on one, CLR on the other', () => {
    const a = analysisOf(
      pair(
        [both, both],
        [comp('r', 'toggle', undefined, 'RESET'), comp('inv', 'not'), comp('v', 'vcc')],
        ['r.y-inv.a', 'inv.y-f1.pre', 'inv.y-f0.clr', 'v.p-f1.clr', 'v.p-f0.pre'],
      ),
    );
    expect(a.resetInputs).toEqual(['main/RESET']);
    expect(a.inputs).toEqual([]);
    expect(a.reset).toEqual({ code: 0b10 });
    // Released (RESET at 0), both bits toggle every edge.
    expect(nextTable(a).map((r) => r[0])).toEqual(['11', '10', '01', '00']);
    expect(a.reachable).toEqual([1, 2]);
    expect(a.states.map((s) => s.reachable)).toEqual([false, true, true, false]);
  });

  it('has none when one flip-flop has no async input, and says which', () => {
    const a = analysisOf(
      pair([{ asyncClear: true }, {}], [comp('r', 'toggle', undefined, '/RST')], ['r.y-f1.clr']),
    );
    expect(a.reset).toEqual({
      code: null,
      reason: 'Q0 has no PRE or CLR input, so there is no reset state',
    });
    expect(a.reachable).toEqual([]);
  });

  it('has none when reset asserts PRE and CLR together', () => {
    const a = analysisOf(
      pair(
        [both, both],
        [comp('r', 'toggle', undefined, '/RST')],
        ['r.y-f1.pre', 'r.y-f1.clr', 'r.y-f0.clr', 'r.y-f0.pre'],
      ),
    );
    expect(a.reset.code).toBeNull();
    expect('reason' in a.reset && a.reset.reason).toMatch(/PRE and CLR together on Q1/);
  });

  it('has none when the logic in front of CLR hides the active level', () => {
    const a = analysisOf(
      pair(
        [{ asyncClear: true }, { asyncClear: true }],
        [
          comp('r1', 'toggle', undefined, 'R1'),
          comp('r2', 'toggle', undefined, 'R2'),
          comp('x', 'xor'),
        ],
        ['r1.y-x.a', 'r2.y-x.b', 'x.y-f1.clr', 'x.y-f0.clr'],
      ),
    );
    expect(a.resetInputs).toEqual(['main/R1', 'main/R2']);
    expect('reason' in a.reset && a.reset.reason).toMatch(/cannot be told/);
  });

  it('has none when no input drives only PRE and CLR', () => {
    const a = analysisOf(
      pair(
        [{ asyncClear: true }, { asyncClear: true }],
        [comp('v', 'vcc')],
        ['v.p-f1.clr', 'v.p-f0.clr'],
      ),
    );
    expect(a.reset).toEqual({
      code: null,
      reason: 'No input drives only PRE and CLR, so there is no reset state',
    });
  });

  it('ignores an LED watching the reset line', () => {
    const a = analysisOf(
      pair(
        [{ asyncClear: true }, { asyncClear: true }],
        [comp('r', 'toggle', undefined, '/RST'), comp('l', 'led', undefined, 'SEEN')],
        ['r.y-f1.clr', 'r.y-f0.clr', 'r.y-l.a'],
      ),
    );
    expect(a.resetInputs).toEqual(['main//RST']);
    expect(a.reset).toEqual({ code: 0 });
  });
});
