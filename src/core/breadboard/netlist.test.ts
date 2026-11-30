import { describe, expect, it } from 'vitest';
import { edit, h, halfAdder, jumper } from './halfAdder.fixture';
import { bbNetlists, netsChecklist, type NetsChecklist } from './netlist';
import type { BbPart, Breadboard } from './types';

const doc = halfAdder();

const fullBoard = (railGap: boolean): Breadboard => ({
  ...halfAdder(),
  boards: [{ id: 'B1', size: 'full', at: { x: 0, y: 0 }, railGap }],
  parts: [],
  jumpers: [],
});

const resistor = (id: string, a: ReturnType<typeof h>, b: ReturnType<typeof h>): BbPart => ({
  id,
  kind: 'resistor',
  ohms: 1000,
  legs: [a, b],
});

const byName = (list: NetsChecklist, name: string) => list.nets.find((n) => n.name === name)!;

describe('tie-point netlists', () => {
  it('joins strips through jumpers and finds the supply', () => {
    const { conductive } = bbNetlists(doc);
    const a = conductive.netOf(h(3, 'e'));
    expect(a).toBeDefined();
    expect(conductive.netOf(h(13, 'e'))).toBe(a);
    expect(conductive.netOf(h(23, 'i'))).toBe(a);
    expect(conductive.nets[a!]!.supply).toBeUndefined();
    const vcc = conductive.netOf(h(3, 'f'))!;
    expect(conductive.nets[vcc]!.supply).toBe('VCC');
    expect(conductive.nets[vcc]!.strips).toEqual(
      expect.arrayContaining(['B1/T+', 'B1/B+', 'B1/3f', 'B1/13f', 'B1/24f', 'B1/28f']),
    );
    expect(conductive.nets[conductive.netOf(h(9, 'e'))!]!.supply).toBe('GND');
  });

  it('returns no net for a strip nothing touches', () => {
    expect(bbNetlists(doc).conductive.netOf(h(1, 'a'))).toBeUndefined();
    expect(bbNetlists(doc).conductive.netOf(h(1, 'a', 'B9'))).toBeUndefined();
  });

  it('is memoised by document', () => {
    expect(bbNetlists(doc)).toBe(bbNetlists(doc));
  });

  it('feeds a full board rail end to end, and only the left half with the gap', () => {
    const plain = bbNetlists(fullBoard(false)).conductive;
    expect(plain.nets[plain.netOf(h(50, 'T+'))!]!.supply).toBe('VCC');
    const gapped = fullBoard(true);
    const nl = bbNetlists(gapped).conductive;
    expect(nl.nets[nl.netOf(h(10, 'T+'))!]!.supply).toBe('VCC');
    expect(nl.netOf(h(50, 'T+'))).toBeUndefined();
    const bridged = { ...gapped, jumpers: [jumper('bridge', h(29, 'T+'), h(31, 'T+'))] };
    const bnl = bbNetlists(bridged).conductive;
    expect(bnl.nets[bnl.netOf(h(50, 'T+'))!]!.supply).toBe('VCC');
    expect(bnl.netOf(h(50, 'B-'))).toBeUndefined();
  });

  it('feeds every board from one supply', () => {
    const two: Breadboard = {
      ...doc,
      boards: [...doc.boards, { id: 'B2', size: 'half', at: { x: 32, y: 0 } }],
    };
    const nl = bbNetlists(two).conductive;
    expect(nl.netOf(h(5, 'B+', 'B2'))).toBe(nl.netOf(h(5, 'T+')));
    expect(nl.netOf(h(5, 'B-', 'B2'))).toBe(nl.netOf(h(5, 'T-')));
  });

  it('turns a resistor to a rail into a pull, and a series resistor into a join', () => {
    const { conductive, checklist } = bbNetlists(doc);
    const cathode = checklist.netOf(h(24, 'c'))!;
    expect(checklist.pulls).toContainEqual({ net: cathode, level: 0, resistor: 'R1' });
    expect(checklist.nets[cathode]!.supply).toBeUndefined();
    const series = edit(doc, { parts: (ps) => [...ps, resistor('R3', h(1, 'a'), h(2, 'a'))] });
    const s = bbNetlists(series);
    expect(s.checklist.netOf(h(1, 'b'))).toBe(s.checklist.netOf(h(2, 'b')));
    expect(s.conductive.netOf(h(1, 'b'))).not.toBe(s.conductive.netOf(h(2, 'b')));
    expect(conductive.netOf(h(24, 'c'))).not.toBe(conductive.netOf(h(25, 'B-')));
  });

  it('does nothing for a resistor across the rails', () => {
    const across = edit(doc, { parts: (ps) => [...ps, resistor('R3', h(1, 'T+'), h(1, 'T-'))] });
    const { checklist } = bbNetlists(across);
    expect(checklist.pulls.map((p) => p.resistor)).not.toContain('R3');
    expect(checklist.nets.some((n) => n.supply === 'short')).toBe(false);
  });
});

describe('nets checklist', () => {
  it('counts the clean half adder complete, with no ratsnest', () => {
    const list = netsChecklist(doc);
    expect(list.total).toBe(6);
    expect(list.complete).toBe(6);
    for (const n of list.nets) {
      expect(n.state).toBe('complete');
      expect(n.joined).toBe(n.endpoints);
      expect(n.ratsnest).toEqual([]);
    }
  });

  it('reports k of n joined and draws one ratsnest line per missing group', () => {
    const broken = edit(doc, { jumpers: (js) => js.filter((j) => j.id !== 'jA') });
    const list = netsChecklist(broken);
    const a = byName(list, 'A');
    expect(a).toMatchObject({ state: 'partial', endpoints: 3, joined: 2 });
    expect(a.ratsnest).toHaveLength(1);
    const [from, to] = a.ratsnest[0]!;
    expect([from.col, to.col].sort((x, y) => x - y)).toEqual([3, 13]);
    expect(list.complete).toBe(5);
  });

  it('ratsnests an off-rail power pin to the nearest free rail hole', () => {
    const broken = edit(doc, { jumpers: (js) => js.filter((j) => j.id !== 'j1') });
    const vcc = byName(netsChecklist(broken), 'VCC');
    expect(vcc).toMatchObject({ state: 'partial', endpoints: 4, joined: 3 });
    expect(vcc.ratsnest).toEqual([[h(3, 'T+'), h(3, 'f')]]);
  });

  it('counts a path through a series resistor as joined', () => {
    const viaR = edit(doc, {
      jumpers: (js) => js.filter((j) => j.id !== 'jSum'),
      parts: (ps) => [...ps, resistor('R3', h(5, 'b'), h(23, 'b'))],
    });
    const list = netsChecklist(viaR);
    expect(byName(list, 'SUM').state).toBe('complete');
    expect(list.complete).toBe(6);
  });

  it('names unseated parts', () => {
    const tray = edit(doc, {
      parts: (ps) => ps.map((p) => (p.id === 'D2' ? { id: 'D2', kind: 'led', color: 'green' } : p)),
    });
    const list = netsChecklist(tray);
    expect(byName(list, 'CARRY')).toMatchObject({ state: 'unseated', unseated: ['D2'] });
    expect(byName(list, 'GND').unseated).toEqual(['D2']);
    expect(list.complete).toBe(4);
  });

  it('reports two nets joined by a jumper, and VCC joined to GND as a short', () => {
    const joined = edit(doc, { jumpers: (js) => [...js, jumper('jx', h(5, 'a'), h(15, 'a'))] });
    const list = netsChecklist(joined);
    expect(byName(list, 'SUM')).toMatchObject({ state: 'joined', joinedTo: ['CARRY'] });
    expect(byName(list, 'CARRY').joinedTo).toEqual(['SUM']);
    expect(byName(list, 'A').joinedTo).toEqual([]);
    const short = edit(doc, { jumpers: (js) => [...js, jumper('jx', h(1, 'T+'), h(1, 'T-'))] });
    const s = netsChecklist(short);
    expect(byName(s, 'VCC')).toMatchObject({ state: 'joined', joinedTo: ['GND'] });
    expect(byName(s, 'GND').joinedTo).toEqual(['VCC']);
  });

  it('ignores resistor paths when deciding two nets are joined', () => {
    const viaR = edit(doc, { parts: (ps) => [...ps, resistor('R3', h(5, 'a'), h(15, 'a'))] });
    expect(byName(netsChecklist(viaR), 'SUM').joinedTo).toEqual([]);
  });

  it('has a ratsnest exactly where the count says a net is incomplete', () => {
    const variants = [
      doc,
      edit(doc, { jumpers: (js) => js.filter((j) => j.id !== 'jA' && j.id !== 'jB') }),
      edit(doc, { jumpers: (js) => js.filter((j) => j.id.startsWith('jS')) }),
      edit(doc, { jumpers: () => [] }),
    ];
    for (const v of variants) {
      const list = netsChecklist(v);
      const missing = list.nets.filter((n) => n.ratsnest.length > 0).length;
      expect(missing).toBe(list.total - list.complete);
      expect(list.complete).toBe(list.nets.filter((n) => n.state === 'complete').length);
    }
  });

  it('is deterministic', () => {
    const v = edit(doc, { jumpers: () => [] });
    expect(JSON.stringify(netsChecklist(v))).toBe(
      JSON.stringify(netsChecklist(edit(v, { jumpers: () => [] }))),
    );
  });
});
