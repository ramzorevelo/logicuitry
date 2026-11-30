// Canvas 2D drawing of the breadboard view. Everything is drawn in world pitch units under one
// transform; widths that must stay readable at any zoom are divided by the zoom.

import { jumperPath, type PathCmd } from '../../core/breadboard/curve';
import {
  boardHoles,
  CHANNEL_BAND,
  COLUMNS,
  dipPinHoles,
  holeKey,
  partLeads,
  ROW_Y,
  switchLegHoles,
} from '../../core/breadboard/geometry';
import type {
  BbBoard,
  BbPart,
  Breadboard,
  DipPart,
  Hole,
  JumperColor,
  LedPart,
  ResistorPart,
} from '../../core/breadboard/types';
import type { Point } from '../../core/model/types';
import { paintEmission, paintLens } from '../glyphs/relief';
import type { Rect, Viewport } from '../scene';
import { isLedColor, schematicTheme, signalStyle, type SignalState, type Theme } from '../theme';
import {
  boardRect,
  dipBody,
  dipPinCount,
  hasLeftNeighbour,
  holeAt,
  jumperPoints,
  LED_RADIUS,
  midpoint,
  occupiedHoles,
  partsInDrawOrder,
  standingBody,
  supplyFeeds,
  supplyRect,
} from './layout';
import { resistorBands } from './resistorBands';

export interface GhostPart {
  kind: 'part';
  /** The part as it would sit, with its seat or legs already set where the cursor is. */
  part: BbPart;
  invalid?: boolean;
}

export interface GhostJumper {
  kind: 'jumper';
  /** World points: first end, bends, then the cursor or the hole it snaps to. */
  points: Point[];
  color: JumperColor;
  invalid?: boolean;
}

/** What the caller knows and the drawing does not compute: netlist results and interaction state. */
export interface BreadboardViewState {
  /** Holes of the hovered strip, each ringed. */
  hoverHoles?: readonly Hole[];
  /** A part id or jumper id. */
  selection?: string | null;
  /** Signal per jumper id; null when unpowered or the Signals toggle is off. */
  jumperSignal?: ReadonlyMap<string, SignalState> | null;
  litLeds?: ReadonlySet<string>;
  /** Leg (1 or 3) each switch's common is joined to; absent means 1. */
  switchThrow?: ReadonlyMap<string, 1 | 3>;
  pressedButtons?: ReadonlySet<string>;
  /** Dashed missing-connection lines. */
  ratsnest?: readonly (readonly [Hole, Hole])[];
  /** Holes the ratsnest net owns, each ringed. */
  ratsnestEnds?: readonly Hole[];
  ghost?: GhostPart | GhostJumper | null;
  /** Jumpers under chip bodies show through dashed. Default on. */
  xray?: boolean;
}

export interface BreadboardDrawParams extends BreadboardViewState {
  doc: Breadboard;
  viewport: Viewport;
  dpr: number;
  /** CSS size of the canvas; when given the paper is painted first. */
  size?: { w: number; h: number };
}

/** Pinned to the schematic's unscaled text, so presentation mode never moves a hole. */
export const breadboardTheme = schematicTheme;

const HOLE_SIZE = 0.28;
const PART_ALPHA_GHOST = 0.55;
const SHEATH_EDGE = 0.42;
const SHEATH = 0.3;
const CORE = 0.1;
const BEND_HANDLE = 0.22;
const COLUMN_PRINT_ROWS = [3.25, 16.1] as const;
const RAIL_STRIPES = [
  [0.45, 'neg'],
  [2.55, 'pos'],
  [16.45, 'pos'],
  [18.55, 'neg'],
] as const;
const MIN_TEXT_PX = 5;

interface Pen {
  ctx: CanvasRenderingContext2D;
  theme: Theme;
  zoom: number;
  /** One device-independent pixel in world units, scaled up by presentation strokes. */
  hair: number;
}

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function tracePath(ctx: CanvasRenderingContext2D, cmds: readonly PathCmd[]): void {
  ctx.beginPath();
  for (const c of cmds) {
    if (c.kind === 'M') ctx.moveTo(c.p.x, c.p.y);
    else if (c.kind === 'L') ctx.lineTo(c.p.x, c.p.y);
    else ctx.quadraticCurveTo(c.c.x, c.c.y, c.p.x, c.p.y);
  }
}

function text(
  pen: Pen,
  s: string,
  at: Point,
  size: number,
  color: string,
  align: CanvasTextAlign = 'center',
): void {
  if (size * pen.zoom < MIN_TEXT_PX) return;
  const { ctx } = pen;
  ctx.font = `${size}px ${pen.theme.fonts.mono}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(s, at.x, at.y);
}

function shadeBody(pen: Pen, r: Rect, radius: number): void {
  if (pen.theme.lod === 'flat') return;
  const { ctx, theme } = pen;
  ctx.save();
  ctx.beginPath();
  roundedRect(ctx, r.x, r.y, r.w, r.h, radius);
  ctx.clip();
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = theme.bb.chipPrint;
  ctx.fillRect(r.x, r.y, r.w, r.h * 0.5);
  ctx.globalAlpha = 0.3;
  ctx.fillStyle = theme.bb.hole;
  ctx.fillRect(r.x, r.y + r.h * 0.5, r.w, r.h * 0.5);
  ctx.restore();
}

function drawSupply(pen: Pen, board: BbBoard): void {
  const { ctx, theme } = pen;
  const r = supplyRect(board);
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.fillStyle = theme.colors.surface;
  ctx.fill();
  ctx.strokeStyle = theme.colors.line;
  ctx.lineWidth = pen.hair;
  ctx.stroke();
  text(pen, '5 V', { x: r.x + r.w / 2, y: r.y + r.h * 0.42 }, 0.55, theme.colors.ink);
  text(pen, 'supply', { x: r.x + r.w / 2, y: r.y + r.h * 0.58 }, 0.38, theme.colors.muted);
  ctx.lineWidth = Math.max(0.1, pen.hair);
  ctx.lineJoin = 'round';
  for (const feed of supplyFeeds(board)) {
    ctx.strokeStyle = feed.polarity === '+' ? theme.bb.pos : theme.bb.neg;
    ctx.beginPath();
    feed.points.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
  }
}

function drawBoardBody(pen: Pen, board: BbBoard, occupied: ReadonlySet<string>): void {
  const { ctx, theme } = pen;
  const r = boardRect(board);
  ctx.beginPath();
  roundedRect(ctx, r.x + 0.1, r.y, r.w - 0.2, r.h, 0.3);
  ctx.fillStyle = theme.bb.body;
  ctx.fill();
  ctx.strokeStyle = theme.bb.edge;
  ctx.lineWidth = pen.hair * 1.5;
  ctx.stroke();

  ctx.fillStyle = theme.bb.channel;
  ctx.fillRect(r.x + 0.1, r.y + CHANNEL_BAND.y, r.w - 0.2, CHANNEL_BAND.h);

  ctx.lineWidth = Math.max(0.06, pen.hair);
  for (const [y, pol] of RAIL_STRIPES) {
    ctx.strokeStyle = theme.bb[pol];
    ctx.beginPath();
    ctx.moveTo(r.x + 0.5, r.y + y);
    ctx.lineTo(r.x + r.w - 0.5, r.y + y);
    ctx.stroke();
  }

  const size = 0.42;
  const cols = COLUMNS[board.size];
  for (let c = 1; c <= cols; c++) {
    if (c !== 1 && c % 5 !== 0) continue;
    for (const y of COLUMN_PRINT_ROWS)
      text(pen, String(c), { x: r.x + c, y: r.y + y }, size, theme.bb.print);
  }
  for (const row of ['j', 'i', 'h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'] as const)
    text(pen, row, { x: r.x + 0.62, y: r.y + ROW_Y[row] }, size, theme.bb.print);
  for (const [sign, rail] of [
    ['-', 'T-'],
    ['+', 'T+'],
    ['+', 'B+'],
    ['-', 'B-'],
  ] as const)
    text(
      pen,
      sign,
      { x: r.x + 0.55, y: r.y + ROW_Y[rail] },
      0.5,
      sign === '+' ? theme.bb.pos : theme.bb.neg,
    );

  const holes = boardHoles(board);
  for (const dim of [false, true]) {
    ctx.beginPath();
    for (const h of holes) {
      if (occupied.has(holeKey(h)) !== dim) continue;
      const p = holeAt({ boards: [board] }, h)!;
      roundedRect(ctx, p.x - HOLE_SIZE / 2, p.y - HOLE_SIZE / 2, HOLE_SIZE, HOLE_SIZE, 0.05);
    }
    ctx.globalAlpha = dim ? 0.35 : 0.85;
    ctx.fillStyle = theme.bb.hole;
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function ring(pen: Pen, p: Point, half: number, color: string): void {
  const { ctx } = pen;
  ctx.beginPath();
  roundedRect(ctx, p.x - half, p.y - half, half * 2, half * 2, 0.1);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.07, pen.hair * 1.4);
  ctx.stroke();
}

interface JumperLook {
  color: JumperColor;
  signal?: SignalState | undefined;
  selected?: boolean | undefined;
  invalid?: boolean | undefined;
  alpha?: number | undefined;
}

function strokeJumper(pen: Pen, points: readonly Point[], look: JumperLook): void {
  const { ctx, theme } = pen;
  if (points.length < 2) return;
  const cmds = jumperPath(points);
  ctx.save();
  ctx.globalAlpha = look.alpha ?? 1;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  tracePath(ctx, cmds);
  ctx.strokeStyle = look.invalid
    ? theme.bb.invalid
    : look.selected
      ? theme.colors.accent
      : theme.bb.jumperEdge;
  ctx.lineWidth = look.selected || look.invalid ? SHEATH_EDGE + 0.1 : SHEATH_EDGE;
  ctx.stroke();
  ctx.strokeStyle = theme.bb.wires[look.color];
  ctx.lineWidth = SHEATH;
  ctx.stroke();
  if (look.signal) {
    const style = signalStyle(theme, look.signal);
    ctx.strokeStyle = style.color;
    ctx.lineWidth = Math.max(CORE, pen.hair);
    ctx.setLineDash(style.dashed ? [0.3, 0.2] : []);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.fillStyle = theme.bb.lead;
  for (const p of [points[0]!, points[points.length - 1]!]) {
    ctx.beginPath();
    ctx.arc(p.x, p.y, 0.12, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function selectedStroke(pen: Pen, selected: boolean): { color: string; width: number } {
  return selected
    ? { color: pen.theme.colors.accent, width: Math.max(0.09, pen.hair * 1.6) }
    : { color: pen.theme.bb.chipRim, width: pen.hair };
}

function drawDip(pen: Pen, doc: Breadboard, part: DipPart, selected: boolean): void {
  const { ctx, theme } = pen;
  const body = dipBody(doc, part);
  const pins = dipPinCount(part);
  if (!body || !pins || !part.seat) return;
  const mid = body.y + body.h / 2;
  ctx.fillStyle = theme.bb.lead;
  for (const hole of dipPinHoles(part.seat, pins)) {
    const p = holeAt(doc, hole);
    if (!p) continue;
    const top = p.y < mid;
    const y0 = top ? p.y - 0.1 : body.y + body.h - 0.1;
    const y1 = top ? body.y + 0.1 : p.y + 0.1;
    ctx.fillRect(p.x - 0.12, y0, 0.24, y1 - y0);
  }
  ctx.beginPath();
  roundedRect(ctx, body.x, body.y, body.w, body.h, 0.12);
  ctx.fillStyle = theme.bb.chipBody;
  ctx.fill();
  shadeBody(pen, body, 0.12);
  const edge = selectedStroke(pen, selected);
  ctx.beginPath();
  roundedRect(ctx, body.x, body.y, body.w, body.h, 0.12);
  ctx.strokeStyle = edge.color;
  ctx.lineWidth = edge.width;
  ctx.stroke();

  const reversed = part.seat.rot === 180;
  const notchX = reversed ? body.x + body.w : body.x;
  ctx.beginPath();
  ctx.arc(
    notchX,
    mid,
    0.28,
    reversed ? Math.PI / 2 : -Math.PI / 2,
    reversed ? -Math.PI / 2 : Math.PI / 2,
  );
  ctx.closePath();
  ctx.fillStyle = theme.bb.channel;
  ctx.fill();
  ctx.strokeStyle = theme.bb.chipRim;
  ctx.lineWidth = pen.hair;
  ctx.stroke();

  const pin1 = holeAt(doc, dipPinHoles(part.seat, pins)[0]!);
  if (pin1) {
    ctx.save();
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = theme.bb.chipPrint;
    ctx.beginPath();
    ctx.arc(pin1.x, pin1.y < mid ? body.y + 0.3 : body.y + body.h - 0.3, 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // A chip seated backwards reads backwards: the print turns with it.
  ctx.save();
  ctx.translate(body.x + body.w / 2, mid);
  if (reversed) ctx.rotate(Math.PI);
  text(pen, part.part, { x: 0, y: -0.1 }, 0.5, theme.bb.chipPrint);
  ctx.globalAlpha = 0.75;
  text(pen, part.id, { x: 0, y: 0.38 }, 0.38, theme.bb.chipPrint);
  ctx.restore();
}

function drawResistor(pen: Pen, doc: Breadboard, part: ResistorPart, selected: boolean): void {
  const { ctx, theme } = pen;
  const pts = partLeads(part).map((l) => holeAt(doc, l.hole));
  const [a, b] = pts;
  if (!a || !b) return;
  ctx.strokeStyle = theme.bb.lead;
  ctx.lineWidth = 0.12;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  const dist = Math.hypot(b.x - a.x, b.y - a.y);
  const len = Math.min(2.4, Math.max(0.8, dist * 0.6));
  const m = midpoint(a, b);
  ctx.save();
  ctx.translate(m.x, m.y);
  ctx.rotate(Math.atan2(b.y - a.y, b.x - a.x));
  ctx.beginPath();
  roundedRect(ctx, -len / 2, -0.28, len, 0.56, 0.25);
  ctx.fillStyle = theme.bb.resistor;
  ctx.fill();
  ctx.save();
  ctx.clip();
  const bands = resistorBands(part.ohms);
  [0.24, 0.38, 0.52, 0.8].forEach((f, i) => {
    ctx.fillStyle = theme.bb.bands[bands[i]!];
    ctx.fillRect(-len / 2 + len * f - 0.06, -0.3, 0.12, 0.6);
  });
  ctx.restore();
  ctx.beginPath();
  roundedRect(ctx, -len / 2, -0.28, len, 0.56, 0.25);
  ctx.strokeStyle = selected ? theme.colors.accent : theme.bb.resistorEdge;
  ctx.lineWidth = selected ? Math.max(0.09, pen.hair * 1.6) : pen.hair;
  ctx.stroke();
  ctx.restore();
  text(pen, part.id, { x: m.x, y: m.y - 0.62 }, 0.38, theme.colors.ink);
}

function drawLed(pen: Pen, doc: Breadboard, part: LedPart, lit: boolean, selected: boolean): void {
  const { ctx, theme } = pen;
  const [a, k] = partLeads(part).map((l) => holeAt(doc, l.hole));
  if (!a || !k) return;
  const m = midpoint(a, k);
  const name = isLedColor(part.color) ? part.color : 'red';
  ctx.strokeStyle = theme.bb.lead;
  ctx.lineWidth = 0.12;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(m.x, m.y);
  ctx.lineTo(k.x, k.y);
  ctx.stroke();
  const disc = (r: number) => () => ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
  if (lit) {
    ctx.save();
    ctx.globalAlpha = theme.bb.glowAlpha * 0.3;
    ctx.fillStyle = theme.ledEmission[name];
    ctx.beginPath();
    ctx.arc(m.x, m.y, LED_RADIUS * 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    paintEmission(ctx, theme, theme.ledEmission[name], disc(LED_RADIUS * 1.4));
  }
  paintLens(ctx, theme, theme.ledColors[name], lit, disc(LED_RADIUS));
  const edge = selectedStroke(pen, selected);
  ctx.strokeStyle = selected ? edge.color : theme.bb.jumperEdge;
  ctx.lineWidth = edge.width;
  ctx.stroke();
  if (theme.lod !== 'flat') {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = theme.bb.chipPrint;
    ctx.beginPath();
    ctx.arc(m.x - 0.13, m.y - 0.13, 0.11, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  // The flat on the cathode side of a real LED.
  const dx = k.x - m.x;
  const dy = k.y - m.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const fx = m.x + ux * LED_RADIUS * 0.8;
  const fy = m.y + uy * LED_RADIUS * 0.8;
  ctx.strokeStyle = theme.bb.jumperEdge;
  ctx.lineWidth = Math.max(0.06, pen.hair);
  ctx.beginPath();
  ctx.moveTo(fx - uy * 0.3, fy + ux * 0.3);
  ctx.lineTo(fx + uy * 0.3, fy - ux * 0.3);
  ctx.stroke();
  text(pen, part.id, { x: m.x + 0.7, y: m.y }, 0.38, theme.colors.ink, 'left');
}

function drawSwitch(
  pen: Pen,
  doc: Breadboard,
  part: BbPart,
  throwLeg: 1 | 3,
  selected: boolean,
): void {
  if (part.kind !== 'switch' || !part.seat) return;
  const { ctx, theme } = pen;
  const body = standingBody(doc, part);
  const legs = switchLegHoles(part.seat).map((h) => holeAt(doc, h));
  if (!body || legs.some((l) => !l)) return;
  ctx.beginPath();
  roundedRect(ctx, body.x, body.y, body.w, body.h, 0.1);
  ctx.fillStyle = theme.bb.chipBody;
  ctx.fill();
  shadeBody(pen, body, 0.1);
  const edge = selectedStroke(pen, selected);
  ctx.beginPath();
  roundedRect(ctx, body.x, body.y, body.w, body.h, 0.1);
  ctx.strokeStyle = edge.color;
  ctx.lineWidth = edge.width;
  ctx.stroke();
  const on = legs[throwLeg - 1]!;
  const other = legs[throwLeg === 1 ? 2 : 0]!;
  const left = Math.min(on!.x, other!.x) === on!.x;
  const kx = left ? on!.x - 0.18 : on!.x - 1 - 0.18;
  ctx.beginPath();
  roundedRect(ctx, kx, body.y + 0.18, 1.36, body.h - 0.36, 0.1);
  ctx.fillStyle = theme.bb.knob;
  ctx.fill();
  text(
    pen,
    part.id,
    { x: body.x + body.w / 2, y: body.y - 0.35 },
    0.42,
    theme.colors.ink,
    'center',
  );
}

function drawButton(
  pen: Pen,
  doc: Breadboard,
  part: BbPart,
  pressed: boolean,
  selected: boolean,
): void {
  if (part.kind !== 'button') return;
  const { ctx, theme } = pen;
  const body = standingBody(doc, part);
  const pts = partLeads(part).map((l) => holeAt(doc, l.hole));
  if (!body || !pts[0] || !pts[1]) return;
  ctx.strokeStyle = theme.bb.lead;
  ctx.lineWidth = 0.12;
  ctx.lineCap = 'round';
  for (const p of pts) {
    ctx.beginPath();
    ctx.moveTo(p!.x, p!.y);
    ctx.lineTo(body.x + body.w / 2, body.y + body.h / 2);
    ctx.stroke();
  }
  ctx.beginPath();
  roundedRect(ctx, body.x, body.y, body.w, body.h, 0.12);
  ctx.fillStyle = theme.bb.chipBody;
  ctx.fill();
  shadeBody(pen, body, 0.12);
  const edge = selectedStroke(pen, selected);
  ctx.strokeStyle = edge.color;
  ctx.lineWidth = edge.width;
  ctx.stroke();
  const c = { x: body.x + body.w / 2, y: body.y + body.h / 2 };
  ctx.beginPath();
  ctx.arc(c.x, c.y, pressed ? 0.3 : 0.4, 0, Math.PI * 2);
  ctx.fillStyle = pressed ? theme.bb.chipRim : theme.bb.knob;
  ctx.fill();
  text(pen, part.id, { x: body.x + body.w + 0.2, y: c.y }, 0.38, theme.colors.ink, 'left');
}

function drawPart(pen: Pen, doc: Breadboard, part: BbPart, view: BreadboardViewState): void {
  const selected = view.selection === part.id;
  switch (part.kind) {
    case 'dip':
      return drawDip(pen, doc, part, selected);
    case 'resistor':
      return drawResistor(pen, doc, part, selected);
    case 'led':
      return drawLed(pen, doc, part, view.litLeds?.has(part.id) ?? false, selected);
    case 'switch':
      return drawSwitch(pen, doc, part, view.switchThrow?.get(part.id) ?? 1, selected);
    case 'button':
      return drawButton(pen, doc, part, view.pressedButtons?.has(part.id) ?? false, selected);
  }
}

function drawXray(pen: Pen, doc: Breadboard, view: BreadboardViewState): void {
  const bodies = doc.parts.flatMap((p) => {
    const r = standingBody(doc, p);
    return r ? [r] : [];
  });
  if (bodies.length === 0) return;
  const { ctx, theme } = pen;
  for (const j of doc.jumpers) {
    if (j.id === view.selection) continue;
    const pts = jumperPoints(doc, j);
    if (!pts) continue;
    ctx.save();
    ctx.beginPath();
    for (const r of bodies) ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    tracePath(ctx, jumperPath(pts));
    ctx.strokeStyle = theme.bb.wires[j.color];
    ctx.lineWidth = 0.24;
    ctx.lineCap = 'round';
    ctx.setLineDash([0.35, 0.25]);
    ctx.stroke();
    ctx.restore();
  }
}

function drawRatsnest(pen: Pen, doc: Breadboard, view: BreadboardViewState): void {
  const { ctx, theme } = pen;
  for (const h of view.ratsnestEnds ?? []) {
    const p = holeAt(doc, h);
    if (p) ring(pen, p, 0.35, theme.bb.ratsnest);
  }
  ctx.strokeStyle = theme.bb.ratsnest;
  ctx.lineWidth = Math.max(0.08, pen.hair * 1.4);
  ctx.setLineDash([0.3, 0.2]);
  for (const [a, b] of view.ratsnest ?? []) {
    const p = holeAt(doc, a);
    const q = holeAt(doc, b);
    if (!p || !q) continue;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(q.x, q.y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
}

function drawGhost(pen: Pen, doc: Breadboard, ghost: GhostPart | GhostJumper): void {
  const { ctx, theme } = pen;
  if (ghost.kind === 'jumper') {
    strokeJumper(pen, ghost.points, {
      color: ghost.color,
      invalid: ghost.invalid,
      alpha: PART_ALPHA_GHOST,
    });
    return;
  }
  ctx.save();
  ctx.globalAlpha = PART_ALPHA_GHOST;
  drawPart(pen, doc, ghost.part, {});
  ctx.restore();
  if (!ghost.invalid) return;
  const body = standingBody(doc, ghost.part);
  ctx.strokeStyle = theme.bb.invalid;
  ctx.lineWidth = Math.max(0.08, pen.hair * 1.6);
  ctx.setLineDash([0.3, 0.2]);
  if (body) {
    ctx.strokeRect(body.x, body.y, body.w, body.h);
  } else {
    for (const lead of partLeads(ghost.part)) {
      const p = holeAt(doc, lead.hole);
      if (p) ring(pen, p, 0.35, theme.bb.invalid);
    }
  }
  ctx.setLineDash([]);
}

/**
 * Paints the whole view. Order: board (supply, body, channel, rails, print, holes), hover rings,
 * flat jumpers, standing parts, x-ray, the selected jumper raised, ghost, ratsnest.
 */
export function drawBreadboard(
  ctx: CanvasRenderingContext2D,
  theme: Theme,
  params: BreadboardDrawParams,
): void {
  const { doc, viewport: vp, dpr } = params;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (params.size) {
    ctx.fillStyle = theme.colors.paper;
    ctx.fillRect(0, 0, params.size.w, params.size.h);
  }
  const k = dpr * vp.zoom;
  ctx.setTransform(k, 0, 0, k, -vp.panX * k, -vp.panY * k);
  const pen: Pen = { ctx, theme, zoom: vp.zoom, hair: theme.strokes.min / 1.5 / vp.zoom };
  const occupied = occupiedHoles(doc);

  for (const board of doc.boards) {
    if (!hasLeftNeighbour(doc.boards, board)) drawSupply(pen, board);
    drawBoardBody(pen, board, occupied);
  }

  for (const h of params.hoverHoles ?? []) {
    const p = holeAt(doc, h);
    if (p) ring(pen, p, 0.3, theme.colors.accent);
  }

  const signals = params.jumperSignal ?? null;
  const selected = doc.jumpers.find((j) => j.id === params.selection);
  for (const j of doc.jumpers) {
    if (j === selected) continue;
    const pts = jumperPoints(doc, j);
    if (pts) strokeJumper(pen, pts, { color: j.color, signal: signals?.get(j.id) });
  }

  for (const part of partsInDrawOrder(doc.parts)) drawPart(pen, doc, part, params);

  if (params.xray !== false) drawXray(pen, doc, params);

  if (selected) {
    const pts = jumperPoints(doc, selected);
    if (pts) {
      strokeJumper(pen, pts, {
        color: selected.color,
        signal: signals?.get(selected.id),
        selected: true,
      });
      for (const b of selected.bends) {
        ctx.beginPath();
        ctx.arc(b.x, b.y, BEND_HANDLE, 0, Math.PI * 2);
        ctx.fillStyle = theme.colors.surface;
        ctx.fill();
        ctx.strokeStyle = theme.colors.accent;
        ctx.lineWidth = Math.max(0.07, pen.hair * 1.6);
        ctx.stroke();
      }
    }
  }

  if (params.ghost) drawGhost(pen, doc, params.ghost);
  drawRatsnest(pen, doc, params);
}
