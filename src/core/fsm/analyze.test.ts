import { describe, expect, it } from 'vitest';
import { comp } from '../model/testFixtures';
import { compile } from '../model/compile';
import { analyzeStateMachine } from './analyze';
import { analysisOf, circuit, nextTable, outputColumn, refusalOf } from './fsmFixtures';

const ff = (id: string, params: Record<string, number | boolean> = {}, label?: string) =>
  comp(id, 'dff', params, label);
const clk = () => comp('clk', 'clock', undefined, 'CLK');

/** A T flip-flop: /Q back to D, so it divides the clock by two. */
function toggleFlop() {
  return circuit(
    [clk(), ff('f', { asyncClear: true }), comp('r', 'toggle', undefined, 'R'), comp('l', 'led')],
    ['clk.y-f.clk', 'f.qn-f.d', 'f.q-l.a', 'r.y-f.clr'],
  );
}

describe('analyzeStateMachine: the cut', () => {
  it('drives /Q as NOT of the seeded Q, never independently', () => {
    const a = analysisOf(toggleFlop());
    expect(a.bits.map((b) => b.path)).toEqual(['main/f']);
    expect(a.inputs).toEqual([]);
    expect(a.resetInputs).toEqual(['main/R']);
    expect(nextTable(a)).toEqual([['1'], ['0']]);
    expect(a.reset).toEqual({ code: 0 });
    expect(a.reachable).toEqual([0, 1]);
  });

  it('takes D straight from another flip-flop Q as table logic, not a loop', () => {
    const a = analysisOf(
      circuit(
        [
          clk(),
          ff('f0'),
          ff('f1'),
          comp('a', 'toggle', undefined, 'A'),
          comp('n0', 'netlabel', undefined, 'Q0'),
          comp('n1', 'netlabel', undefined, 'Q1'),
        ],
        ['clk.y-f0.clk', 'clk.y-f1.clk', 'a.y-f0.d', 'f0.q-f1.d', 'f0.q-n0.a', 'f1.q-n1.a'],
      ),
    );
    expect(a.bits.map((b) => b.label)).toEqual(['Q1', 'Q0']);
    expect(a.bitOrder).toBe('label');
    // Q1' = Q0, Q0' = A.
    expect(nextTable(a)).toEqual([
      ['00', '01'],
      ['10', '11'],
      ['00', '01'],
      ['10', '11'],
    ]);
  });

  it('gives one state bit per lane of a wide flip-flop, MSB lane first', () => {
    const a = analysisOf(
      circuit(
        [clk(), ff('w', { width: 2 }), comp('o', 'outport', { width: 2 })],
        ['clk.y-w.clk', 'w.qn-w.d', 'w.q-o.a'],
      ),
    );
    expect(a.bits.map((b) => b.path)).toEqual(['main/w[1]', 'main/w[0]']);
    expect(nextTable(a).map((r) => r[0])).toEqual(['11', '10', '01', '00']);
  });

  it('lists a clocked flip-flop that drives nothing, and skips a tied-off spare', () => {
    const a = analysisOf(
      circuit(
        [
          clk(),
          ff('f'),
          ff('quiet'),
          ff('spare'),
          comp('g', 'gnd'),
          comp('a', 'toggle', undefined, 'A'),
          comp('l', 'led'),
        ],
        [
          'clk.y-f.clk',
          'a.y-f.d',
          'f.q-l.a',
          'clk.y-quiet.clk',
          'a.y-quiet.d',
          'g.p-spare.clk',
          'g.p-spare.d',
        ],
      ),
    );
    expect(a.bits.map((b) => b.path).sort()).toEqual(['main/f', 'main/quiet']);
    expect(a.unusedFlipFlops).toEqual(['main/spare']);
  });

  it('carries an X next state instead of an edge', () => {
    const a = analysisOf(circuit([clk(), ff('f'), comp('l', 'led')], ['clk.y-f.clk', 'f.q-l.a']));
    expect(nextTable(a)).toEqual([['X'], ['X']]);
    expect(a.transitions).toEqual([]);
    expect(a.states.map((s) => s.unknownRows)).toEqual([[0], [0]]);
    expect(a.reset).toEqual({
      code: null,
      reason: 'No flip-flop has a PRE or CLR input, so there is no reset state',
    });
    expect(a.reachable).toEqual([]);
  });

  it('honours a table input that also drives CLR, row by row', () => {
    const a = analysisOf(
      circuit(
        [
          clk(),
          ff('f', { asyncClear: true }),
          comp('a', 'toggle', undefined, 'A'),
          comp('l', 'led'),
        ],
        ['clk.y-f.clk', 'a.y-f.d', 'a.y-f.clr', 'f.q-l.a'],
      ),
    );
    expect(a.inputs).toEqual(['main/A']);
    expect(a.resetInputs).toEqual([]);
    expect(nextTable(a)).toEqual([
      ['0', '1'],
      ['0', '1'],
    ]);
  });
});

describe('analyzeStateMachine: outputs', () => {
  it('calls an output of Q alone Moore and one reading an input Mealy', () => {
    const a = analysisOf(
      circuit(
        [
          clk(),
          ff('f'),
          comp('a', 'toggle', undefined, 'A'),
          comp('g', 'and'),
          comp('moore', 'led', undefined, 'M'),
          comp('mealy', 'led', undefined, 'Y'),
        ],
        ['clk.y-f.clk', 'a.y-f.d', 'f.q-moore.a', 'f.q-g.a', 'a.y-g.b', 'g.y-mealy.a'],
      ),
    );
    expect(a.outputs).toEqual(['main/M', 'main/Y']);
    expect(a.outputKinds).toEqual(['moore', 'mealy']);
    expect(outputColumn(a, 1)).toEqual([
      ['0', '0'],
      ['0', '1'],
    ]);
  });
});

describe('analyzeStateMachine: refusals', () => {
  const cases: [string, ReturnType<typeof circuit>, string, RegExp][] = [
    [
      'a latch',
      circuit([clk(), ff('f'), comp('lt', 'dlatch'), comp('l', 'led')], ['clk.y-f.clk', 'f.q-l.a']),
      'unsupportedPart',
      /^lt is a latch: analyse one flip-flop at a time/,
    ],
    [
      'a counter',
      circuit([clk(), comp('c', 'counter')], ['clk.y-c.clk']),
      'unsupportedPart',
      /^c is a counter: .*74LS74s$/,
    ],
    [
      'no flip-flop',
      circuit([comp('a', 'toggle'), comp('l', 'led')], ['a.y-l.a']),
      'noFlipFlops',
      /no flip-flop/,
    ],
    [
      'two clocks',
      circuit(
        [clk(), comp('clk2', 'clock'), ff('f'), ff('g'), comp('l', 'led'), comp('m', 'led')],
        ['clk.y-f.clk', 'clk2.y-g.clk', 'f.qn-f.d', 'g.qn-g.d', 'f.q-l.a', 'g.q-m.a'],
      ),
      'multipleClocks',
      /^f and g are clocked from different nets/,
    ],
    [
      'a gated clock',
      circuit(
        [clk(), comp('n', 'not'), ff('f'), comp('l', 'led')],
        ['clk.y-n.a', 'n.y-f.clk', 'f.qn-f.d', 'f.q-l.a'],
      ),
      'clockThroughGate',
      /^The clock of f passes through n/,
    ],
    [
      'a ripple clock',
      circuit(
        [clk(), ff('f'), ff('g'), comp('l', 'led')],
        ['clk.y-f.clk', 'f.qn-f.d', 'f.q-g.clk', 'g.qn-g.d', 'g.q-l.a'],
      ),
      'rippleClock',
      /^g is clocked by f/,
    ],
    [
      'a constant clock',
      circuit([comp('v', 'vcc'), ff('f'), comp('l', 'led')], ['v.p-f.clk', 'f.qn-f.d', 'f.q-l.a']),
      'constantClock',
      /^The CLK of f is tied to a constant/,
    ],
    [
      'a clock into logic',
      circuit(
        [clk(), ff('f'), comp('g', 'and'), comp('l', 'led')],
        ['clk.y-f.clk', 'f.qn-f.d', 'clk.y-g.a', 'f.q-g.b', 'g.y-l.a'],
      ),
      'clockFeedsLogic',
      /^The clock also feeds g/,
    ],
    [
      'CLR from a flip-flop',
      circuit(
        [clk(), ff('f', { asyncClear: true }), comp('n', 'not'), comp('l', 'led')],
        ['clk.y-f.clk', 'f.qn-f.d', 'f.q-n.a', 'n.y-f.clr', 'f.q-l.a'],
      ),
      'asyncFromState',
      /^PRE or CLR of f is driven from a flip-flop output/,
    ],
    [
      'a loop left after the cut',
      circuit(
        [clk(), ff('f'), comp('n1', 'not'), comp('n2', 'not'), comp('l', 'led')],
        ['clk.y-f.clk', 'n1.y-n2.a', 'n2.y-n1.a', 'n2.y-f.d', 'f.q-l.a'],
      ),
      'combinationalLoop',
      /through n1, n2$/,
    ],
    [
      'a bidirectional pin',
      circuit(
        [clk(), ff('f'), comp('t', 'transceiver'), comp('l', 'led')],
        ['clk.y-f.clk', 'f.q-l.a'],
      ),
      'bidirectional',
      /^t has a bidirectional pin/,
    ],
    [
      'too many variables',
      circuit(
        [
          clk(),
          ff('w', { width: 5 }),
          comp('din', 'inport', { width: 4 }),
          comp('o', 'outport', { width: 5 }),
          comp('o2', 'outport', { width: 4 }),
        ],
        ['clk.y-w.clk', 'w.qn-w.d', 'w.q-o.a', 'din.y-o2.a'],
      ),
      'tooManyVariables',
      /9 variables: the analysis handles up to 8$/,
    ],
  ];
  for (const [what, b, kind, message] of cases)
    it(`refuses ${what}`, () => {
      const r = refusalOf(b);
      expect(r.kind).toBe(kind);
      expect(r.message).toMatch(message);
      expect(r.message).not.toMatch(/—/);
    });

  it('takes the same terminals buildTruthTable takes', () => {
    const b = toggleFlop();
    const r = analyzeStateMachine(compile(b, new Map()), ['main/R'], ['main/l']);
    expect(r.ok).toBe(true);
  });
});
