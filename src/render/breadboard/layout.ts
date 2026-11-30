// Where each breadboard part sits in world pitch units, and which part or jumper a point lands on.
// Pure: the drawing and the hit tests read the same rects so a click lands on what is drawn.

import {
  BOARD_HEIGHT,
  boardWidth,
  dipPinCountOf,
  holeKey,
  holeWorld,
  partLeads,
} from '../../core/breadboard/geometry';
import { distanceToPolyline, sampleJumper } from '../../core/breadboard/curve';
import type { Point } from '../../core/model/types';
import { getPackage } from '../../core/parts/packages';
import type {
  BbBoard,
  BbPart,
  Breadboard,
  DipPart,
  Hole,
  Jumper,
  LedPart,
} from '../../core/breadboard/types';
import type { Rect } from '../scene';
import { rectContains } from '../scene';

/** Body overhang past the outer pins, and the gap between a pin row and the body edge. */
export const DIP_OVERHANG = 0.45;
export const DIP_PIN_GAP = 0.45;
export const LED_RADIUS = 0.45;
export const BUTTON_SIZE = 1.2;
export const SUPPLY_WIDTH = 2;
const SUPPLY_GAP = 1.4;
const SUPPLY_TOP = 6;
const SUPPLY_HEIGHT = 7;
/** Feed lanes left of the board; the outer rail takes the outer lane so leads cross least. */
const SUPPLY_LANE_X = [-1, -0.6] as const;

export const JUMPER_HIT = 0.3;
export const BEND_HIT = 0.4;

type Boards = Pick<Breadboard, 'boards'>;

export function boardRect(board: BbBoard): Rect {
  return { x: board.at.x, y: board.at.y, w: boardWidth(board.size), h: BOARD_HEIGHT };
}

/** Whether a board sits flush against another's right edge, which then hides its supply block. */
export function hasLeftNeighbour(boards: readonly BbBoard[], board: BbBoard): boolean {
  const r = boardRect(board);
  return boards.some((o) => {
    if (o === board) return false;
    const q = boardRect(o);
    return Math.abs(q.x + q.w - r.x) < 0.5 && q.y < r.y + r.h && q.y + q.h > r.y;
  });
}

export function supplyRect(board: BbBoard): Rect {
  return {
    x: board.at.x - SUPPLY_GAP - SUPPLY_WIDTH,
    y: board.at.y + SUPPLY_TOP,
    w: SUPPLY_WIDTH,
    h: SUPPLY_HEIGHT,
  };
}

export interface SupplyFeed {
  polarity: '+' | '-';
  /** Path from the block edge to the rail's first hole, in world units. */
  points: Point[];
}

export function supplyFeeds(board: BbBoard): SupplyFeed[] {
  const r = supplyRect(board);
  const edge = r.x + r.w;
  const at = board.at;
  const lead = (polarity: '+' | '-', fromY: number, railY: number, lane: 0 | 1): SupplyFeed => ({
    polarity,
    points: [
      { x: edge, y: at.y + fromY },
      { x: at.x + SUPPLY_LANE_X[lane], y: at.y + fromY },
      { x: at.x + SUPPLY_LANE_X[lane], y: at.y + railY },
      { x: at.x + 0.6, y: at.y + railY },
    ],
  });
  return [lead('+', 7, 2, 1), lead('-', 8, 1, 0), lead('+', 11, 17, 1), lead('-', 12, 18, 0)];
}

/** World position of a hole, or null when its board is gone (a damaged file draws what it can). */
export function holeAt(doc: Boards, hole: Hole): Point | null {
  return doc.boards.some((b) => b.id === hole.board) ? holeWorld(doc.boards, hole) : null;
}

function legPoints(doc: Boards, part: BbPart): Point[] | null {
  const pts: Point[] = [];
  for (const lead of partLeads(part)) {
    const p = holeAt(doc, lead.hole);
    if (!p) return null;
    pts.push(p);
  }
  return pts.length > 0 ? pts : null;
}

export function dipPinCount(part: DipPart): number | null {
  const pkg = getPackage(part.part)?.package;
  return pkg ? dipPinCountOf(pkg) : null;
}

/** The chip body between its two pin rows; null in the tray or with a missing board. */
export function dipBody(doc: Boards, part: DipPart): Rect | null {
  const pins = dipPinCount(part);
  if (!part.seat || !pins) return null;
  const [up, lo] = part.seat.rows;
  const a = holeAt(doc, { board: part.seat.board, col: part.seat.col, row: up });
  const b = holeAt(doc, { board: part.seat.board, col: part.seat.col + pins / 2 - 1, row: lo });
  if (!a || !b) return null;
  return {
    x: a.x - DIP_OVERHANG,
    y: a.y + DIP_PIN_GAP,
    w: b.x - a.x + 2 * DIP_OVERHANG,
    h: b.y - a.y - 2 * DIP_PIN_GAP,
  };
}

export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/** The raised body of a seated part that stands over jumpers; null for a flat or unseated one. */
export function standingBody(doc: Boards, part: BbPart): Rect | null {
  switch (part.kind) {
    case 'dip':
      return dipBody(doc, part);
    case 'switch': {
      const pts = legPoints(doc, part);
      if (!pts) return null;
      const xs = pts.map((p) => p.x);
      const x = Math.min(...xs) - DIP_OVERHANG;
      return { x, y: pts[0]!.y - 0.45, w: Math.max(...xs) + DIP_OVERHANG - x, h: 0.9 };
    }
    case 'button': {
      const pts = legPoints(doc, part);
      if (!pts || pts.length < 2) return null;
      const m = midpoint(pts[0]!, pts[1]!);
      return { x: m.x - BUTTON_SIZE / 2, y: m.y - BUTTON_SIZE / 2, w: BUTTON_SIZE, h: BUTTON_SIZE };
    }
    default:
      return null;
  }
}

export function ledCentre(doc: Boards, part: LedPart): Point | null {
  const pts = legPoints(doc, part);
  return pts && pts.length === 2 ? midpoint(pts[0]!, pts[1]!) : null;
}

/** Ends then bends then ends, in world units; null when an end hole's board is missing. */
export function jumperPoints(doc: Boards, j: Jumper): Point[] | null {
  const a = holeAt(doc, j.a);
  const b = holeAt(doc, j.b);
  return a && b ? [a, ...j.bends, b] : null;
}

/** Every hole holding a lead (a pin, a leg, a jumper end), as hole keys. */
export function occupiedHoles(doc: Breadboard): Set<string> {
  const out = new Set<string>();
  for (const part of doc.parts) for (const lead of partLeads(part)) out.add(holeKey(lead.hole));
  for (const j of doc.jumpers) {
    out.add(holeKey(j.a));
    out.add(holeKey(j.b));
  }
  return out;
}

/** Everything drawn, as one world rect, for fit; null for a document with no board. */
export function breadboardBounds(doc: Breadboard): Rect | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const take = (r: Rect): void => {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  };
  for (const board of doc.boards) {
    take(boardRect(board));
    if (!hasLeftNeighbour(doc.boards, board)) take(supplyRect(board));
  }
  if (!Number.isFinite(minX)) return null;
  for (const j of doc.jumpers) for (const p of j.bends) take({ x: p.x, y: p.y, w: 0, h: 0 });
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function partHit(doc: Breadboard, part: BbPart, p: Point): boolean {
  switch (part.kind) {
    case 'dip':
    case 'switch': {
      const body = standingBody(doc, part);
      return body !== null && rectContains(body, p);
    }
    case 'button': {
      const body = standingBody(doc, part);
      if (body && rectContains(body, p)) return true;
      const pts = legPoints(doc, part);
      return pts !== null && pts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.3);
    }
    case 'led': {
      const pts = legPoints(doc, part);
      if (!pts || pts.length < 2) return false;
      const m = midpoint(pts[0]!, pts[1]!);
      return (
        Math.hypot(m.x - p.x, m.y - p.y) <= LED_RADIUS + 0.15 ||
        distanceToPolyline(p, [pts[0]!, m]) <= 0.25 ||
        distanceToPolyline(p, [m, pts[1]!]) <= 0.25
      );
    }
    case 'resistor': {
      const pts = legPoints(doc, part);
      return pts !== null && pts.length === 2 && distanceToPolyline(p, pts) <= 0.35;
    }
  }
}

const PART_DRAW_ORDER = ['resistor', 'dip', 'led', 'switch', 'button'] as const;

/** Parts bottom to top: by kind, then list order. The one order draw and hit-testing share. */
export function partsInDrawOrder(parts: readonly BbPart[]): BbPart[] {
  return PART_DRAW_ORDER.flatMap((kind) => parts.filter((p) => p.kind === kind));
}

/** The topmost seated part under `p`, or null. */
export function partAt(doc: Breadboard, p: Point): BbPart | null {
  const ordered = partsInDrawOrder(doc.parts);
  for (let i = ordered.length - 1; i >= 0; i--) {
    const part = ordered[i]!;
    if (partHit(doc, part, p)) return part;
  }
  return null;
}

/** A jumper whose drawn curve passes within `tol` of `p`; the selected one wins, then the topmost. */
export function jumperAt(
  doc: Breadboard,
  p: Point,
  selectedId: string | null = null,
  tol = JUMPER_HIT,
): Jumper | null {
  const hit = (j: Jumper): boolean => {
    const pts = jumperPoints(doc, j);
    return pts !== null && distanceToPolyline(p, sampleJumper(pts)) <= tol;
  };
  const selected = selectedId ? doc.jumpers.find((j) => j.id === selectedId) : undefined;
  if (selected && hit(selected)) return selected;
  for (let i = doc.jumpers.length - 1; i >= 0; i--) {
    const j = doc.jumpers[i]!;
    if (j !== selected && hit(j)) return j;
  }
  return null;
}

/** A jumper hit at `p` inside a chip body: its dashed x-ray takes the press, the rest of the body is the chip's. */
export function jumperUnderChipAt(
  doc: Breadboard,
  p: Point,
  selectedId: string | null = null,
): Jumper | null {
  const inBody = doc.parts.some((part) => {
    const body = part.kind === 'dip' ? dipBody(doc, part) : null;
    return body !== null && rectContains(body, p);
  });
  return inBody ? jumperAt(doc, p, selectedId) : null;
}

/** Index into `jumper.bends` of the handle under `p`, or null. */
export function bendAt(jumper: Jumper, p: Point, tol = BEND_HIT): number | null {
  let best: number | null = null;
  let bestD = tol;
  jumper.bends.forEach((b, i) => {
    const d = Math.hypot(b.x - p.x, b.y - p.y);
    if (d <= bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

/** Where a new bend dropped at `p` belongs in `bends`: the index of the straight run nearest it. */
export function bendInsertIndex(points: readonly Point[], p: Point): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < points.length - 1; i++) {
    const d = distanceToPolyline(p, [points[i]!, points[i + 1]!]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}
