// The one jumper shape: straight runs joined by smooth corners. Drawing and the
// lead-crossing test both read it, so what is refused is exactly what is drawn.

import type { Point } from '../model/types';

/** Corner radius in pitch units, clipped to half of either neighbouring run. */
export const BEND_RADIUS = 0.7;

export type PathCmd =
  | { kind: 'M'; p: Point }
  | { kind: 'L'; p: Point }
  | { kind: 'Q'; c: Point; p: Point };

/** Commands for a jumper through `points` (ends and bends), in the same units as the input. */
export function jumperPath(points: readonly Point[], radius = BEND_RADIUS): PathCmd[] {
  const first = points[0];
  if (!first) return [];
  const out: PathCmd[] = [{ kind: 'M', p: first }];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!;
    const c = points[i]!;
    const next = points[i + 1]!;
    const l1 = Math.hypot(c.x - prev.x, c.y - prev.y);
    const l2 = Math.hypot(next.x - c.x, next.y - c.y);
    if (l1 === 0 || l2 === 0) continue;
    const r = Math.min(radius, l1 / 2, l2 / 2);
    out.push({
      kind: 'L',
      p: { x: c.x + ((prev.x - c.x) / l1) * r, y: c.y + ((prev.y - c.y) / l1) * r },
    });
    out.push({
      kind: 'Q',
      c,
      p: { x: c.x + ((next.x - c.x) / l2) * r, y: c.y + ((next.y - c.y) / l2) * r },
    });
  }
  out.push({ kind: 'L', p: points[points.length - 1]! });
  return out;
}

/** The path as a polyline no coarser than `step`, for hit and clearance tests. */
export function sampleJumper(points: readonly Point[], step = 0.1, radius = BEND_RADIUS): Point[] {
  const out: Point[] = [];
  let at: Point | null = null;
  for (const cmd of jumperPath(points, radius)) {
    if (cmd.kind === 'M') {
      at = cmd.p;
      out.push(at);
      continue;
    }
    const from: Point = at!;
    const len =
      cmd.kind === 'L'
        ? Math.hypot(cmd.p.x - from.x, cmd.p.y - from.y)
        : Math.hypot(cmd.c.x - from.x, cmd.c.y - from.y) +
          Math.hypot(cmd.p.x - cmd.c.x, cmd.p.y - cmd.c.y);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      if (cmd.kind === 'L') {
        out.push({ x: from.x + (cmd.p.x - from.x) * t, y: from.y + (cmd.p.y - from.y) * t });
      } else {
        const u = 1 - t;
        out.push({
          x: u * u * from.x + 2 * u * t * cmd.c.x + t * t * cmd.p.x,
          y: u * u * from.y + 2 * u * t * cmd.c.y + t * t * cmd.p.y,
        });
      }
    }
    at = cmd.p;
  }
  return out;
}

/** Shortest distance from `p` to a polyline. */
export function distanceToPolyline(p: Point, line: readonly Point[]): number {
  let best = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t =
      len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  if (line.length === 1) best = Math.hypot(p.x - line[0]!.x, p.y - line[0]!.y);
  return best;
}
