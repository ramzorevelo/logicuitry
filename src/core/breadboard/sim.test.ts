import { describe, expect, it } from 'vitest';
import { compile } from '../model/compile';
import { lowerCircuit, lowerLibrary } from '../gates/lower';
import { builtinChipLibrary } from '../parts/packages';
import { idealDelay } from '../sim/delay';
import { Simulator } from '../sim/kernel';
import { toString } from '../value/busValue';
import { edit, h, halfAdder, jumper } from './halfAdder.fixture';
import { bbNetlists } from './netlist';
import { buildSimBoard, compileBreadboard } from './sim';
import type { BbPart, Breadboard, Hole } from './types';

function run(doc: Breadboard) {
  const sim = buildSimBoard(doc);
  const kernel = new Simulator(compileBreadboard(sim), idealDelay);
  kernel.powerOn();
  const read = (hole: Hole) => {
    const path = sim.netPaths[bbNetlists(doc).checklist.netOf(hole)!];
    return path ? toString(kernel.netValueByPath(path), 1) : 'Z';
  };
  const flip = (part: string, value: number) => {
    kernel.setToggleValue(sim.sources.get(part)!, value);
    kernel.settle();
  };
  const press = (part: string, on: boolean) => {
    kernel.setButtonPressed(sim.sources.get(part)!, on);
    kernel.settle();
  };
  return { sim, kernel, read, flip, press };
}

const SUM = h(5, 'e');
const CARRY = h(15, 'e');
const A = h(3, 'e');

describe('breadboard sim', () => {
  it('runs the half adder through its truth table', () => {
    const { read, flip } = run(halfAdder());
    const rows = [
      [0, 0, '0', '0'],
      [1, 0, '1', '0'],
      [0, 1, '1', '0'],
      [1, 1, '0', '1'],
    ] as const;
    for (const [a, b, sum, carry] of rows) {
      flip('SW1', a);
      flip('SW2', b);
      expect([read(SUM), read(CARRY)]).toEqual([sum, carry]);
    }
  });

  it('reads LEDs from both legs', () => {
    const { sim, kernel, flip } = run(halfAdder());
    flip('SW1', 1);
    const d1 = sim.leds.get('D1')!;
    expect(toString(kernel.netValueByPath(d1.anode!), 1)).toBe('1');
    expect(toString(kernel.netValueByPath(d1.cathode!), 1)).toBe('0');
  });

  it('uses the built-in package defs', () => {
    const { sim } = run(halfAdder());
    const u1 = sim.board.components.find((c) => c.id === 'U1')!;
    expect(u1).toMatchObject({ kind: 'chip', defId: '74LS86' });
  });

  it('floats the outputs of a chip with no VCC', () => {
    const { read, flip } = run(
      edit(halfAdder(), { jumpers: (js) => js.filter((j) => j.id !== 'j1') }),
    );
    flip('SW1', 1);
    expect(read(SUM)).toBe('Z');
    expect(read(CARRY)).toBe('0');
  });

  it('shows X for a reversed chip next to a correct one, where the schematic compile refuses', () => {
    const reversed = edit(halfAdder(), {
      parts: (ps) =>
        ps.map((p) =>
          p.id === 'U1' && p.kind === 'dip' ? { ...p, seat: { ...p.seat!, rot: 180 } } : p,
        ),
    });
    const sim = buildSimBoard(reversed);
    expect(() => compile(lowerCircuit(sim.board), lowerLibrary(builtinChipLibrary()))).toThrow(
      /conflicting pull-up and pull-down/,
    );
    const { read, flip } = run(reversed);
    flip('SW1', 1);
    flip('SW2', 1);
    expect(read(A)).toBe('X');
    expect(read(CARRY)).toBe('X');
  });

  it('shows X for an output shorted to a rail while it disagrees', () => {
    const shorted = edit(halfAdder(), {
      jumpers: (js) => [...js, jumper('jx', h(15, 'a'), h(15, 'B+'))],
    });
    const { read, flip } = run(shorted);
    flip('SW1', 1);
    flip('SW2', 1);
    expect(read(CARRY)).toBe('1');
    flip('SW2', 0);
    expect(read(CARRY)).toBe('X');
  });

  it('pulls a strip through a resistor to a rail, and shows X for a pull each way', () => {
    const r = (id: string, a: Hole, b: Hole): BbPart => ({
      id,
      kind: 'resistor',
      ohms: 10_000,
      legs: [a, b],
    });
    const up = edit(halfAdder(), { parts: (ps) => [...ps, r('R3', h(1, 'a'), h(1, 'B+'))] });
    expect(run(up).read(h(1, 'c'))).toBe('1');
    const both = edit(up, { parts: (ps) => [...ps, r('R4', h(1, 'b'), h(2, 'B-'))] });
    expect(run(both).read(h(1, 'c'))).toBe('X');
  });

  it('gates a button rail leg onto its other leg, floating when released without a pull', () => {
    const button: BbPart = { id: 'BT1', kind: 'button', legs: [h(1, 'B+'), h(1, 'a')] };
    const bare = edit(halfAdder(), { parts: (ps) => [...ps, button] });
    const b = run(bare);
    expect(b.read(h(1, 'c'))).toBe('Z');
    b.press('BT1', true);
    expect(b.read(h(1, 'c'))).toBe('1');

    const pulled = edit(bare, {
      parts: (ps) => [
        ...ps,
        { id: 'R3', kind: 'resistor', ohms: 10_000, legs: [h(1, 'b'), h(2, 'B-')] },
      ],
    });
    const p = run(pulled);
    expect(p.read(h(1, 'c'))).toBe('0');
    p.press('BT1', true);
    expect(p.read(h(1, 'c'))).toBe('1');
    p.press('BT1', false);
    expect(p.read(h(1, 'c'))).toBe('0');
  });

  it('gates leg 1 onto leg 2 when neither leg is on a rail', () => {
    const button: BbPart = { id: 'BT1', kind: 'button', legs: [h(5, 'a'), h(1, 'a')] };
    const b = run(edit(halfAdder(), { parts: (ps) => [...ps, button] }));
    b.flip('SW1', 1);
    b.press('BT1', true);
    expect(b.read(h(1, 'c'))).toBe('1');
  });

  it('builds the same board every time', () => {
    expect(JSON.stringify(buildSimBoard(halfAdder()).board)).toBe(
      JSON.stringify(buildSimBoard(halfAdder()).board),
    );
  });
});
