// What may go where on a breadboard: one lead per hole, jumpers never over a lead,
// boards never overlapping. Each validator returns the reason the UI shows, or null.

import type { Point } from '../model/types';
import { distanceToPolyline, sampleJumper } from './curve';
import {
  BOARD_HEIGHT,
  boardWidth,
  dipRowPairs,
  dipWidthOf,
  holeKey,
  holeLabel,
  holeWorld,
  isHole,
  partLeads,
  sameHole,
} from './geometry';
import { getPackage } from '../parts/packages';
import type { BbBoard, BbPart, Breadboard, Hole, Jumper } from './types';

/** Pitch a jumper must keep from a hole holding a lead. */
export const JUMPER_CLEARANCE = 0.32;

/** What sits in a hole: a part's lead, or a jumper's end (`pin` is `a` or `b`). */
export interface HoleUse {
  owner: string;
  kind: 'part' | 'jumper';
  pin: string;
  hole: Hole;
}

type Layout = Pick<Breadboard, 'boards' | 'parts' | 'jumpers'>;

const occupancyCache = new WeakMap<Layout, ReadonlyMap<string, HoleUse>>();

/** Hole key to what is in it. On a clash the earlier part, then jumper, keeps the hole. */
export function occupancy(doc: Layout): ReadonlyMap<string, HoleUse> {
  const cached = occupancyCache.get(doc);
  if (cached) return cached;
  const out = new Map<string, HoleUse>();
  const put = (use: HoleUse) => {
    const key = holeKey(use.hole);
    if (!out.has(key)) out.set(key, use);
  };
  for (const part of doc.parts)
    for (const lead of partLeads(part))
      put({ owner: part.id, kind: 'part', pin: lead.pin, hole: lead.hole });
  for (const j of doc.jumpers) {
    put({ owner: j.id, kind: 'jumper', pin: 'a', hole: j.a });
    put({ owner: j.id, kind: 'jumper', pin: 'b', hole: j.b });
  }
  occupancyCache.set(doc, out);
  return out;
}

/** The first of `holes` already holding something other than `ignore`'s own leads. */
export function leadClash(doc: Layout, holes: readonly Hole[], ignore?: string): HoleUse | null {
  const used = occupancy(doc);
  for (const h of holes) {
    const use = used.get(holeKey(h));
    if (use && use.owner !== ignore) return use;
  }
  return null;
}

/** The world points a jumper is drawn through: its ends and bends. */
export function jumperPoints(boards: readonly BbBoard[], j: Pick<Jumper, 'a' | 'b' | 'bends'>) {
  return [holeWorld(boards, j.a), ...j.bends, holeWorld(boards, j.b)];
}

/**
 * The first occupied hole, along the drawn curve, that a jumper through `points`
 * passes over. `ownEnds` are the jumper's own end holes, which it may touch; `ignore` is its id
 * while it moves, so its old end holes never block it.
 */
export function jumperCrossing(
  doc: Layout,
  points: readonly Point[],
  ownEnds: readonly Hole[],
  ignore?: string,
): HoleUse | null {
  const line = sampleJumper(points);
  const byPoint = new Map<string, HoleUse>();
  for (const use of occupancy(doc).values()) {
    if (ownEnds.some((h) => sameHole(h, use.hole)) || use.owner === ignore) continue;
    if (!doc.boards.some((b) => b.id === use.hole.board)) continue;
    const p = holeWorld(doc.boards, use.hole);
    byPoint.set(`${p.x},${p.y}`, use);
  }
  if (byPoint.size === 0) return null;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    let best: { use: HoleUse; t: number } | null = null;
    // Holes sit on the integer grid, so only those in the segment's padded box can be near it.
    for (
      let x = Math.ceil(Math.min(a.x, b.x) - JUMPER_CLEARANCE);
      x <= Math.max(a.x, b.x) + JUMPER_CLEARANCE;
      x++
    ) {
      for (
        let y = Math.ceil(Math.min(a.y, b.y) - JUMPER_CLEARANCE);
        y <= Math.max(a.y, b.y) + JUMPER_CLEARANCE;
        y++
      ) {
        const use = byPoint.get(`${x},${y}`);
        if (!use || distanceToPolyline({ x, y }, [a, b]) >= JUMPER_CLEARANCE) continue;
        const t = Math.hypot(x - a.x, y - a.y);
        if (!best || t < best.t) best = { use, t };
      }
    }
    if (best) return best.use;
  }
  return null;
}

function multiBoard(doc: Layout): boolean {
  return doc.boards.length > 1;
}

function ownerName(doc: Layout, use: HoleUse): string {
  if (use.kind === 'jumper') return 'a jumper end';
  const part = doc.parts.find((p) => p.id === use.owner);
  return part?.kind === 'dip' ? `${part.id} pin ${use.pin}` : use.owner;
}

/** The jumper, other than `ignore`, whose curve runs over one of `holes`. */
function jumperOver(doc: Layout, holes: readonly Hole[], ignore?: string): Hole | null {
  for (const j of doc.jumpers) {
    if (j.id === ignore) continue;
    if (!doc.boards.some((b) => b.id === j.a.board) || !doc.boards.some((b) => b.id === j.b.board))
      continue;
    const line = sampleJumper(jumperPoints(doc.boards, j));
    for (const h of holes) {
      if (sameHole(h, j.a) || sameHole(h, j.b)) continue;
      if (distanceToPolyline(holeWorld(doc.boards, h), line) < JUMPER_CLEARANCE) return h;
    }
  }
  return null;
}

/** Why `part`, with its proposed seat or legs, cannot go there; null when it can. */
export function seatRefusal(doc: Layout, part: BbPart): string | null {
  const holes = partLeads(part).map((l) => l.hole);
  if (holes.length === 0) return null;
  if (part.kind === 'dip') {
    const pkg = getPackage(part.part)?.package;
    if (!pkg) return `${part.part} has no package pinout`;
    const width = dipWidthOf(pkg);
    const [up, lo] = part.seat!.rows;
    if (!dipRowPairs(width).some(([u, l]) => u === up && l === lo))
      return `A ${pkg} seats in two rows 0.${width} in apart`;
  }
  if (holes.some((h) => !isHole(doc.boards, h))) return 'Not every lead lands in a hole';
  if (new Set(holes.map((h) => h.board)).size > 1) return 'A part seats on one board';
  if (new Set(holes.map(holeKey)).size < holes.length) return 'Two leads cannot share a hole';
  const clash = leadClash(doc, holes, part.id);
  if (clash)
    return `${holeLabel(clash.hole, multiBoard(doc))} already holds ${ownerName(doc, clash)}`;
  const under = jumperOver(doc, holes);
  if (under) return `A jumper runs over ${holeLabel(under, multiBoard(doc))}`;
  return null;
}

/** Why a jumper with these ends and bends cannot be drawn; `ignore` is its own id when moving it. */
export function jumperRefusal(
  doc: Layout,
  j: Pick<Jumper, 'a' | 'b' | 'bends'>,
  ignore?: string,
): string | null {
  if (!isHole(doc.boards, j.a) || !isHole(doc.boards, j.b)) return 'A jumper ends in a hole';
  if (sameHole(j.a, j.b)) return 'A jumper cannot start and end in one hole';
  const points = jumperPoints(doc.boards, j);
  for (let i = 1; i < points.length; i++) {
    if (points[i]!.x === points[i - 1]!.x && points[i]!.y === points[i - 1]!.y)
      return 'Two bends sit on one point';
  }
  const clash = leadClash(doc, [j.a, j.b], ignore);
  if (clash)
    return `${holeLabel(clash.hole, multiBoard(doc))} already holds ${ownerName(doc, clash)}`;
  const crossed = jumperCrossing(doc, points, [j.a, j.b], ignore);
  if (crossed)
    return `The jumper would pass over ${ownerName(doc, crossed)} at ${holeLabel(crossed.hole, multiBoard(doc))}`;
  return null;
}

/** Why board `id` cannot sit with its top-left at `at`. Boards may touch edge to edge. */
export function boardMoveRefusal(doc: Layout, id: string, at: Point): string | null {
  const board = doc.boards.find((b) => b.id === id);
  if (!board) return 'No such board';
  const w = boardWidth(board.size);
  for (const other of doc.boards) {
    if (other.id === id) continue;
    const ow = boardWidth(other.size);
    const apart =
      at.x + w <= other.at.x ||
      other.at.x + ow <= at.x ||
      at.y + BOARD_HEIGHT <= other.at.y ||
      other.at.y + BOARD_HEIGHT <= at.y;
    if (!apart) return 'Boards may not overlap';
  }
  return null;
}
