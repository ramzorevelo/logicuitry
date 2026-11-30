// Paints a state diagram from its layout. Colours come only from the Theme.

import type { Machine } from '../../core/fsm/types';
import type { Vec2, Viewport } from '../scene';
import type { Theme } from '../theme';
import {
  CODE_FONT,
  codeLabelAnchor,
  DEFAULT_LOOP_ANGLE,
  HANDLE_RADIUS,
  LABEL_FONT,
  layoutMachine,
  STATE_RADIUS,
  stateAt,
  stateOutputText,
  type ArrowGeom,
  type Bezier,
} from './geometry';

export interface DiagramSelection {
  kind: 'state' | 'arrow';
  id: string;
}

/** An arrow being drawn: from a state to the pointer (world units). */
export interface ArrowDraft {
  from: string;
  to: Vec2;
}

export interface MachineScene {
  machine: Machine;
  /** Code per state id; null when the encoding is invalid. */
  codes: ReadonlyMap<string, string> | null;
  current: string | null;
  lastArrow: string | null;
  selection: DiagramSelection | null;
  /** States with a check failure. */
  failing: ReadonlySet<string>;
  /** Arrows whose condition does not parse. */
  badArrows: ReadonlySet<string>;
  draft?: ArrowDraft | null;
  viewport: Viewport;
  /** Target size in CSS px; the background fills it. */
  size: { w: number; h: number };
  /** Backing pixels per CSS px. */
  scale: number;
}

const NAME_FONT = 20;
const OUT_FONT = 11;
const INNER_RING = 6;
const HEAD_LEN = 11;
const HEAD_HALF = 5;
const DIAMOND = 7;
const DRAFT_DASH = [6, 4];
const BAD_DASH = [6, 4];

/** Diagram text grows with the theme's glyph text scale (presentation mode) but geometry does not. */
export function diagramTextScale(theme: Theme): number {
  return theme.canvasTextMin > 0 ? theme.glyphText / theme.canvasTextMin : 1;
}

function traceCurve(ctx: CanvasRenderingContext2D, b: Bezier): void {
  ctx.beginPath();
  ctx.moveTo(b.p0.x, b.p0.y);
  if (b.kind === 'quad') ctx.quadraticCurveTo(b.c.x, b.c.y, b.p1.x, b.p1.y);
  else ctx.bezierCurveTo(b.c0.x, b.c0.y, b.c1.x, b.c1.y, b.p1.x, b.p1.y);
}

function arrowHead(ctx: CanvasRenderingContext2D, tip: Vec2, dir: Vec2, color: string): void {
  const base = { x: tip.x - dir.x * HEAD_LEN, y: tip.y - dir.y * HEAD_LEN };
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(base.x - dir.y * HEAD_HALF, base.y + dir.x * HEAD_HALF);
  ctx.lineTo(base.x + dir.y * HEAD_HALF, base.y - dir.x * HEAD_HALF);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/** Sets a font no larger than `size` that fits `text` within `maxW`. */
function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  size: number,
  family: string,
  weight: string,
  maxW: number,
): void {
  ctx.font = `${weight} ${size}px ${family}`;
  const w = ctx.measureText(text).width;
  if (w > maxW && w > 0) ctx.font = `${weight} ${Math.max(6, (size * maxW) / w)}px ${family}`;
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  g: ArrowGeom,
  scene: MachineScene,
  theme: Theme,
  textScale: number,
): void {
  const c = theme.colors;
  const wire = theme.strokes.wire;
  const selected = scene.selection?.kind === 'arrow' && scene.selection.id === g.id;
  const taken = scene.lastArrow === g.id;
  const bad = scene.badArrows.has(g.id);
  const color = selected || taken ? c.accent : bad ? c.warn : c.ink;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = taken ? wire * 1.75 : selected ? wire * 1.5 : wire;
  ctx.setLineDash(bad ? BAD_DASH : []);
  traceCurve(ctx, g.curve);
  ctx.stroke();
  ctx.setLineDash([]);
  arrowHead(ctx, g.curve.p1, g.tipDir, color);
  if (g.labelBox) {
    const b = g.labelBox;
    ctx.fillStyle = c.paper;
    ctx.fillRect(b.x, b.y, b.w, b.h);
    ctx.fillStyle = bad ? c.warn : selected || taken ? c.accent : c.ink;
    ctx.font = `${LABEL_FONT * textScale}px ${theme.fonts.mono}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(g.label, b.x + b.w / 2, b.y + b.h / 2);
  }
  ctx.restore();
}

function drawHandle(ctx: CanvasRenderingContext2D, p: Vec2, theme: Theme): void {
  ctx.beginPath();
  ctx.arc(p.x, p.y, HANDLE_RADIUS, 0, Math.PI * 2);
  ctx.fillStyle = theme.colors.surface;
  ctx.fill();
  ctx.lineWidth = theme.strokes.min;
  ctx.strokeStyle = theme.colors.accent;
  ctx.stroke();
}

function drawStates(
  ctx: CanvasRenderingContext2D,
  scene: MachineScene,
  theme: Theme,
  textScale: number,
): void {
  const m = scene.machine;
  const layout = layoutMachine(m, textScale);
  const c = theme.colors;
  const wire = theme.strokes.wire;
  const inner = 2 * STATE_RADIUS - 14;
  for (const s of m.states) {
    const selected = scene.selection?.kind === 'state' && scene.selection.id === s.id;
    const current = scene.current === s.id;
    ctx.beginPath();
    ctx.arc(s.x, s.y, STATE_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = current ? c.accentFill : c.surface;
    ctx.fill();
    ctx.lineWidth = selected ? wire * 1.75 : wire;
    ctx.strokeStyle = selected ? c.accent : c.ink;
    ctx.stroke();
    if (current) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, STATE_RADIUS - INNER_RING, 0, Math.PI * 2);
      ctx.lineWidth = wire;
      ctx.strokeStyle = c.accent;
      ctx.stroke();
    }
    const outputs = stateOutputText(m, s);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = c.ink;
    fitFont(ctx, s.name, NAME_FONT * textScale, theme.fonts.ui, '700', inner);
    ctx.fillText(s.name, s.x, outputs ? s.y - 8 : s.y);
    if (outputs) {
      ctx.fillStyle = c.muted;
      fitFont(ctx, outputs, OUT_FONT * textScale, theme.fonts.mono, '400', inner);
      ctx.fillText(outputs, s.x, s.y + 14);
    }
    const code = scene.codes?.get(s.id);
    const geom = layout.states.get(s.id);
    if (code && geom) {
      const { at, align, baseline } = codeLabelAnchor(geom);
      ctx.fillStyle = c.accent2;
      ctx.font = `${CODE_FONT * textScale}px ${theme.fonts.mono}`;
      ctx.textAlign = align;
      ctx.textBaseline = baseline;
      ctx.fillText(code, at.x, at.y);
    }
    if (scene.failing.has(s.id)) {
      const d = { x: s.x + STATE_RADIUS * 0.72, y: s.y - STATE_RADIUS * 0.72 };
      ctx.beginPath();
      ctx.moveTo(d.x, d.y - DIAMOND);
      ctx.lineTo(d.x + DIAMOND, d.y);
      ctx.lineTo(d.x, d.y + DIAMOND);
      ctx.lineTo(d.x - DIAMOND, d.y);
      ctx.closePath();
      ctx.fillStyle = c.warn;
      ctx.fill();
    }
  }
}

function drawReset(ctx: CanvasRenderingContext2D, scene: MachineScene, theme: Theme, ts: number) {
  const reset = layoutMachine(scene.machine, ts).reset;
  if (!reset) return;
  const c = theme.colors;
  const d = { x: reset.to.x - reset.from.x, y: reset.to.y - reset.from.y };
  const l = Math.hypot(d.x, d.y) || 1;
  const dir = { x: d.x / l, y: d.y / l };
  ctx.strokeStyle = c.ink;
  ctx.lineWidth = theme.strokes.wire;
  ctx.beginPath();
  ctx.moveTo(reset.from.x, reset.from.y);
  ctx.lineTo(reset.to.x, reset.to.y);
  ctx.stroke();
  arrowHead(ctx, reset.to, dir, c.ink);
  ctx.fillStyle = c.muted;
  ctx.font = `${12 * ts}px ${theme.fonts.ui}`;
  // Past the tail, along the line, so the word never sits on the arrow.
  ctx.textAlign = dir.x > 0.3 ? 'right' : dir.x < -0.3 ? 'left' : 'center';
  ctx.textBaseline = Math.abs(dir.x) > 0.3 ? 'middle' : dir.y > 0 ? 'bottom' : 'top';
  ctx.fillText('Reset', reset.from.x - dir.x * 4, reset.from.y - dir.y * 4);
}

function drawDraft(ctx: CanvasRenderingContext2D, scene: MachineScene, theme: Theme): void {
  const draft = scene.draft;
  const m = scene.machine;
  const from = draft && m.states.find((s) => s.id === draft.from);
  if (!draft || !from) return;
  const c = theme.colors;
  const target = stateAt(m, draft.to);
  ctx.save();
  ctx.strokeStyle = c.accent;
  ctx.lineWidth = theme.strokes.wire;
  ctx.setLineDash(DRAFT_DASH);
  if (target === from.id) {
    const probe = { ...m, arrows: [{ id: '\0draft', from: from.id, to: from.id, cond: '' }] };
    const g = layoutMachine({
      ...probe,
      arrows: [{ ...probe.arrows[0]!, loopAngle: DEFAULT_LOOP_ANGLE }],
    }).arrows[0];
    if (g) {
      traceCurve(ctx, g.curve);
      ctx.stroke();
      ctx.setLineDash([]);
      arrowHead(ctx, g.curve.p1, g.tipDir, c.accent);
    }
    ctx.restore();
    return;
  }
  const end = target ? m.states.find((s) => s.id === target)! : null;
  const toward = end ? { x: end.x, y: end.y } : draft.to;
  const len = Math.hypot(toward.x - from.x, toward.y - from.y);
  if (len <= STATE_RADIUS) {
    ctx.restore();
    return;
  }
  const u = { x: (toward.x - from.x) / len, y: (toward.y - from.y) / len };
  const start = { x: from.x + u.x * STATE_RADIUS, y: from.y + u.y * STATE_RADIUS };
  const tip = end ? { x: end.x - u.x * STATE_RADIUS, y: end.y - u.y * STATE_RADIUS } : toward;
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(tip.x, tip.y);
  ctx.stroke();
  ctx.setLineDash([]);
  arrowHead(ctx, tip, u, c.accent);
  ctx.restore();
}

/** Draws the whole diagram: background, reset arrow, arrows, states, selection handles and an
 *  arrow draft. An export passes no selection, no draft and its own viewport and size. */
export function drawMachine(
  ctx: CanvasRenderingContext2D,
  scene: MachineScene,
  theme: Theme,
): void {
  const { viewport: vp, scale } = scene;
  const ts = diagramTextScale(theme);
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = theme.colors.paper;
  ctx.fillRect(0, 0, scene.size.w, scene.size.h);
  ctx.setTransform(
    scale * vp.zoom,
    0,
    0,
    scale * vp.zoom,
    -vp.panX * vp.zoom * scale,
    -vp.panY * vp.zoom * scale,
  );
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const layout = layoutMachine(scene.machine, ts);
  drawReset(ctx, scene, theme, ts);
  for (const g of layout.arrows) drawArrow(ctx, g, scene, theme, ts);
  drawStates(ctx, scene, theme, ts);
  const sel = scene.selection;
  if (sel?.kind === 'arrow') {
    const g = layout.arrows.find((a) => a.id === sel.id);
    if (g) {
      drawHandle(ctx, g.handle, theme);
      drawHandle(ctx, g.curve.p0, theme);
      drawHandle(ctx, g.curve.p1, theme);
    }
  }
  drawDraft(ctx, scene, theme);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}
