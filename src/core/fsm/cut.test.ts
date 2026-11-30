import { describe, expect, it } from 'vitest';
import { compile } from '../model/compile';
import { board, comp, tapWire, wire } from '../model/testFixtures';
import { builtinChipLibrary } from '../parts/packages';
import { findFlipFlops, loopAfterCut } from './cut';
import { analysisOf, circuit, nextTable, refusalOf } from './fsmFixtures';

const builtins = new Map([...builtinChipLibrary()]);

describe('loopAfterCut', () => {
  it('finds only the gates on the cycle, not those hanging off it', () => {
    const c = compile(
      circuit(
        [comp('n1', 'not'), comp('n2', 'not'), comp('g', 'and'), comp('a', 'toggle')],
        ['n1.y-n2.a', 'n2.y-n1.a', 'n2.y-g.a', 'a.y-g.b'],
      ),
      new Map(),
    );
    expect(loopAfterCut(c).map((i) => c.primitives[i]!.path)).toEqual(['main/n1', 'main/n2']);
  });

  it('sees no loop through a flip-flop', () => {
    const c = compile(
      circuit([comp('f', 'dff'), comp('n', 'not')], ['f.q-n.a', 'n.y-f.d']),
      new Map(),
    );
    expect(loopAfterCut(c)).toEqual([]);
  });
});

describe('findFlipFlops', () => {
  it('reads a 74LS74 section through its output stage and names it by pin', () => {
    const c = compile(
      circuit(
        [
          comp('u1', 'chip', undefined, 'U1'),
          comp('clk', 'clock'),
          comp('v', 'vcc'),
          comp('g', 'gnd'),
          comp('l', 'led'),
        ].map((x) => (x.kind === 'chip' ? { ...x, defId: '74LS74' } : x)),
        ['clk.y-u1.1CLK', 'u1./1Q-u1.1D', 'u1.1Q-l.a', 'v.p-u1.VCC', 'g.p-u1.GND', 'g.p-u1.2CLK'],
      ),
      builtins,
    );
    const { used, unused } = findFlipFlops(c, new Set());
    expect(used.map((f) => f.name)).toEqual(['U1.1Q']);
    expect(c.nets[used[0]!.visibleQ]!.paths).toContain('main/U1.1Q');
    expect(unused.map((f) => f.name)).toEqual(['U1.2Q']);
  });
});

describe('findClock through wiring', () => {
  const led = () => comp('l', 'led');

  it('sees a tunnel on CLK as one wire', () => {
    const a = analysisOf(
      circuit(
        [
          comp('clk', 'clock', undefined, 'CLK'),
          comp('t1', 'tunnel', { name: 'CK' }),
          comp('t2', 'tunnel', { name: 'CK' }),
          comp('f', 'dff'),
          led(),
        ],
        ['clk.y-t1.p', 't2.p-f.clk', 'f.qn-f.d', 'f.q-l.a'],
      ),
    );
    expect(a.clock).toBe('main/CLK');
  });

  /** CLK merged onto lane 0 of a bus, GND on lane 1, the flip-flop tapping `lane`. */
  function busClock(lane: number) {
    return board({
      components: [
        comp('clk', 'clock', undefined, 'CLK'),
        comp('g', 'gnd'),
        comp('m', 'merge', { width: 2, splits: '1,1' }),
        comp('o', 'outport', { width: 2 }),
        comp('f', 'dff'),
        led(),
      ],
      wires: [
        wire('w1', ['clk', 'y'], ['m', 'i0']),
        wire('w2', ['g', 'p'], ['m', 'i1']),
        wire('wbus', ['m', 'bus'], ['o', 'a']),
        tapWire('wt', ['f', 'clk'], 'wbus', { hi: lane, lo: lane }),
        wire('w3', ['f', 'qn'], ['f', 'd']),
        wire('w4', ['f', 'q'], ['l', 'a']),
      ],
    });
  }

  it('follows the clock lane through a merge and a bus tap', () => {
    const a = analysisOf(busClock(0));
    expect(a.clock).toBe('main/CLK');
    expect(nextTable(a)).toEqual([['1'], ['0']]);
  });

  it('finds the tied-off lane when the tap takes the other bit', () => {
    expect(refusalOf(busClock(1)).kind).toBe('constantClock');
  });

  it('passes the clock through an SPDT only on the closed throw', () => {
    const spdt = (position: string) =>
      circuit(
        [comp('clk', 'clock'), comp('s', 'spdt', { position }), comp('f', 'dff'), led()],
        ['clk.y-s.c', 's.a-f.clk', 'f.qn-f.d', 'f.q-l.a'],
      );
    expect(analysisOf(spdt('a')).clock).toBe('main/clk');
    expect(refusalOf(spdt('b')).message).toMatch(/is not connected/);
  });
});
