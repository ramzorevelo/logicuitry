// Solderless-board geometry in pitch units (0.1 in): holes, the metal strips that join them, and
// where each part's leads land.

import type { Point } from '../model/types';
import { getPackage } from '../parts/packages';
import type {
  BbBoard,
  BbPart,
  BoardSize,
  DipSeat,
  Hole,
  HoleRow,
  RailId,
  RowLetter,
  SwitchSeat,
} from './types';

export const LOW_ROWS: readonly RowLetter[] = ['a', 'b', 'c', 'd', 'e'];
export const HIGH_ROWS: readonly RowLetter[] = ['f', 'g', 'h', 'i', 'j'];
export const RAILS: readonly RailId[] = ['T-', 'T+', 'B+', 'B-'];

/** Board-local y per row. f to e is 3: the 0.3 in channel; every other step is one pitch. */
export const ROW_Y: Readonly<Record<HoleRow, number>> = {
  'T-': 1,
  'T+': 2,
  j: 4,
  i: 5,
  h: 6,
  g: 7,
  f: 8,
  e: 11,
  d: 12,
  c: 13,
  b: 14,
  a: 15,
  'B+': 17,
  'B-': 18,
};

/** The centre-channel band under a DIP, board-local, centred between rows f and e. */
export const CHANNEL_BAND = { y: (ROW_Y.f + ROW_Y.e) / 2 - 0.35, h: 0.7 } as const;

export const BOARD_HEIGHT = 19;
export const COLUMNS: Readonly<Record<BoardSize, number>> = { half: 30, full: 60 };
/** Column x is the column number, so a board spans one blank pitch either side. */
export const boardWidth = (size: BoardSize): number => COLUMNS[size] + 2;

export const isRail = (row: HoleRow): row is RailId => row.length === 2;
export const railPolarity = (row: RailId): '+' | '-' => (row[1] === '+' ? '+' : '-');

/** Rail holes come in fives: every sixth column has none (25 per half-board rail, 50 per full). */
export const railHasHole = (col: number): boolean => col % 6 !== 0;

/** The full board's rails split between these columns when the mid-gap preference is on. */
const RAIL_GAP_AFTER = 30;

export function boardHoles(board: BbBoard): Hole[] {
  const out: Hole[] = [];
  for (let col = 1; col <= COLUMNS[board.size]; col++) {
    for (const row of [...HIGH_ROWS, ...LOW_ROWS]) out.push({ board: board.id, col, row });
    if (railHasHole(col)) for (const row of RAILS) out.push({ board: board.id, col, row });
  }
  return out;
}

export function isHole(boards: readonly BbBoard[], h: Hole): boolean {
  const board = boards.find((b) => b.id === h.board);
  if (!board || !Number.isInteger(h.col) || h.col < 1 || h.col > COLUMNS[board.size]) return false;
  if (!(h.row in ROW_Y)) return false;
  return !isRail(h.row) || railHasHole(h.col);
}

export const holeKey = (h: Hole): string => `${h.board}/${h.col}${h.row}`;

export function parseHoleKey(key: string): Hole {
  const m = /^(.+)\/(\d+)(T[+-]|B[+-]|[a-j])$/.exec(key);
  if (!m) throw new Error(`Not a hole key: ${key}`);
  return { board: m[1]!, col: Number(m[2]), row: m[3] as HoleRow };
}

export const sameHole = (a: Hole, b: Hole): boolean =>
  a.board === b.board && a.col === b.col && a.row === b.row;

/** `5e`, or `B2 5e` once a document has more than one board. */
export function holeLabel(h: Hole, multiBoard: boolean): string {
  const local = isRail(h.row) ? `${h.row} rail col ${h.col}` : `${h.col}${h.row}`;
  return multiBoard ? `${h.board} ${local}` : local;
}

export function holeLocal(h: Hole): Point {
  return { x: h.col, y: ROW_Y[h.row] };
}

export function holeWorld(boards: readonly BbBoard[], h: Hole): Point {
  const board = boards.find((b) => b.id === h.board);
  if (!board) throw new Error(`No board ${h.board}`);
  return { x: board.at.x + h.col, y: board.at.y + ROW_Y[h.row] };
}

/** Nearest hole within `radius` pitch of a world point, or null. */
export function nearestHole(boards: readonly BbBoard[], p: Point, radius: number): Hole | null {
  let best: Hole | null = null;
  let bestD = radius;
  for (const board of boards) {
    const lx = p.x - board.at.x;
    const ly = p.y - board.at.y;
    if (
      lx < -radius ||
      ly < -radius ||
      lx > boardWidth(board.size) + radius ||
      ly > BOARD_HEIGHT + radius
    ) {
      continue;
    }
    for (const h of boardHoles(board)) {
      const d = Math.hypot(h.col - lx, ROW_Y[h.row] - ly);
      if (d <= bestD) {
        bestD = d;
        best = h;
      }
    }
  }
  return best;
}

export function snapHalfPitch(p: Point): Point {
  return { x: Math.round(p.x * 2) / 2, y: Math.round(p.y * 2) / 2 };
}

/** Id of the metal strip under a hole: five terminal holes, or a whole rail (a half rail with the gap). */
export function stripOf(h: Hole, board: BbBoard): string {
  if (isRail(h.row)) {
    const split = board.railGap === true && board.size === 'full';
    return split
      ? `${h.board}/${h.row}${h.col <= RAIL_GAP_AFTER ? '<' : '>'}`
      : `${h.board}/${h.row}`;
  }
  return `${h.board}/${h.col}${LOW_ROWS.includes(h.row) ? 'a' : 'f'}`;
}

export function stripHoles(board: BbBoard, strip: string): Hole[] {
  return boardHoles(board).filter((h) => stripOf(h, board) === strip);
}

/** The supply clips onto each rail's left end, so with the mid-gap a right half is fed only through a bridge. */
export function supplyStrips(boards: readonly BbBoard[]): { vcc: string[]; gnd: string[] } {
  const vcc: string[] = [];
  const gnd: string[] = [];
  for (const board of boards) {
    for (const row of RAILS) {
      const strip = stripOf({ board: board.id, col: 1, row }, board);
      (railPolarity(row) === '+' ? vcc : gnd).push(strip);
    }
  }
  return { vcc, gnd };
}

export function dipPinCountOf(pkg: string): number {
  return Number.parseInt(pkg.replace(/\D/g, ''), 10);
}

/** Row spacing in pitch: 3 for 300 mil, 6 for a `W` (600 mil) package. */
export function dipWidthOf(pkg: string): number {
  return pkg.endsWith('W') ? 6 : 3;
}

/** Every [upper, lower] terminal row pair a DIP of this width can seat in, across the channel or not. */
export function dipRowPairs(width: number): [RowLetter, RowLetter][] {
  const rows = [...HIGH_ROWS, ...LOW_ROWS];
  const pairs: [RowLetter, RowLetter][] = [];
  for (const up of rows) {
    for (const lo of rows) if (ROW_Y[lo] - ROW_Y[up] === width) pairs.push([up, lo]);
  }
  return pairs;
}

/** Hole of `pin` (1-based). At rot 0 pin 1 is the low column on the lower row; rot 180 turns the whole chip. */
export function dipPinHole(seat: DipSeat, pinCount: number, pin: number): Hole {
  const half = pinCount / 2;
  const [up, lo] = seat.rows;
  const k = pin <= half ? pin : pin - half;
  if (seat.rot === 0) {
    return pin <= half
      ? { board: seat.board, col: seat.col + k - 1, row: lo }
      : { board: seat.board, col: seat.col + half - k, row: up };
  }
  return pin <= half
    ? { board: seat.board, col: seat.col + half - k, row: up }
    : { board: seat.board, col: seat.col + k - 1, row: lo };
}

/** Index 0 is pin 1. */
export function dipPinHoles(seat: DipSeat, pinCount: number): Hole[] {
  return Array.from({ length: pinCount }, (_, i) => dipPinHole(seat, pinCount, i + 1));
}

/** Index 0 is leg 1. */
export function switchLegHoles(seat: SwitchSeat): Hole[] {
  const cols = seat.rot === 0 ? [0, 1, 2] : [2, 1, 0];
  return cols.map((d) => ({ board: seat.board, col: seat.col + d, row: seat.row }));
}

export interface Lead {
  pin: string;
  hole: Hole;
}

/** Every lead a seated part puts in a hole; empty for a part in the tray. */
export function partLeads(part: BbPart): Lead[] {
  switch (part.kind) {
    case 'dip': {
      const pkg = getPackage(part.part)?.package;
      if (!part.seat || !pkg) return [];
      return dipPinHoles(part.seat, dipPinCountOf(pkg)).map((hole, i) => ({
        pin: String(i + 1),
        hole,
      }));
    }
    case 'switch':
      return part.seat
        ? switchLegHoles(part.seat).map((hole, i) => ({ pin: String(i + 1), hole }))
        : [];
    case 'led':
      return part.legs
        ? [
            { pin: 'A', hole: part.legs[0] },
            { pin: 'K', hole: part.legs[1] },
          ]
        : [];
    case 'button':
    case 'resistor':
      return part.legs ? part.legs.map((hole, i) => ({ pin: String(i + 1), hole })) : [];
  }
}

export const isSeated = (part: BbPart): boolean =>
  part.kind === 'dip' || part.kind === 'switch' ? part.seat !== undefined : part.legs !== undefined;
