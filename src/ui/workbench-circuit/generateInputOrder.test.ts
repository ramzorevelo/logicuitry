import { describe, expect, it } from 'vitest';
import { snailMachine, trafficLightMachine } from '../../core/fsm/examples';
import type { Machine } from '../../core/fsm/types';
import type { Board, Component, FsmGenOptions, Point, Wire, WireEnd } from '../../core/model/types';
import { builtinChipLibrary, getPackage } from '../../core/parts/packages';
import { symbolBounds } from '../../render/glyphs/symbol';
import { makeTestTheme } from '../../render/theme.fixture';
import '../../render/glyphs/io';
import '../../render/glyphs/gates';
import '../../render/glyphs/chip';
import '../../render/glyphs/power';
import { starterBoard } from './circuitStore';
import { generatedBoard } from './fsmBoard';
import {
  polylinesCross,
  segmentsCross,
  swapSetOf,
  untangledInputs,
  type PinLink,
} from './fsmInputOrder';
import { circuitRoutes } from './routeCache';

const theme = makeTestTheme();
const lib = builtinChipLibrary();
const G = theme.gridSchematic;

const OPTION_SETS: FsmGenOptions[] = (['gates', 'dip'] as const).flatMap((build) =>
  (['sop', 'nand', 'nor'] as const).map((logic) => ({ build, logic, clock: 'source' as const })),
);

function generate(m: Machine, options: FsmGenOptions): Board {
  const result = generatedBoard(m, options, starterBoard(), theme, lib);
  if (!result.ok) throw new Error(result.reason);
  return result.board;
}

/** A gate primitive's inputs, or one section's inputs on a gate package. */
function interchangeable(c: Component, pin: string): string | undefined {
  const pkg = c.kind === 'chip' && c.defId ? getPackage(c.defId) : undefined;
  if (!pkg) return swapSetOf(c, pin);
  if (!['and2', 'or2', 'nand2', 'nor2'].includes(pkg.primitive)) return undefined;
  const entry = pkg.pins.find((p) => p.name === pin);
  return entry && typeof entry.gate === 'number' && entry.fn !== 'y'
    ? `${c.id}#${entry.gate}`
    : undefined;
}

/** Pairs of drawn leads that cross on their way into one gate's interchangeable inputs. */
function crossedLeads(board: Board): string[] {
  const routes = circuitRoutes(board, lib, theme, G);
  const byId = new Map(board.components.map((c) => [c.id, c]));
  const leads = new Map<string, { wire: string; pin: string }[]>();
  for (const w of board.wires)
    for (const e of [w.a, w.b]) {
      if (e.kind !== 'pin') continue;
      const key = interchangeable(byId.get(e.component)!, e.pin);
      if (key) leads.set(key, [...(leads.get(key) ?? []), { wire: w.id, pin: e.pin }]);
    }
  const out: string[] = [];
  for (const [key, ls] of leads)
    for (let i = 0; i < ls.length; i++)
      for (let j = i + 1; j < ls.length; j++)
        if (polylinesCross(routes.get(ls[i]!.wire)!, routes.get(ls[j]!.wire)!))
          out.push(`${key} ${ls[i]!.pin}/${ls[j]!.pin}`);
  return out;
}

describe('generated gate inputs', () => {
  const boards = (['Snail', 'Traffic light'] as const).flatMap((name) =>
    OPTION_SETS.map((o) => ({
      name: `${name} ${o.build} ${o.logic}`,
      options: o,
      board: generate(name === 'Snail' ? snailMachine() : trafficLightMachine(), o),
    })),
  );

  // Owner report: Snail's Y = A Q0 took Q0 on its top pin and A below, crossing just left of it.
  it('cross no leads into any Snail gate built from gates', () => {
    for (const { name, options, board } of boards)
      if (name.startsWith('Snail') && options.build === 'gates')
        expect({ name, crossed: crossedLeads(board) }).toEqual({ name, crossed: [] });
  });

  it('give the A switch the top pin of Snail Y = A Q0', () => {
    const board = generate(snailMachine(), { build: 'gates', logic: 'sop', clock: 'source' });
    const gate = board.components.find((c) => c.kind === 'and')!;
    const input = board.components.find((c) => c.kind === 'toggle' && c.label === 'A')!;
    const pins = symbolBounds(gate, theme).pins;
    const top = pins.get('a')!.y < pins.get('b')!.y ? 'a' : 'b';
    const parent = new Map<string, string>();
    const find = (k: string): string => {
      const up = parent.get(k);
      return up === undefined ? k : find(up);
    };
    const key = (e: WireEnd) =>
      e.kind === 'pin' ? `${e.component}.${e.pin}` : e.kind === 'junction' ? e.junction : '';
    for (const w of board.wires) {
      const [a, b] = [find(key(w.a)), find(key(w.b))];
      if (a !== b) parent.set(a, b);
    }
    expect(find(`${gate.id}.${top}`)).toBe(find(`${input.id}.y`));
  });

  // Recorded measurements, not allowances. Netlist order crossed 11 pairs on the gates boards; the
  // rest are crossed by lanes the router picks whichever pin each lead takes. DIP boards keep it.
  it.each([
    ['gates', 3],
    ['dip', 12],
  ] as const)('cross no more leads than recorded, %s', (build, most) => {
    const crossed = boards
      .filter(({ options }) => options.build === build)
      .flatMap(({ name, board }) => crossedLeads(board).map((c) => `${name}: ${c}`));
    expect(crossed.length, crossed.join('\n')).toBeLessThanOrEqual(most);
  });
});

describe('segmentsCross', () => {
  const p = (x: number, y: number): Point => ({ x, y });
  it('counts interiors meeting, not ends touching', () => {
    expect(segmentsCross([p(0, 5), p(10, 5)], [p(5, 0), p(5, 10)])).toBe(true);
    expect(segmentsCross([p(0, 5), p(10, 5)], [p(10, 0), p(10, 10)])).toBe(false);
    expect(segmentsCross([p(0, 5), p(10, 5)], [p(5, 5), p(5, 10)])).toBe(false);
    expect(segmentsCross([p(0, 5), p(10, 5)], [p(8, 5), p(20, 5)])).toBe(true);
    expect(segmentsCross([p(0, 5), p(10, 5)], [p(10, 5), p(20, 5)])).toBe(false);
  });
});

describe('swapSetOf', () => {
  const part = (kind: string, defId?: string): Component =>
    ({ id: 'g', kind, pos: { x: 0, y: 0 }, ...(defId ? { defId } : {}) }) as Component;
  it("groups a gate's inputs, never its output or another part's pins", () => {
    expect(swapSetOf(part('and'), 'a')).toBe('g');
    expect(swapSetOf(part('nor'), 'c')).toBe('g');
    expect(swapSetOf(part('and'), 'y')).toBeUndefined();
    expect(swapSetOf(part('not'), 'a')).toBeUndefined();
    expect(swapSetOf(part('dff'), 'd')).toBeUndefined();
    expect(swapSetOf(part('chip', '74LS08'), '1A')).toBeUndefined();
  });
});

describe('untangledInputs', () => {
  // Sources on the left at x 0, the gate's pins at x 100; each lead runs across, down its own
  // lane and across again, the lane further right the later the link.
  const at: Record<string, Point> = {
    'hi.y': { x: 0, y: 0 },
    'lo.y': { x: 0, y: 40 },
    'g.a': { x: 100, y: 10 },
    'g.b': { x: 100, y: 30 },
  };
  const pinAt = (ref: string) => at[ref]!;
  const swapSet = (ref: string) => (ref.startsWith('g.') ? 'g' : undefined);
  const fakeRoute = (calls: PinLink[][]) => (links: readonly PinLink[]) => {
    calls.push([...links]);
    const wires = links.map(([from, to], i): Wire => {
      const [s, t] = [pinAt(from), pinAt(to)];
      const lane = 50 + 10 * i;
      const [fc, fp] = from.split('.') as [string, string];
      const [tc, tp] = to.split('.') as [string, string];
      return {
        id: `w${i}`,
        a: { kind: 'pin', component: fc, pin: fp },
        b: { kind: 'pin', component: tc, pin: tp },
        points: [
          { x: lane, y: s.y },
          { x: lane, y: t.y },
        ],
      };
    });
    return { wires, junctions: [] };
  };

  it('swaps two leads that cross in front of the gate', () => {
    const calls: PinLink[][] = [];
    const { links } = untangledInputs(
      [
        ['lo.y', 'g.a'],
        ['hi.y', 'g.b'],
      ],
      swapSet,
      pinAt,
      fakeRoute(calls),
      5,
    );
    expect(links).toEqual([
      ['lo.y', 'g.b'],
      ['hi.y', 'g.a'],
    ]);
    expect(calls).toHaveLength(2);
  });

  it('routes once and keeps netlist order when nothing crosses', () => {
    const calls: PinLink[][] = [];
    const original: PinLink[] = [
      ['hi.y', 'g.a'],
      ['lo.y', 'g.b'],
    ];
    const { links } = untangledInputs(original, swapSet, pinAt, fakeRoute(calls), 5);
    expect(links).toEqual(original);
    expect(calls).toHaveLength(1);
  });
});
