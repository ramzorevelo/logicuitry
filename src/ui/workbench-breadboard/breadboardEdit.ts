// Pure breadboard edits and lookups the store and the view share: where a part lands
// under the cursor, the default jumper colour, the net a hole is on, and the key grammar.

import {
  BOARD_HEIGHT,
  boardWidth,
  COLUMNS,
  dipPinCountOf,
  dipRowPairs,
  dipWidthOf,
  holeKey,
  holeWorld,
  nearestHole,
  partLeads,
  ROW_Y,
} from '../../core/breadboard/geometry';
import { bbLeads, bbNetlists } from '../../core/breadboard/netlist';
import type {
  BbBoard,
  BbPart,
  BoardSize,
  Breadboard,
  DipPart,
  DipSeat,
  Hole,
  JumperColor,
  SwitchSeat,
} from '../../core/breadboard/types';
import type { Point } from '../../core/model/types';
import { getPackage } from '../../core/parts/packages';
import { jumperAt, jumperUnderChipAt, partAt } from '../../render/breadboard/layout';
import { historyKey } from '../menu/shortcuts';
import type { BbSelection } from './breadboardStore';

/** Hole picking takes the nearest hole within half a pitch. */
export const HOLE_PICK = 0.5;

/** What a select press at `p` picks: the selected jumper first so its bends stay reachable, a
 *  jumper seen through a chip, parts, jumpers, then a board only away from every hole. */
export function selectionAt(doc: Breadboard, p: Point, selectedJumper: string | null): BbSelection {
  if (selectedJumper && jumperAt(doc, p, selectedJumper)?.id === selectedJumper)
    return { kind: 'jumper', id: selectedJumper };
  const under = jumperUnderChipAt(doc, p);
  if (under) return { kind: 'jumper', id: under.id };
  const part = partAt(doc, p);
  if (part) return { kind: 'part', id: part.id };
  const j = jumperAt(doc, p);
  if (j) return { kind: 'jumper', id: j.id };
  if (nearestHole(doc.boards, p, HOLE_PICK)) return null;
  const board = boardUnder(doc.boards, p);
  return board ? { kind: 'board', id: board.id } : null;
}

export function boardUnder(boards: readonly BbBoard[], p: Point): BbBoard | null {
  for (const b of boards) {
    const w = boardWidth(b.size);
    if (p.x >= b.at.x && p.x <= b.at.x + w && p.y >= b.at.y && p.y <= b.at.y + BOARD_HEIGHT)
      return b;
  }
  return null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Where a DIP centred on `p` seats: the nearest legal row pair, columns clamped onto the board. */
export function dipSeatAt(
  boards: readonly BbBoard[],
  part: DipPart,
  p: Point,
  rot: 0 | 180,
): DipSeat | null {
  const pkg = getPackage(part.part)?.package;
  const board = boardUnder(boards, p);
  if (!pkg || !board) return null;
  const half = dipPinCountOf(pkg) / 2;
  const lx = p.x - board.at.x;
  const ly = p.y - board.at.y;
  const col = clamp(Math.round(lx - (half - 1) / 2), 1, COLUMNS[board.size] - half + 1);
  let best = dipRowPairs(dipWidthOf(pkg))[0]!;
  let bestD = Infinity;
  for (const pair of dipRowPairs(dipWidthOf(pkg))) {
    const d = Math.abs((ROW_Y[pair[0]] + ROW_Y[pair[1]]) / 2 - ly);
    if (d < bestD) {
      bestD = d;
      best = pair;
    }
  }
  return { board: board.id, col, rows: best, rot };
}

/** A slide switch whose middle leg is the hole nearest `p`. */
export function switchSeatAt(
  boards: readonly BbBoard[],
  p: Point,
  rot: 0 | 180,
): SwitchSeat | null {
  const hole = nearestHole(boards, p, HOLE_PICK);
  const board = hole && boards.find((b) => b.id === hole.board);
  if (!hole || !board) return null;
  return {
    board: hole.board,
    col: clamp(hole.col - 1, 1, COLUMNS[board.size] - 2),
    row: hole.row,
    rot,
  };
}

/** Every lead of a seated part moved by a whole-pitch world delta; null if one lands off a hole. */
export function shiftLegs(
  boards: readonly BbBoard[],
  legs: readonly Hole[],
  d: Point,
): Hole[] | null {
  const out: Hole[] = [];
  for (const h of legs) {
    const w = holeWorld(boards, h);
    const moved = nearestHole(boards, { x: w.x + d.x, y: w.y + d.y }, 0.01);
    if (!moved) return null;
    out.push(moved);
  }
  return out;
}

/** World point a seated part is dragged by: its body centre, or the midpoint of its leads. */
export function partAnchor(boards: readonly BbBoard[], part: BbPart): Point | null {
  const leads = partLeads(part);
  if (leads.length === 0) return null;
  const pts = leads.map((l) => holeWorld(boards, l.hole));
  const xs = pts.map((q) => q.x);
  const ys = pts.map((q) => q.y);
  return {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  };
}

/** `part` as it would sit with its anchor at `p`; null where it cannot be shown at all. */
export function partMovedTo(
  boards: readonly BbBoard[],
  part: BbPart,
  p: Point,
  from: Point,
): BbPart | null {
  switch (part.kind) {
    case 'dip': {
      const seat = dipSeatAt(boards, part, p, part.seat?.rot ?? 0);
      return seat ? { ...part, seat } : null;
    }
    case 'switch': {
      const seat = switchSeatAt(boards, p, part.seat?.rot ?? 0);
      return seat ? { ...part, seat } : null;
    }
    default: {
      if (!part.legs) return null;
      const d = { x: Math.round(p.x - from.x), y: Math.round(p.y - from.y) };
      const legs = shiftLegs(boards, part.legs, d);
      return legs ? ({ ...part, legs: [legs[0]!, legs[1]!] } as BbPart) : null;
    }
  }
}

/** The same part turned round: a DIP or switch by 180 degrees, a two-leg part with its legs swapped. */
export function rotatedPart(part: BbPart): BbPart {
  switch (part.kind) {
    case 'dip':
      return part.seat
        ? { ...part, seat: { ...part.seat, rot: part.seat.rot === 0 ? 180 : 0 } }
        : part;
    case 'switch':
      return part.seat
        ? { ...part, seat: { ...part.seat, rot: part.seat.rot === 0 ? 180 : 0 } }
        : part;
    default:
      return part.legs ? ({ ...part, legs: [part.legs[1], part.legs[0]] } as BbPart) : part;
  }
}

/** The part back in the tray: no seat, no legs. */
export function unseated(part: BbPart): BbPart {
  const copy = { ...part } as Partial<Record<'seat' | 'legs', unknown>> & BbPart;
  delete copy.seat;
  delete copy.legs;
  return copy;
}

/** Red on the VCC net, black on GND, else the last colour used. */
export function defaultJumperColor(
  doc: Pick<Breadboard, 'boards' | 'parts' | 'jumpers'>,
  ends: readonly Hole[],
  last: JumperColor,
): JumperColor {
  const nl = bbNetlists(doc).conductive;
  const supplies = ends.map((h) => {
    const net = nl.netOf(h);
    return net === undefined ? undefined : nl.nets[net]!.supply;
  });
  if (supplies.includes('VCC')) return 'red';
  if (supplies.includes('GND')) return 'black';
  return last;
}

/** The snapshot net a hole belongs to on the board as wired, or the rail's name. */
export function netNameAt(doc: Breadboard, hole: Hole): string | null {
  const nl = bbNetlists(doc).checklist;
  const net = nl.netOf(hole);
  if (net === undefined) return null;
  const supply = nl.nets[net]!.supply;
  if (supply === 'short') return 'VCC and GND shorted';
  if (supply) return supply;
  const leadNet = new Map<string, number | undefined>();
  for (const l of bbLeads(doc)) leadNet.set(`${l.part.id}.${l.pin}`, nl.netOf(l.hole));
  const names = doc.snapshot.nets
    .filter((n) => n.endpoints.some((e) => leadNet.get(`${e.part}.${e.pin}`) === net))
    .map((n) => n.name);
  return names.length > 0 ? names.join(', ') : null;
}

/** Holes of every seated endpoint of a snapshot net, for the ratsnest rings. */
export function netEndHoles(doc: Breadboard, name: string): Hole[] {
  const net = doc.snapshot.nets.find((n) => n.name === name);
  if (!net) return [];
  const want = new Set(net.endpoints.map((e) => `${e.part}.${e.pin}`));
  const seen = new Set<string>();
  const out: Hole[] = [];
  for (const l of bbLeads(doc)) {
    if (!want.has(`${l.part.id}.${l.pin}`) || seen.has(holeKey(l.hole))) continue;
    seen.add(holeKey(l.hole));
    out.push(l.hole);
  }
  return out;
}

/** The next free designator with this prefix: R1, R2, ... */
export function nextId(taken: Iterable<string>, prefix: string): string {
  const used = new Set(taken);
  let n = 1;
  while (used.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** A new board snapped to the right edge of the rightmost one, top edges level. */
export function boardToAdd(boards: readonly BbBoard[], size: BoardSize, railGap: boolean): BbBoard {
  const id = nextId(
    boards.map((b) => b.id),
    'B',
  );
  const right = [...boards].sort(
    (a, b) => b.at.x + boardWidth(b.size) - (a.at.x + boardWidth(a.size)),
  )[0];
  const at = right ? { x: right.at.x + boardWidth(right.size), y: right.at.y } : { x: 0, y: 0 };
  return { id, size, at, ...(size === 'full' ? { railGap } : {}) };
}

/** True when no lead or jumper end sits on the board. */
export function boardEmpty(doc: Pick<Breadboard, 'parts' | 'jumpers'>, id: string): boolean {
  if (doc.jumpers.some((j) => j.a.board === id || j.b.board === id)) return false;
  return !doc.parts.some((p) => partLeads(p).some((l) => l.hole.board === id));
}

/** The document with board `id` moved to `at`: holes are board-relative, so seated parts
 *  ride along, and bends of jumpers wholly on it shift with it. */
export function withBoardAt(doc: Breadboard, id: string, at: Point): Breadboard {
  const board = doc.boards.find((b) => b.id === id);
  if (!board) return doc;
  const dx = at.x - board.at.x;
  const dy = at.y - board.at.y;
  return {
    ...doc,
    boards: doc.boards.map((b) => (b.id === id ? { ...b, at } : b)),
    jumpers: doc.jumpers.map((j) =>
      j.a.board === id && j.b.board === id && j.bends.length > 0
        ? { ...j, bends: j.bends.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
        : j,
    ),
  };
}

/** Deep equality of plain JSON-shaped values; shared references short-cut, so an edit costs only what it touched. */
export function sameStructure(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  return ka.every((k) => Object.hasOwn(rb, k) && sameStructure(ra[k], rb[k]));
}

export type BbKeyAction =
  | 'select'
  | 'jumper'
  | 'rotate'
  | 'delete'
  | 'power'
  | 'gateStep'
  | 'cancel'
  | 'fit'
  | 'undo'
  | 'redo';

type KeyLike = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

/** The breadboard's own keys. T, P, Ctrl+S, Ctrl+O and Ctrl+E stay with the shell. */
export function breadboardKeyAction(e: KeyLike): BbKeyAction | null {
  const history = historyKey(e);
  if (history) return history;
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  switch (e.key) {
    case '1':
      return 'select';
    case '2':
    case 'w':
    case 'W':
      return 'jumper';
    case 'r':
    case 'R':
      return 'rotate';
    case 'Delete':
    case 'Backspace':
      return 'delete';
    case ' ':
      return 'power';
    case '.':
      return 'gateStep';
    case 'Escape':
      return 'cancel';
    case 'Home':
      return 'fit';
    default:
      return null;
  }
}
