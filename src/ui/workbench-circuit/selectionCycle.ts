// Which thing a press means when several sit under it, and what a repeated
// click there moves on to. Pure, so the mouse press, the touch tap and the
// hover cursor cannot disagree about "the thing under here".

import type { Vec2 } from '../../render/scene';

/** Ordered by precedence when two handles tie on distance. */
const KIND_RANK = { dot: 0, junction: 1, freeEnd: 2, busLabel: 3, corner: 4, segment: 5 } as const;

export type HandleKind = keyof typeof KIND_RANK;

export interface HandleHit {
  kind: HandleKind;
  /** What selecting it selects: the junction's id, else the wire's. */
  id: string;
  /** Wires whose drawn route this handle sits on. */
  wireIds: readonly string[];
  /** World distance from the press. */
  d: number;
}

/** Wire geometry a node or badge sits on, which it must beat whatever the distance. */
const isWireBody = (h: HandleHit) => h.kind === 'corner' || h.kind === 'segment';

/**
 * Whether `a` should win the press over `b`. A handle that sits on a wire's
 * own route beats that wire's corners and segments, since the route passes
 * right through it and is always as near; a bend beats its own legs the same
 * way. Otherwise the nearer one wins, and a tie goes by kind.
 */
export function beats(a: HandleHit, b: HandleHit): boolean {
  const rankA = KIND_RANK[a.kind];
  const rankB = KIND_RANK[b.kind];
  if (rankA < rankB && isWireBody(b) && b.wireIds.some((w) => a.wireIds.includes(w))) return true;
  if (rankB < rankA && isWireBody(a) && a.wireIds.some((w) => b.wireIds.includes(w))) return false;
  if (a.d !== b.d) return a.d < b.d;
  return rankA < rankB;
}

/** Every hit, the winner first, then by distance; one entry per selectable id. */
export function rankHandles<H extends HandleHit>(hits: readonly H[]): H[] {
  // One entry per id: its own best handle (a bend over its leg), at the
  // distance of its nearest part, so a wire is as near as its nearest leg.
  const byId = new Map<string, { rep: H; d: number }>();
  for (const h of hits) {
    const seen = byId.get(h.id);
    if (!seen) byId.set(h.id, { rep: h, d: h.d });
    else byId.set(h.id, { rep: beats(h, seen.rep) ? h : seen.rep, d: Math.min(seen.d, h.d) });
  }
  const reps = [...byId.values()].map(({ rep, d }) => ({ ...rep, d }));
  if (reps.length === 0) return [];
  let best = reps[0]!;
  for (const h of reps) if (beats(h, best)) best = h;
  const rest = reps
    .filter((h) => h !== best)
    .sort((a, b) => (beats(a, b) ? -1 : beats(b, a) ? 1 : 0));
  return [best, ...rest];
}

/** The first candidate already in the selection, so a press on a selected wire keeps it even over a body. */
export function keptCandidate(
  ids: readonly string[],
  selection: ReadonlySet<string>,
): string | undefined {
  return ids.find((id) => selection.has(id));
}

/** Where the last plain click landed and what it left selected. */
export interface ClickCycle {
  /** Screen pixels, so the slop is the same at every zoom. */
  at: Vec2;
  id: string;
}

/** Whether a press at `at` continues the cycle: same spot, and the cycled item still the whole selection. */
export function continuesCycle(
  cycle: ClickCycle | null,
  at: Vec2,
  slop: number,
  selection: ReadonlySet<string>,
): boolean {
  if (!cycle) return false;
  if (Math.hypot(at.x - cycle.at.x, at.y - cycle.at.y) > slop) return false;
  return selection.size === 1 && selection.has(cycle.id);
}

/** The candidate after `current`, wrapping; the first one when `current` is not there. */
export function nextCandidate(ids: readonly string[], current: string): string | undefined {
  if (ids.length === 0) return undefined;
  const i = ids.indexOf(current);
  return ids[(i + 1) % ids.length];
}

/** What the cursor points at: a selected candidate when one is under it, so
 *  the hover highlight agrees with the click cycle's pick. */
export function hoverPick(
  ids: readonly string[],
  selection: ReadonlySet<string>,
): string | undefined {
  return keptCandidate(ids, selection) ?? ids[0];
}

/** The ids a key acts on in place of the selection, or undefined for the
 *  selection itself. Hovering something selected means the selection: a
 *  cycled-to wire on a part's pin must not delete the part with it. */
export function keyTargets(
  hover: string | null,
  selection: ReadonlySet<string>,
): Set<string> | undefined {
  return hover && !selection.has(hover) ? new Set([hover]) : undefined;
}
