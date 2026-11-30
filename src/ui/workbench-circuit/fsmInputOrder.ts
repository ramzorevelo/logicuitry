// Netlist order says nothing about where sources sit, so leads into a gate with interchangeable
// inputs can cross in front of it; the routed drawing picks which pin each source lands on.

import type { Component, Junction, Point, Wire, WireEnd } from '../../core/model/types';
import { normalizeBends } from './wireGeom';

/** Both ends are `componentId.pin`; the first drives. */
export type PinLink = readonly [string, string];

export interface RoutedDrawing {
  wires: readonly Wire[];
  junctions: readonly Junction[];
}

const COMMUTATIVE_KINDS = new Set(['and', 'or', 'nand', 'nor', 'xor', 'xnor']);

/** Key of the pins `pin` may trade places with: a commutative gate's inputs. Undefined when the
 *  pin's role is fixed. */
export function swapSetOf(c: Component, pin: string): string | undefined {
  return COMMUTATIVE_KINDS.has(c.kind) && pin !== 'y' ? c.id : undefined;
}

type Segment = readonly [Point, Point];

/** Interiors meet: two orthogonal runs crossing, or two collinear runs sharing a length. Touching
 *  at an end point is not a crossing. */
export function segmentsCross([p1, p2]: Segment, [q1, q2]: Segment): boolean {
  const inside = (v: number, a: number, b: number) => v > Math.min(a, b) && v < Math.max(a, b);
  const overlap = (a0: number, a1: number, b0: number, b1: number) =>
    Math.min(Math.max(a0, a1), Math.max(b0, b1)) > Math.max(Math.min(a0, a1), Math.min(b0, b1));
  const pH = p1.y === p2.y;
  const qH = q1.y === q2.y;
  if (pH && !qH) return inside(q1.x, p1.x, p2.x) && inside(p1.y, q1.y, q2.y);
  if (!pH && qH) return inside(p1.x, q1.x, q2.x) && inside(q1.y, p1.y, p2.y);
  if (pH) return p1.y === q1.y && overlap(p1.x, p2.x, q1.x, q2.x);
  return p1.x === q1.x && overlap(p1.y, p2.y, q1.y, q2.y);
}

const segmentsOf = (pts: readonly Point[]): Segment[] =>
  pts.slice(1).map((p, i): Segment => [pts[i]!, p]);

export function polylinesCross(a: readonly Point[], b: readonly Point[]): boolean {
  const sb = segmentsOf(b);
  return segmentsOf(a).some((s) => sb.some((t) => segmentsCross(s, t)));
}

interface Faults {
  /** Crossing lead pairs per swap set, keyed by the two link indices. */
  crossings: [number, number][];
  jogs: number;
  oddJunctions: number;
}

function faultsOf(
  links: readonly PinLink[],
  sets: readonly (readonly number[])[],
  drawing: RoutedDrawing,
  pinAt: (ref: string) => Point,
  grid: number,
): Faults {
  const jpos = new Map(drawing.junctions.map((j) => [j.id, j.pos]));
  const endRef = (e: WireEnd) => (e.kind === 'pin' ? `${e.component}.${e.pin}` : undefined);
  const endPos = (e: WireEnd): Point =>
    e.kind === 'junction' ? jpos.get(e.junction)! : e.kind === 'pin' ? pinAt(endRef(e)!) : e.pos;
  const lines = drawing.wires.map((w) => normalizeBends([endPos(w.a), ...w.points, endPos(w.b)]));
  const leadOf = new Map<string, number>();
  drawing.wires.forEach((w, i) => {
    for (const e of [w.a, w.b]) {
      const ref = endRef(e);
      if (ref) leadOf.set(ref, i);
    }
  });

  const crossings: [number, number][] = [];
  for (const members of sets)
    for (let i = 0; i < members.length; i++)
      for (let j = i + 1; j < members.length; j++) {
        const [a, b] = [members[i]!, members[j]!];
        if (links[a]![0] === links[b]![0]) continue;
        const la = leadOf.get(links[a]![1]);
        const lb = leadOf.get(links[b]![1]);
        if (la === undefined || lb === undefined) continue;
        if (polylinesCross(lines[la]!, lines[lb]!)) crossings.push([a, b]);
      }

  // A one-step leg between two corners that the wire's own ends do not force.
  let jogs = 0;
  for (const pts of lines) {
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    for (let i = 1; i + 2 < pts.length; i++) {
      const [a, b, c, d] = [pts[i - 1]!, pts[i]!, pts[i + 1]!, pts[i + 2]!];
      const z = a.y === b.y && c.y === d.y && b.x === c.x;
      const n = a.x === b.x && c.x === d.x && b.y === c.y;
      if (Math.abs(b.x - c.x) + Math.abs(b.y - c.y) !== grid || !(z || n)) continue;
      if ((z ? Math.abs(first.y - last.y) : Math.abs(first.x - last.x)) !== grid) jogs++;
    }
  }

  const degree = new Map<string, number>();
  for (const w of drawing.wires)
    for (const e of [w.a, w.b])
      if (e.kind === 'junction') degree.set(e.junction, (degree.get(e.junction) ?? 0) + 1);
  const oddJunctions = [...degree.values()].filter((n) => n !== 3).length;
  return { crossings, jogs, oddJunctions };
}

// Each try is one full route: these bound the cost.
const MAX_PASSES = 2;
const MAX_TRIES = 6;
/** Past this many nets a route takes seconds, so the board keeps netlist order. */
const UNTANGLE_MAX_NETS = 40;

/** Routes `links`, then swaps each crossed lead pair on an interchangeable gate, kept only when the
 *  re-route crosses less with no more jogs or odd junctions. Not "topmost source to topmost pin":
 *  the router's lanes decide crossings, and that rule kept most of them and added jogs. */
export function untangledInputs<R extends RoutedDrawing>(
  links: readonly PinLink[],
  swapSet: (ref: string) => string | undefined,
  pinAt: (ref: string) => Point,
  route: (links: readonly PinLink[]) => R,
  grid: number,
): { links: PinLink[]; routed: R } {
  const byKey = new Map<string, number[]>();
  links.forEach(([, to], i) => {
    const key = swapSet(to);
    if (key !== undefined) byKey.set(key, [...(byKey.get(key) ?? []), i]);
  });
  const sets = [...byKey.values()].filter((m) => m.length > 1);

  let current = [...links];
  let routed = route(current);
  if (new Set(links.map(([from]) => from)).size > UNTANGLE_MAX_NETS)
    return { links: current, routed };
  let faults = faultsOf(current, sets, routed, pinAt, grid);
  let tries = 0;
  for (let pass = 0; pass < MAX_PASSES && faults.crossings.length; pass++) {
    let improved = false;
    for (const members of sets) {
      const pair = faults.crossings.find(([a]) => members.includes(a));
      if (!pair) continue;
      if (++tries > MAX_TRIES) break;
      const [a, b] = pair;
      const trial = [...current];
      trial[a] = [current[a]![0], current[b]![1]];
      trial[b] = [current[b]![0], current[a]![1]];
      const tried = route(trial);
      const f = faultsOf(trial, sets, tried, pinAt, grid);
      if (
        f.crossings.length < faults.crossings.length &&
        f.jogs <= faults.jogs &&
        f.oddJunctions <= faults.oddJunctions
      ) {
        current = trial;
        routed = tried;
        faults = f;
        improved = true;
      }
    }
    if (!improved) break;
  }
  return { links: current, routed };
}
