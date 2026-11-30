import { beforeEach, describe, expect, it } from 'vitest';
import { useCircuitStore } from './circuitStore';
import { wireDisplayInfo } from './wireDisplay';
import { trackWireIds } from './trackWires';
import type { Board, ChipDef, WireEnd } from '../../core/model/types';
import { componentPaths } from '../../core/model/compile';
import { pinNet } from '../../core/model/pinNet';
import { netPins } from '../../core/gates/netGraph';
import { builtinChipLibrary } from '../../core/parts/packages';
import { EXAMPLES } from '../../examples';
import '../../render/glyphs/io';
import '../../render/glyphs/gates';
import '../../render/glyphs/chip';

const st = () => useCircuitStore.getState();

function bufDef(): ChipDef {
  return {
    format: 'lcir.chip',
    formatVersion: 8,
    id: 'buf1',
    name: 'buf1',
    version: 1,
    components: [
      { id: 'in1', kind: 'inport', pos: { x: 0, y: 0 }, label: 'a' },
      { id: 'g1', kind: 'buf', pos: { x: 40, y: 0 } },
      { id: 'out1', kind: 'outport', pos: { x: 80, y: 0 }, label: 'y' },
    ],
    wires: [
      {
        id: 'w1',
        a: { kind: 'pin', component: 'in1', pin: 'y' },
        b: { kind: 'pin', component: 'g1', pin: 'a' },
        points: [],
      },
      {
        id: 'w2',
        a: { kind: 'pin', component: 'g1', pin: 'y' },
        b: { kind: 'pin', component: 'out1', pin: 'a' },
        points: [],
      },
    ],
    junctions: [],
    pins: [
      {
        id: 'pin-a',
        name: 'a',
        dir: 'in',
        width: 1,
        role: 'data',
        order: 0,
        boundComponent: 'in1',
      },
      {
        id: 'pin-y',
        name: 'y',
        dir: 'out',
        width: 1,
        role: 'data',
        order: 0,
        boundComponent: 'out1',
      },
    ],
  };
}

/** Switch -> grouped chip `Reg/U1` -> LED, the trunk split by two dots. */
function groupedBoard(): Board {
  const pin = (component: string, p: string): WireEnd => ({ kind: 'pin', component, pin: p });
  const dot = (junction: string): WireEnd => ({ kind: 'junction', junction });
  return {
    format: 'lcir.board',
    formatVersion: 17,
    id: 'grouped',
    name: 'grouped',
    groups: [{ id: 'g', name: 'Reg' }],
    components: [
      { id: 'sw', kind: 'toggle', pos: { x: 0, y: 0 } },
      { id: 'u', kind: 'chip', defId: 'buf1', label: 'U1', group: 'g', pos: { x: 100, y: 0 } },
      { id: 'led', kind: 'led', pos: { x: 300, y: 0 } },
    ],
    junctions: [
      { id: 'j1', pos: { x: 200, y: 0 } },
      { id: 'j2', pos: { x: 240, y: 0 } },
    ],
    wires: [
      { id: 'in', a: pin('sw', 'y'), b: pin('u', 'a'), points: [] },
      { id: 'out', a: pin('u', 'y'), b: dot('j1'), points: [] },
      { id: 'trunk', a: dot('j1'), b: dot('j2'), points: [] },
      { id: 'led', a: dot('j2'), b: pin('led', 'a'), points: [] },
    ],
    probes: [],
    view: { x: 0, y: 0, zoom: 1 },
    timing: { mode: 'ideal', datasheet: 'typ', vendor: 'ti' },
    runSpeed: 25_000,
  };
}

describe('grouped chip pins', () => {
  beforeEach(() => {
    useCircuitStore.setState({
      chipLib: new Map([['buf1', bufDef()]]),
      tabs: [{ id: 'board', kind: 'board' }],
      activeTabId: 'board',
      selection: new Set(),
      powered: false,
    });
    st().loadBoard(groupedBoard());
  });

  it('resolve under power, so their wires colour', () => {
    st().power();
    expect(st().error).toBeNull();
    expect(st().netOfPin('u', 'a')).toBeDefined();
    expect(st().netOfPin('u', 'y')).toBe(st().netOfPin('led', 'a'));
    expect(st().pinSignal('u', 'y')).toBe('0');
    st().toggleInput('sw');
    st().settle();
    expect(st().pinSignal('u', 'y')).toBe('1');
    expect(st().frozenSignals()!.pinSignal('u', 'y')).toBe('1');
  });

  it('light the whole run, trunk included, for the LED track', () => {
    st().power();
    const wires = trackWireIds(st().board, st().simCompiled()!, 'main/led');
    expect([...wires!].sort()).toEqual(['led', 'out', 'trunk']);
  });
});

describe('registers-and-alu wire colouring', () => {
  it('every wire on a net a compile resolves reads a signal', () => {
    const example = EXAMPLES.find((e) => e.id === 'registers-and-alu')!;
    useCircuitStore.setState({
      chipLib: new Map(builtinChipLibrary()),
      tabs: [{ id: 'board', kind: 'board' }],
      activeTabId: 'board',
      selection: new Set(),
      powered: false,
    });
    st().loadBoard(structuredClone(example.board));
    st().power();
    expect(st().error).toBeNull();
    const { board, chipLib } = st();
    const compiled = st().simCompiled()!;
    const paths = componentPaths(board, 'main/');
    const byId = new Map(board.components.map((c) => [c.id, c]));
    const resolves = (ref: { component: string; pin: string }) => {
      const comp = byId.get(ref.component);
      return !!comp && pinNet(compiled, comp, ref.pin, 'main/', paths.get(comp.id)) !== undefined;
    };
    const display = wireDisplayInfo(board, chipLib);
    const dark: string[] = [];
    for (const w of board.wires) {
      const own = [w.a, w.b].filter((e) => e.kind === 'pin');
      const onNet = [...own, ...netPins(board, w.a), ...netPins(board, w.b)];
      if (!onNet.some(resolves)) continue;
      const read = display.get(w.id)?.readPin;
      if (!read || st().pinSignal(read.component, read.pin) === undefined) dark.push(w.id);
    }
    expect(dark).toEqual([]);
  });
});
