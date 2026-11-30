// State-diagram layout in world units: circles, arrow curves, labels, handles and hit testing.
// Pure, so the canvas, the export and the tests all share one geometry.

import {
  STATE_RADIUS,
  type Machine,
  type MachineArrow,
  type MachineState,
  type OutputBits,
} from '../../core/fsm/types';
import type { Rect, Vec2 } from '../scene';

export { STATE_RADIUS };
export const GRID = 8;
/** Default midpoint offset for one of two arrows joining a pair both ways. */
export const PAIR_OFFSET = 28;
export const DEFAULT_LOOP_ANGLE = 270;
export const LOOP_SNAP_DEG = 15;
/** How far a loop reaches past the circle. */
const LOOP_REACH = 72;
const LOOP_FOOT_SPREAD = 0.45;
const LOOP_CTRL_SPREAD = 0.6;
const RESET_LENGTH = 48;
const LABEL_GAP = 6;
/** Base label size before the text scale; mono glyphs are about 0.6 em wide. */
export const LABEL_FONT = 14;
export const CODE_FONT = 11;
const MONO_ADVANCE = 0.6;
const LABEL_PAD = 4;
/** Hit tolerance on an arrow body, world units, before the caller's zoom/touch scaling. */
export const ARROW_HIT = 6;
export const HANDLE_RADIUS = 6;

export type Bezier =
  | { kind: 'quad'; p0: Vec2; c: Vec2; p1: Vec2 }
  | { kind: 'cubic'; p0: Vec2; c0: Vec2; c1: Vec2; p1: Vec2 };

export interface ArrowGeom {
  id: string;
  curve: Bezier;
  /** Unit direction of travel at the tip. */
  tipDir: Vec2;
  /** The curve's midpoint: the bend handle, or the loop's apex handle. */
  handle: Vec2;
  label: string;
  /** Background box for the label, centred on its text; null when the label is empty. */
  labelBox: Rect | null;
  loop: boolean;
}

export interface StateGeom {
  id: string;
  center: Vec2;
  radius: number;
  /** Where the code label sits, radians: the first side no arrow end uses. */
  codeAngle: number;
}

export interface MachineLayout {
  states: Map<string, StateGeom>;
  arrows: ArrowGeom[];
  /** The reset arrow, tail to tip. */
  reset: { from: Vec2; to: Vec2 } | null;
}

export type Hit =
  | { kind: 'state'; id: string }
  | { kind: 'arrow'; id: string }
  | { kind: 'handle'; id: string; handle: 'bend' | 'loop' | 'from' | 'to' };

const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const mul = (a: Vec2, k: number): Vec2 => ({ x: a.x * k, y: a.y * k });
const len = (a: Vec2): number => Math.hypot(a.x, a.y);
const unit = (a: Vec2): Vec2 => {
  const l = len(a);
  return l > 1e-9 ? { x: a.x / l, y: a.y / l } : { x: 1, y: 0 };
};
const dirOf = (rad: number): Vec2 => ({ x: Math.cos(rad), y: Math.sin(rad) });
const rad = (deg: number): number => (deg * Math.PI) / 180;

export function snapToGrid(v: number): number {
  return Math.round(v / GRID) * GRID;
}

/** Degrees in [0, 360), 0 = right, clockwise on screen, snapped to LOOP_SNAP_DEG. */
export function loopAngleToward(center: Vec2, p: Vec2): number {
  const deg = (Math.atan2(p.y - center.y, p.x - center.x) * 180) / Math.PI;
  const snapped = Math.round(deg / LOOP_SNAP_DEG) * LOOP_SNAP_DEG;
  return ((snapped % 360) + 360) % 360;
}

/** The left-hand normal of from -> to: the side a positive bend pushes the midpoint to. */
export function arrowNormal(from: Vec2, to: Vec2): Vec2 {
  const u = unit(sub(to, from));
  return { x: -u.y, y: u.x };
}

/** The bend that puts an arrow's midpoint nearest `p`. */
export function bendToward(from: Vec2, to: Vec2, p: Vec2): number {
  const mid = mul(add(from, to), 0.5);
  const n = arrowNormal(from, to);
  const d = sub(p, mid);
  return Math.round(d.x * n.x + d.y * n.y);
}

export function bezierAt(b: Bezier, t: number): Vec2 {
  const u = 1 - t;
  if (b.kind === 'quad') return add(add(mul(b.p0, u * u), mul(b.c, 2 * u * t)), mul(b.p1, t * t));
  return add(
    add(mul(b.p0, u * u * u), mul(b.c0, 3 * u * u * t)),
    add(mul(b.c1, 3 * u * t * t), mul(b.p1, t * t * t)),
  );
}

function bitsText(outputs: Machine['outputs'], bits: OutputBits | undefined): string {
  return outputs.map((o) => `${o.name}=${bits?.[o.name] ?? '0'.repeat(o.width)}`).join(' ');
}

/** Moore outputs as drawn inside a state: `LA=00 LB=10`. */
export function stateOutputText(m: Machine, s: MachineState): string {
  return m.type === 'moore' ? bitsText(m.outputs, s.outputs) : '';
}

/** The outputs as one bit string in declared order, MSB first within each output. */
export function outputBitString(outputs: Machine['outputs'], bits: OutputBits | undefined): string {
  return outputs.map((o) => bits?.[o.name] ?? '0'.repeat(o.width)).join('');
}

/** The condition as typed; Mealy adds its outputs: `1/0` when typed that way, else in the
 *  machine's style (`A' / 0` or `A' / Y=0`). An always arc shows only its outputs. */
export function arrowLabelText(m: Machine, a: MachineArrow): string {
  const cond = a.cond.trim();
  if (m.type === 'moore') return cond;
  const bits = outputBitString(m.outputs, a.outputs);
  if (a.bitsLabel) return `${cond}/${bits}`;
  const out = m.arrowOutputs === 'names' ? bitsText(m.outputs, a.outputs) : bits;
  return cond ? `${cond} / ${out}` : `/ ${out}`;
}

/** What the on-canvas editor starts with: the label as typed, so a `1/0` arrow edits as `1/0`. */
export function arrowEditText(m: Machine, a: MachineArrow): string {
  const cond = a.cond.trim();
  return m.type === 'mealy' && a.bitsLabel
    ? `${cond}/${outputBitString(m.outputs, a.outputs)}`
    : cond;
}

/** World size of a label in the mono font at `textScale`. */
export function labelSize(text: string, textScale: number): { w: number; h: number } {
  const font = LABEL_FONT * textScale;
  return { w: text.length * font * MONO_ADVANCE + 2 * LABEL_PAD, h: font + 2 * LABEL_PAD };
}

/** Pushes a box of size `w` x `h` out along `n` from `at` until its near edge clears by LABEL_GAP. */
function boxBeside(at: Vec2, n: Vec2, w: number, h: number): Rect {
  const push = LABEL_GAP + (Math.abs(n.x) * w) / 2 + (Math.abs(n.y) * h) / 2;
  const c = add(at, mul(n, push));
  return { x: c.x - w / 2, y: c.y - h / 2, w, h };
}

function loopGeom(a: MachineArrow, s: StateGeom, label: string, textScale: number): ArrowGeom {
  const ang = rad(a.loopAngle ?? DEFAULT_LOOP_ANGLE);
  const r = s.radius;
  const p0 = add(s.center, mul(dirOf(ang - LOOP_FOOT_SPREAD), r));
  const p1 = add(s.center, mul(dirOf(ang + LOOP_FOOT_SPREAD), r));
  const c0 = add(s.center, mul(dirOf(ang - LOOP_CTRL_SPREAD), r + LOOP_REACH));
  const c1 = add(s.center, mul(dirOf(ang + LOOP_CTRL_SPREAD), r + LOOP_REACH));
  const curve: Bezier = { kind: 'cubic', p0, c0, c1, p1 };
  const handle = bezierAt(curve, 0.5);
  const { w, h } = labelSize(label, textScale);
  return {
    id: a.id,
    curve,
    tipDir: unit(sub(p1, c1)),
    handle,
    label,
    labelBox: label ? boxBeside(handle, dirOf(ang), w, h) : null,
    loop: true,
  };
}

/** Extra bend for each further arrow with the same ends and direction. */
export const FAN_STEP = 40;

/** Per arrow id, the fan-out added to its bend: the k-th arrow of a same-direction run (array
 *  order) gets k * FAN_STEP, so a second S0 -> S1 never lies on the first. */
export function fanOffsets(m: Machine): Map<string, number> {
  const seen = new Map<string, number>();
  const out = new Map<string, number>();
  for (const a of m.arrows) {
    if (a.from === a.to) continue;
    const key = `${a.from}>${a.to}`;
    const k = seen.get(key) ?? 0;
    seen.set(key, k + 1);
    if (k) out.set(a.id, k * FAN_STEP);
  }
  return out;
}

function pairGeom(
  a: MachineArrow,
  from: StateGeom,
  to: StateGeom,
  reversed: boolean,
  fan: number,
  label: string,
  textScale: number,
): ArrowGeom {
  const n = arrowNormal(from.center, to.center);
  const bend = (a.bend ?? (reversed ? PAIR_OFFSET : 0)) + fan;
  const mid = mul(add(from.center, to.center), 0.5);
  const apex = add(mid, mul(n, bend));
  const aim = add(mid, mul(n, 2 * bend));
  const p0 = add(from.center, mul(unit(sub(aim, from.center)), from.radius));
  const p1 = add(to.center, mul(unit(sub(aim, to.center)), to.radius));
  // Control chosen so the curve passes through the apex, which is where the handle sits.
  const c = sub(mul(apex, 2), mul(add(p0, p1), 0.5));
  const curve: Bezier = { kind: 'quad', p0, c, p1 };
  const { w, h } = labelSize(label, textScale);
  const side = bend < 0 ? mul(n, -1) : n;
  return {
    id: a.id,
    curve,
    tipDir: unit(sub(p1, c)),
    handle: apex,
    label,
    labelBox: label ? boxBeside(apex, side, w, h) : null,
    loop: false,
  };
}

/** Points the reset arrow from the free side of the reset state: the candidate direction
 *  farthest from every arrow end on that state. */
/** Directions, radians, in which arrows and loops leave or reach state `id`. */
function arrowEndAngles(m: Machine, states: Map<string, StateGeom>, id: string): number[] {
  const s = states.get(id);
  if (!s) return [];
  const used: number[] = [];
  for (const a of m.arrows) {
    if (a.from === id && a.to === id) used.push(rad(a.loopAngle ?? DEFAULT_LOOP_ANGLE));
    else if (a.from === id || a.to === id) {
      const other = states.get(a.from === id ? a.to : a.from);
      if (other) used.push(Math.atan2(other.center.y - s.center.y, other.center.x - s.center.x));
    }
  }
  return used;
}

const angleGap = (x: number, y: number): number => {
  const d = Math.abs(x - y) % (2 * Math.PI);
  return Math.min(d, 2 * Math.PI - d);
};

/** Below unless an arrow end is near it, then the next free side; below when none is free. */
const CODE_SIDES = [90, 45, 135, 0, 180, 270];
const CODE_CLEARANCE = rad(30);

function codeAngle(used: readonly number[]): number {
  const free = CODE_SIDES.map(rad).find((r) => used.every((u) => angleGap(u, r) >= CODE_CLEARANCE));
  return free ?? rad(90);
}

/** From the left as the course and most editors draw the start; then upper left, the nearest
 *  free direction. Degrees, 0 = right, clockwise on screen. */
const RESET_SIDES = [180, 225, 135, 270, 90, 315, 45, 0];
const RESET_CLEARANCE = rad(40);
/** "Reset" at 12 px in the UI font plus its gap, world units before the text scale. */
const RESET_WORD_WIDTH = 44;

function resetGeom(m: Machine, states: Map<string, StateGeom>): MachineLayout['reset'] {
  const s = states.get(m.reset);
  if (!s) return null;
  const used = arrowEndAngles(m, states, m.reset);
  const gapTo = (r: number): number =>
    used.length ? Math.min(...used.map((u) => angleGap(u, r))) : Math.PI;
  const sides = RESET_SIDES.map(rad);
  let best = sides.find((r) => gapTo(r) >= RESET_CLEARANCE);
  if (best === undefined) {
    // Crowded on every side: the widest gap, preferring the earlier side on a tie.
    best = sides.reduce((a, b) => (gapTo(b) > gapTo(a) + 1e-6 ? b : a));
  }
  const d = dirOf(best);
  return {
    from: add(s.center, mul(d, s.radius + RESET_LENGTH)),
    to: add(s.center, mul(d, s.radius)),
  };
}

export interface TextAnchor {
  at: Vec2;
  align: 'left' | 'center' | 'right';
  baseline: 'top' | 'middle' | 'bottom';
}

const CODE_GAP = 4;

/** The code label's anchor just outside the circle on its free side, aligned away from it. */
export function codeLabelAnchor(g: StateGeom): TextAnchor {
  const d = dirOf(g.codeAngle);
  const at = add(g.center, mul(d, g.radius + CODE_GAP));
  const align = d.x > 0.3 ? 'left' : d.x < -0.3 ? 'right' : 'center';
  const baseline = d.y > 0.3 ? 'top' : d.y < -0.3 ? 'bottom' : 'middle';
  return { at, align, baseline };
}

const layoutCache = new WeakMap<Machine, Map<number, MachineLayout>>();

/** Layout of the whole machine, memoised per machine object and text scale. */
export function layoutMachine(m: Machine, textScale = 1): MachineLayout {
  let byScale = layoutCache.get(m);
  const hit = byScale?.get(textScale);
  if (hit) return hit;
  const states = new Map<string, StateGeom>(
    m.states.map((s) => [
      s.id,
      { id: s.id, center: { x: s.x, y: s.y }, radius: STATE_RADIUS, codeAngle: rad(90) },
    ]),
  );
  const pairs = new Set(m.arrows.filter((a) => a.from !== a.to).map((a) => `${a.from}>${a.to}`));
  const fans = fanOffsets(m);
  const arrows: ArrowGeom[] = [];
  for (const a of m.arrows) {
    const from = states.get(a.from);
    const to = states.get(a.to);
    if (!from || !to) continue;
    const label = arrowLabelText(m, a);
    if (a.from === a.to) arrows.push(loopGeom(a, from, label, textScale));
    else {
      const reversed = pairs.has(`${a.to}>${a.from}`);
      arrows.push(pairGeom(a, from, to, reversed, fans.get(a.id) ?? 0, label, textScale));
    }
  }
  const reset = resetGeom(m, states);
  for (const g of states.values()) {
    const used = arrowEndAngles(m, states, g.id);
    if (reset && g.id === m.reset) {
      const d = sub(reset.from, reset.to);
      used.push(Math.atan2(d.y, d.x));
    }
    g.codeAngle = codeAngle(used);
  }
  const layout: MachineLayout = { states, arrows, reset };
  if (!byScale) {
    byScale = new Map();
    layoutCache.set(m, byScale);
  }
  byScale.set(textScale, layout);
  return layout;
}

const CURVE_SAMPLES = 24;

function distToSegment(p: Vec2, a: Vec2, b: Vec2): number {
  const ab = sub(b, a);
  const l2 = ab.x * ab.x + ab.y * ab.y;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2)) : 0;
  return len(sub(p, add(a, mul(ab, t))));
}

export function distToCurve(b: Bezier, p: Vec2): number {
  let best = Infinity;
  let prev = bezierAt(b, 0);
  for (let i = 1; i <= CURVE_SAMPLES; i++) {
    const next = bezierAt(b, i / CURVE_SAMPLES);
    best = Math.min(best, distToSegment(p, prev, next));
    prev = next;
  }
  return best;
}

const inRect = (r: Rect, p: Vec2): boolean =>
  p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;

export interface HitOptions {
  /** The arrow whose handle is showing. */
  selectedArrow?: string | null;
  /** Extra world-unit slack for arrows and handles (finger, zoomed out). */
  tolerance?: number;
  textScale?: number;
}

/** What is under `p`: the selected arrow's handle first, then states (topmost last drawn),
 *  then labels, then arrow bodies. */
export function hitTest(m: Machine, p: Vec2, opts: HitOptions = {}): Hit | null {
  const layout = layoutMachine(m, opts.textScale ?? 1);
  const slack = Math.max(ARROW_HIT, opts.tolerance ?? 0);
  if (opts.selectedArrow) {
    const g = layout.arrows.find((a) => a.id === opts.selectedArrow);
    const reach = Math.max(HANDLE_RADIUS + 2, slack);
    if (g && len(sub(p, g.handle)) <= reach)
      return { kind: 'handle', id: g.id, handle: g.loop ? 'loop' : 'bend' };
    if (g && len(sub(p, g.curve.p1)) <= reach) return { kind: 'handle', id: g.id, handle: 'to' };
    if (g && len(sub(p, g.curve.p0)) <= reach) return { kind: 'handle', id: g.id, handle: 'from' };
  }
  for (let i = m.states.length - 1; i >= 0; i--) {
    const g = layout.states.get(m.states[i]!.id)!;
    if (len(sub(p, g.center)) <= g.radius) return { kind: 'state', id: g.id };
  }
  for (let i = layout.arrows.length - 1; i >= 0; i--) {
    const g = layout.arrows[i]!;
    if (g.labelBox && inRect(g.labelBox, p)) return { kind: 'arrow', id: g.id };
  }
  let best: { id: string; d: number } | null = null;
  for (const g of layout.arrows) {
    const d = distToCurve(g.curve, p);
    if (d <= slack && (!best || d < best.d)) best = { id: g.id, d };
  }
  return best ? { kind: 'arrow', id: best.id } : null;
}

/** The state whose circle contains `p`, or null. */
export function stateAt(m: Machine, p: Vec2): string | null {
  for (let i = m.states.length - 1; i >= 0; i--) {
    const s = m.states[i]!;
    if (Math.hypot(p.x - s.x, p.y - s.y) <= STATE_RADIUS) return s.id;
  }
  return null;
}

function curveBox(b: Bezier): Rect {
  const pts = Array.from({ length: CURVE_SAMPLES + 1 }, (_, i) => bezierAt(b, i / CURVE_SAMPLES));
  const xs = pts.map((q) => q.x);
  const ys = pts.map((q) => q.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** Everything drawn, in world units: circles with the code under them, arrows, labels and the
 *  reset arrow. Empty machines get a zero rect at the origin. */
export function machineBounds(m: Machine, textScale = 1): Rect {
  const layout = layoutMachine(m, textScale);
  const boxes: Rect[] = [];
  const codeH = CODE_FONT * textScale * 1.4;
  for (const g of layout.states.values()) {
    boxes.push({
      x: g.center.x - g.radius,
      y: g.center.y - g.radius,
      w: 2 * g.radius,
      h: 2 * g.radius,
    });
    // Generous width: the widest code is 16 bits of mono text.
    const { at } = codeLabelAnchor(g);
    const w = 16 * CODE_FONT * textScale * 0.62;
    boxes.push({ x: at.x - w, y: at.y - codeH, w: 2 * w, h: 2 * codeH });
  }
  for (const g of layout.arrows) {
    boxes.push(curveBox(g.curve));
    if (g.labelBox) boxes.push(g.labelBox);
  }
  if (layout.reset) {
    const { from, to } = layout.reset;
    boxes.push({
      x: Math.min(from.x, to.x),
      y: Math.min(from.y, to.y),
      w: Math.abs(from.x - to.x),
      h: Math.abs(from.y - to.y),
    });
    // The word sits past the tail on any side: reserve its width all round.
    const word = RESET_WORD_WIDTH * textScale;
    boxes.push({ x: from.x - word, y: from.y - word, w: 2 * word, h: 2 * word });
  }
  if (!boxes.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  const r = Math.max(...boxes.map((b) => b.x + b.w));
  const bt = Math.max(...boxes.map((b) => b.y + b.h));
  return { x, y, w: r - x, h: bt - y };
}
