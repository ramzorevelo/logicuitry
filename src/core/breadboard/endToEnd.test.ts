import { describe, expect, it } from 'vitest';
import { board, comp, wire } from '../model/testFixtures';
import { builtinChipLibrary } from '../parts/packages';
import { idealDelay } from '../sim/delay';
import { Simulator } from '../sim/kernel';
import { toString } from '../value/busValue';
import { holeKey, stripHoles, stripOf } from './geometry';
import { h, jumper } from './halfAdder.fixture';
import { bbLeads, netsChecklist } from './netlist';
import { occupancy } from './placement';
import { buildSimBoard, compileBreadboard } from './sim';
import type { BbPart, Breadboard, Hole, Jumper } from './types';
import { newBreadboard } from './update';

const lib = builtinChipLibrary();

const schematic = () =>
  board({
    components: [
      comp('sa', 'toggle', undefined, 'A'),
      comp('sb', 'toggle', undefined, 'B'),
      comp('g1', 'xor'),
      comp('g2', 'and'),
      comp('led1', 'led', { color: 'green' }, 'SUM'),
      comp('led2', 'led', undefined, 'CARRY'),
    ],
    wires: [
      wire('w1', ['sa', 'y'], ['g1', 'a']),
      wire('w2', ['sa', 'y'], ['g2', 'a']),
      wire('w3', ['sb', 'y'], ['g1', 'b']),
      wire('w4', ['sb', 'y'], ['g2', 'b']),
      wire('w5', ['g1', 'y'], ['led1', 'a']),
      wire('w6', ['g2', 'y'], ['led2', 'a']),
    ],
  });

const SEATS: Record<string, (p: BbPart) => BbPart> = {
  U1: (p) => ({ ...p, seat: { board: 'B1', col: 3, rows: ['f', 'e'], rot: 0 } }) as BbPart,
  U2: (p) => ({ ...p, seat: { board: 'B1', col: 13, rows: ['f', 'e'], rot: 0 } }) as BbPart,
  S1: (p) => ({ ...p, seat: { board: 'B1', col: 22, row: 'h', rot: 0 } }) as BbPart,
  S2: (p) => ({ ...p, seat: { board: 'B1', col: 26, row: 'h', rot: 0 } }) as BbPart,
  D1: (p) => ({ ...p, legs: [h(23, 'c'), h(24, 'c')] }) as BbPart,
  D2: (p) => ({ ...p, legs: [h(25, 'c'), h(26, 'c')] }) as BbPart,
};

/** Seats every part, then wires exactly what the snapshot nets list, one jumper per extra endpoint. */
function wired(): Breadboard {
  const tray = newBreadboard(schematic(), lib, 'half-adder.lcirb');
  const seated: Breadboard = { ...tray, parts: tray.parts.map((p) => SEATS[p.id]!(p)) };
  const b = seated.boards[0]!;
  const taken = new Set(occupancy(seated).keys());
  const freeIn = (hole: Hole): Hole => {
    const spot = stripHoles(b, stripOf(hole, b)).find((x) => !taken.has(holeKey(x)))!;
    taken.add(holeKey(spot));
    return spot;
  };
  const leadHole = new Map(bbLeads(seated).map((l) => [`${l.part.id}.${l.pin}`, l.hole]));
  const jumpers: Jumper[] = [];
  let railCol = 1;
  for (const net of seated.snapshot.nets) {
    const holes = net.endpoints.map((e) => leadHole.get(`${e.part}.${e.pin}`)!);
    if (net.rail) {
      for (const hole of holes)
        jumpers.push(
          jumper(
            `j${jumpers.length}`,
            freeIn(hole),
            h(railCol++, net.rail === 'VCC' ? 'T+' : 'T-'),
          ),
        );
      continue;
    }
    for (const hole of holes.slice(1)) {
      if (stripOf(hole, b) === stripOf(holes[0]!, b)) continue;
      jumpers.push(jumper(`j${jumpers.length}`, freeIn(holes[0]!), freeIn(hole)));
    }
  }
  return { ...seated, jumpers };
}

describe('schematic to breadboard, end to end', () => {
  it('wiring the snapshot nets completes the checklist and adds correctly', () => {
    const doc = wired();
    const list = netsChecklist(doc);
    expect(list.nets.map((n) => n.state)).toEqual(list.nets.map(() => 'complete'));
    expect(list.complete).toBe(list.total);

    const sim = buildSimBoard(doc);
    const kernel = new Simulator(compileBreadboard(sim), idealDelay);
    kernel.powerOn();
    const lit = (led: string) =>
      toString(kernel.netValueByPath(sim.leds.get(led)!.anode!), 1) === '1';
    const rows = [
      [0, 0, false, false],
      [1, 0, true, false],
      [0, 1, true, false],
      [1, 1, false, true],
    ] as const;
    for (const [a, b, sum, carry] of rows) {
      kernel.setToggleValue(sim.sources.get('S1')!, a);
      kernel.setToggleValue(sim.sources.get('S2')!, b);
      kernel.settle();
      expect([lit('D1'), lit('D2')]).toEqual([sum, carry]);
    }
  });
});
