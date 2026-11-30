import { describe, expect, it } from 'vitest';
import { checksView, revealViewport } from './checksView';
import { board, chipComp, comp, wire } from '../../core/model/testFixtures';
import { builtinChipLibrary } from '../../core/parts/packages';
import type { Board } from '../../core/model/types';
import { makeTestTheme } from '../../render/theme.fixture';
import { componentGeometry } from './routeCache';
import '../../core/sim/primitives/registry';
import '../../render/glyphs/gates';

const lib = builtinChipLibrary();
const view = (b: Board) => checksView({ circuit: b, top: b, lib });

describe('checksView', () => {
  it('reuses its rows across a pan, which changes the board but no part of the circuit', () => {
    const b = board({ components: [comp('g1', 'and')] });
    const first = view(b);
    const panned = view({ ...b, view: { x: 40, y: 40, zoom: 2 } });
    expect(panned.shown).toBe(first.shown);
  });

  it('regroups rows on a hide without recomputing the findings', () => {
    const b = board({ components: [comp('g1', 'and')] });
    const before = view(b);
    const after = view({ ...b, hiddenChecks: ['unwired:g1.a'] });
    expect(after.hidden.map((r) => r.title)).toEqual(['g1: pin a not wired']);
    expect(after.counts.warning).toBe(before.counts.warning);
    expect(after.shown.find((r) => r.kind === 'unwired')!.title).toBe('g1: pin b not wired');
  });

  it('puts a compile refusal first, as the only error', () => {
    const b = board({
      components: [chipComp('u1', '74LS08', 'U1'), chipComp('u2', '74LS08', 'U2')],
      wires: [wire('w', ['u1', '1Y'], ['u2', '1Y'])],
    });
    const v = view(b);
    expect(v.shown[0]!.kind).toBe('compile');
    expect(v.counts.error).toBe(1);
  });

  it('marks open pins, unpowered packages and floatable nets, never hidden ones', () => {
    const b = board({
      components: [
        chipComp('u1', '74LS32', 'U1'),
        comp('btn', 'button', { toGround: true }),
        comp('n', 'not'),
        comp('n2', 'not'),
      ],
      wires: [wire('w1', ['btn', 'y'], ['n', 'a']), wire('w2', ['u1', '1Y'], ['n2', 'a'])],
    });
    const m = view(b).markers;
    expect(m.badges).toEqual(new Set(['u1']));
    expect(m.dashedWires).toEqual(new Set(['w1']));
    expect(m.pins.some((p) => p.component === 'u1' && p.pin === '1A')).toBe(true);
    expect(m.pins.some((p) => p.component === 'u1' && p.pin === '2A')).toBe(false);
    const hidden = view({ ...b, hiddenChecks: ['power:u1.VCC', 'power:u1.GND'] }).markers;
    expect(hidden.badges.size).toBe(0);
  });

  it('lists wires under a part and zero-length wires from the drawn routes, given the theme', () => {
    const theme = makeTestTheme();
    const g1 = comp('g1', 'and');
    const body = componentGeometry([g1], lib, theme).get('g1')!.bounds;
    const mid = { x: body.x + body.w / 2, y: body.y + body.h / 2 };
    const b = board({
      components: [g1],
      junctions: [
        { id: 'j1', pos: { x: 400, y: 400 } },
        { id: 'j2', pos: { x: 400, y: 400 } },
      ],
      wires: [
        {
          id: 'under',
          a: { kind: 'free', pos: mid },
          b: { kind: 'free', pos: { x: mid.x + 400, y: mid.y } },
          points: [],
        },
        {
          id: 'dot',
          a: { kind: 'junction', junction: 'j1' },
          b: { kind: 'junction', junction: 'j2' },
          points: [],
        },
      ],
    });
    const v = checksView({ circuit: b, top: b, lib, theme });
    const row = (kind: string) => v.shown.find((r) => r.kind === kind);
    expect(row('underPart')).toMatchObject({ title: 'Wire runs under a part', wires: ['under'] });
    expect(row('zeroLength')).toMatchObject({ title: 'Zero-length wire', wires: ['dot'] });
    expect(checksView({ circuit: b, top: b, lib, theme }).shown).toBe(v.shown);
    expect(view(b).shown.some((r) => r.kind === 'underPart' || r.kind === 'zeroLength')).toBe(
      false,
    );
  });
});

describe('revealViewport', () => {
  const vp = { panX: 0, panY: 0, zoom: 2 };

  it('leaves a target already in view alone', () => {
    expect(revealViewport(vp, { x: 10, y: 10, w: 20, h: 20 }, 400, 300)).toBe(vp);
  });

  it('pans just far enough to bring a target in, keeping the zoom', () => {
    expect(revealViewport(vp, { x: 250, y: -40, w: 20, h: 20 }, 400, 300)).toEqual({
      panX: 70,
      panY: -40,
      zoom: 2,
    });
  });

  it('centres a target larger than the view', () => {
    expect(revealViewport(vp, { x: 0, y: 0, w: 400, h: 50 }, 400, 300)).toEqual({
      panX: 100,
      panY: 0,
      zoom: 2,
    });
  });
});
