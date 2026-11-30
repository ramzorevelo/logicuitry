// Guard for the bundled examples: no part drawn over another, no caption over
// a body, a wire or another caption, no two labels inside one part touching,
// and no part inside another group's frame. Text boxes come from replaying
// each glyph's own draw calls.

import { describe, expect, it } from 'vitest';
import type { ChipDef, ChipLibrary, Component } from '../../core/model/types';
import type { Rect, Vec2 } from '../../render/scene';
import { EXAMPLES, type Example } from '../../examples/index';
import { builtinChipLibrary } from '../../core/parts/packages';
import { symbolBounds } from '../../render/glyphs/symbol';
import { makeTestTheme } from '../../render/theme.fixture';
import { computeWireRoutes, pointAlongPolyline } from './wireGeom';
import { busLabelGeometry, busMarkedWires, wireBusWidth } from './busBadge';
import { drawComponent, groupMemberBounds, groupRects } from './editorScene';
import '../../core/sim/primitives/registry';
import '../../render/glyphs/gates';
import '../../render/glyphs/io';
import '../../render/glyphs/chip';
import '../../render/glyphs/power';
import '../../render/glyphs/timer';

const theme = makeTestTheme();
type Matrix = [number, number, number, number, number, number];
interface TextBox {
  text: string;
  r: Rect;
}

/** Tracks the transform and records every fillText as the world box it
 *  covers, at JetBrains Mono's 0.6 em advance. */
function textRecordingCtx(): { ctx: CanvasRenderingContext2D; boxes: TextBox[] } {
  const boxes: TextBox[] = [];
  let m: Matrix = [1, 0, 0, 1, 0, 0];
  const stack: Matrix[] = [];
  const apply = (x: number, y: number) => ({
    x: m[0] * x + m[2] * y + m[4],
    y: m[1] * x + m[3] * y + m[5],
  });
  const mul = (n: Matrix) => {
    m = [
      m[0] * n[0] + m[2] * n[1],
      m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3],
      m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4],
      m[1] * n[4] + m[3] * n[5] + m[5],
    ];
  };
  const state: Record<string, unknown> = {
    font: '13px mono',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  };
  const px = () => Number(/(\d+(?:\.\d+)?)px/.exec(String(state['font']))?.[1] ?? 13);
  const methods: Record<string, (...a: never[]) => unknown> = {
    save: () => stack.push([...m]),
    restore: () => {
      m = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    },
    translate: (x: number, y: number) => mul([1, 0, 0, 1, x, y]),
    scale: (x: number, y: number) => mul([x, 0, 0, y, 0, 0]),
    rotate: (a: number) => {
      const c = Math.round(Math.cos(a));
      const s = Math.round(Math.sin(a));
      mul([c, s, -s, c, 0, 0]);
    },
    measureText: (t: string) => ({ width: t.length * px() * 0.6 }),
    fillText: (text: string, x: number, y: number) => {
      if (!text.trim()) return;
      const w = text.length * px() * 0.6;
      const h = px();
      const align = state['textAlign'];
      const x0 = align === 'left' ? x : align === 'right' ? x - w : x - w / 2;
      const base = state['textBaseline'];
      const y0 =
        base === 'top'
          ? y
          : base === 'bottom'
            ? y - h
            : base === 'middle'
              ? y - h / 2
              : y - 0.8 * h;
      const c = [apply(x0, y0), apply(x0 + w, y0 + h)];
      const left = Math.min(c[0]!.x, c[1]!.x);
      const top = Math.min(c[0]!.y, c[1]!.y);
      boxes.push({
        text,
        r: { x: left, y: top, w: Math.abs(c[1]!.x - c[0]!.x), h: Math.abs(c[1]!.y - c[0]!.y) },
      });
    },
  };
  const ctx = new Proxy(state, {
    get: (t, k: string) => methods[k] ?? (k in t ? t[k] : () => ({ width: 0 })),
    set: (t, k: string, v) => {
      t[k] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, boxes };
}

function libraryOf(e: Example): ChipLibrary {
  return new Map<string, ChipDef>([
    ...builtinChipLibrary(),
    ...(e.chips ?? []).map((d): [string, ChipDef] => [d.id, d]),
  ]);
}

/** Pulls each edge in by d: a box a pixel smaller ignores edges that only touch. */
const inset = (r: Rect, d: number): Rect => ({
  x: r.x + d,
  y: r.y + d,
  w: r.w - 2 * d,
  h: r.h - 2 * d,
});
/** The em box less its leading: stacked rows share em edges, never ink. */
const ink = (r: Rect): Rect => ({ x: r.x, y: r.y + 0.15 * r.h, w: r.w, h: 0.7 * r.h });
const meet = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const within = (a: Rect, b: Rect) =>
  a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;
const segmentMeets = (p: Vec2, q: Vec2, r: Rect) =>
  Math.min(p.x, q.x) < r.x + r.w &&
  Math.max(p.x, q.x) > r.x &&
  Math.min(p.y, q.y) < r.y + r.h &&
  Math.max(p.y, q.y) > r.y;

/** A pull-down bank sits at one grid pitch on purpose: its ground bars join
 *  into one rail, the way the board shows a resistor network. */
const bankPair = (a: Component, b: Component) => a.kind === 'pulldown' && b.kind === 'pulldown';

function collisions(e: Example): string[] {
  const out: string[] = [];
  const lib = libraryOf(e);
  const comps = e.board.components;
  const geo = new Map(
    comps.map((c) => [c.id, symbolBounds(c, theme, c.defId ? lib.get(c.defId) : undefined)]),
  );
  const body = (c: Component) => inset(geo.get(c.id)!.bounds, 1);
  const name = (c: Component) => `${c.id}${c.label ? ` "${c.label}"` : ''}`;
  const captions = new Map<string, TextBox[]>();
  for (const c of comps) {
    const { ctx, boxes } = textRecordingCtx();
    drawComponent(ctx, theme, c, { chipLib: lib, pinSignal: () => undefined });
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++)
        if (meet(ink(boxes[i]!.r), ink(boxes[j]!.r)))
          out.push(`${name(c)}: "${boxes[i]!.text}" touches "${boxes[j]!.text}"`);
    const own = geo.get(c.id)!.bounds;
    captions.set(
      c.id,
      boxes.filter((t) => !within(t.r, own)).map((t) => ({ ...t, r: inset(t.r, 1) })),
    );
  }
  const routes = computeWireRoutes(
    e.board.wires,
    (end) =>
      end.kind === 'pin'
        ? geo.get(end.component)?.pins.get(end.pin)
        : end.kind === 'junction'
          ? e.board.junctions.find((j) => j.id === end.junction)?.pos
          : undefined,
    new Map([...geo].map(([id, g]) => [id, g.bounds])),
    theme.gridSchematic,
  );
  const frames = groupRects(
    e.board,
    groupMemberBounds(e.board, (id) => geo.get(id), theme),
    theme.gridSchematic,
    routes,
  );
  const parentOf = new Map((e.board.groups ?? []).map((g) => [g.id, g.parent]));
  const ownFrames = (c: Component) => {
    const chain: string[] = [];
    for (let g = c.group; g; g = parentOf.get(g)) chain.push(g);
    return chain;
  };
  for (const c of comps) {
    // A net label inside another group's frame is a bridge between the two.
    if (c.kind === 'netlabel') continue;
    const own = ownFrames(c);
    for (const [id, r] of frames)
      if (!own.includes(id) && meet(body(c), r)) out.push(`${name(c)} inside group ${id}`);
  }
  // A wire hugging the inside of a frame edge reads as part of that group. Crossing a frame
  // or running through it is how groups connect, so only the hugging run is caught.
  const G = theme.gridSchematic;
  const byId = new Map(comps.map((c) => [c.id, c]));
  for (const w of e.board.wires) {
    const pts = routes.get(w.id);
    if (!pts) continue;
    const served = new Set(
      [w.a, w.b].flatMap((end) => {
        const c = end.kind === 'pin' ? byId.get(end.component) : undefined;
        return c ? ownFrames(c) : [];
      }),
    );
    for (const [id, r] of frames) {
      if (served.has(id)) continue;
      for (let k = 1; k < pts.length; k++) {
        const p = pts[k - 1]!;
        const q = pts[k]!;
        const vertical = p.x === q.x;
        const [at, lo, hi] = vertical ? [p.x, r.x, r.x + r.w] : [p.y, r.y, r.y + r.h];
        const [from, to] = vertical
          ? [Math.min(p.y, q.y), Math.max(p.y, q.y)]
          : [Math.min(p.x, q.x), Math.max(p.x, q.x)];
        const [spanLo, spanHi] = vertical ? [r.y, r.y + r.h] : [r.x, r.x + r.w];
        const hugs = at > lo && at < hi && Math.min(at - lo, hi - at) < 2 * G;
        const run = Math.min(to, spanHi) - Math.max(from, spanLo);
        if (hugs && run >= 4 * G) out.push(`wire ${w.id} hugs the edge of group ${id}`);
      }
    }
  }
  out.push(...busMarkCollisions(e, lib, routes, geo));
  comps.forEach((a, i) => {
    for (const b of comps.slice(i + 1))
      if (!bankPair(a, b) && meet(body(a), body(b))) out.push(`${name(a)} body over ${name(b)}`);
    for (const t of captions.get(a.id)!) {
      for (const b of comps) {
        if (b.id === a.id) continue;
        if (meet(t.r, body(b))) out.push(`${name(a)} caption "${t.text}" over ${name(b)}`);
        if (b.id > a.id)
          for (const u of captions.get(b.id)!)
            if (meet(t.r, u.r)) out.push(`${name(a)} caption over ${name(b)} caption`);
      }
      for (const [id, pts] of routes)
        if (pts.some((p, k) => k > 0 && segmentMeets(pts[k - 1]!, p, t.r)))
          out.push(`${name(a)} caption "${t.text}" crossed by wire ${id}`);
    }
  });
  return out;
}

/** A bus wire's width mark (slash plus bit count) must not sit on another mark, a junction
 *  or a pin, where it reads as belonging to the wrong wire. */
function busMarkCollisions(
  e: Example,
  lib: ChipLibrary,
  routes: Map<string, Vec2[]>,
  geo: Map<string, ReturnType<typeof symbolBounds>>,
): string[] {
  const out: string[] = [];
  const g = theme.gridSchematic;
  const px = theme.glyphText;
  const marks: { id: string; r: Rect }[] = [];
  const marked = busMarkedWires(
    e.board.wires,
    (id) => routes.get(id),
    (w) => wireBusWidth(e.board, lib, w) > 1,
    g,
  );
  for (const w of e.board.wires) {
    const pts = routes.get(w.id);
    if (!pts || pts.length < 2) continue;
    const width = wireBusWidth(e.board, lib, w);
    if (width <= 1) continue;
    if (!marked.has(w.id)) continue;
    const { slashA, slashB, badgePos } = busLabelGeometry(
      pointAlongPolyline(pts, w.busLabelT ?? 0.5),
      g,
    );
    const textW = String(width).length * 0.6 * px;
    const text = ink({ x: badgePos.x - textW / 2, y: badgePos.y - px / 2, w: textW, h: px });
    const x0 = Math.min(slashA.x, slashB.x, text.x);
    const y0 = Math.min(slashA.y, slashB.y, text.y);
    const x1 = Math.max(slashA.x, slashB.x, text.x + text.w);
    const y1 = Math.max(slashA.y, slashB.y, text.y + text.h);
    marks.push({ id: w.id, r: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
  }
  const dot = (p: Vec2): Rect => ({ x: p.x - 2, y: p.y - 2, w: 4, h: 4 });
  // Half a grid step apart at least: two marks closer than that read as one "44".
  const clear = (r: Rect): Rect => inset(r, -g / 4);
  marks.forEach((m, i) => {
    for (const n of marks.slice(i + 1))
      if (meet(clear(m.r), clear(n.r)))
        out.push(`width mark of wire ${m.id} crowds width mark of wire ${n.id}`);
    for (const c of e.board.components)
      if (meet(m.r, inset(geo.get(c.id)!.bounds, 1)))
        out.push(`width mark of wire ${m.id} over ${c.id}`);
    for (const j of e.board.junctions)
      if (meet(clear(m.r), dot(j.pos)))
        out.push(`width mark of wire ${m.id} over junction ${j.id}`);
    for (const [id, gm] of geo)
      for (const [pin, at] of gm.pins)
        if (meet(clear(m.r), dot(at))) out.push(`width mark of wire ${m.id} over pin ${id}.${pin}`);
    for (const w of e.board.wires)
      for (const end of [w.a, w.b])
        if (end.kind === 'tap' && meet(clear(m.r), dot(end.pos)))
          out.push(`width mark of wire ${m.id} over the tap of wire ${w.id}`);
  });
  return out;
}

describe('example board legibility', () => {
  it.each(EXAMPLES.map((e) => [e.id, e] as const))('%s draws nothing over anything', (_id, e) => {
    expect(collisions(e)).toEqual([]);
  });
});
