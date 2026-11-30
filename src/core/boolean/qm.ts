// Exact two-level minimization for 0..8 variables. Up to four it is the K-map's own search, so
// a state machine's equations and Analyze always agree; past four, Quine-McCluskey primes and a
// branch-and-bound cover with the same ordering (fewest terms, fewest literals, lowest minterms).

import * as bv from '../value/busValue';
import { MAX_KMAP_INPUTS, MIN_KMAP_INPUTS, minimumCovers } from './kmap';
import { MAX_TABLE_INPUTS, type TruthTable } from './truthTable';

/** A product term: bits under `mask` are free, the rest must equal `value`. MSB = variable 0. */
export interface Cube {
  value: number;
  mask: number;
}

/** Search nodes before the cover search settles for the best cover found so far. Reached only
 *  by functions far denser than any state machine in the course; still deterministic. */
const SEARCH_BUDGET = 200_000;

export function cubeMinterms(n: number, cube: Cube): number[] {
  const out: number[] = [];
  for (let m = 0; m < 1 << n; m++) if ((m & ~cube.mask) === (cube.value & ~cube.mask)) out.push(m);
  return out;
}

export function cubeLiterals(n: number, cube: Cube): number {
  let free = 0;
  for (let b = 0; b < n; b++) if (cube.mask & (1 << b)) free++;
  return n - free;
}

function cubeOfMinterms(group: readonly number[]): Cube {
  const and = group.reduce((a, m) => a & m);
  const or = group.reduce((a, m) => a | m);
  return { value: and, mask: and ^ or };
}

function compareLists(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i]! !== b[i]!) return a[i]! - b[i]!;
  return a.length - b.length;
}

function compareCovers(n: number, a: readonly Cube[], b: readonly Cube[]): number {
  const lists = (c: readonly Cube[]) => c.map((q) => cubeMinterms(n, q)).sort(compareLists);
  const la = lists(a);
  const lb = lists(b);
  for (let i = 0; i < Math.min(la.length, lb.length); i++) {
    const d = compareLists(la[i]!, lb[i]!);
    if (d !== 0) return d;
  }
  return la.length - lb.length;
}

function viaKmap(n: number, ones: ReadonlySet<number>, dcs: ReadonlySet<number>): Cube[] {
  const table: TruthTable = {
    inputPaths: Array.from({ length: n }, (_, i) => `v${i}`),
    outputPaths: ['y'],
    rows: Array.from({ length: 1 << n }, (_, m) => [bv.known(ones.has(m) ? 1 : 0, 1)]),
  };
  const cover = minimumCovers(table, 0, dcs)[0] ?? [];
  return cover.map(cubeOfMinterms);
}

function primes(n: number, ones: ReadonlySet<number>, dcs: ReadonlySet<number>): Cube[] {
  let level = new Map<string, Cube>();
  for (let m = 0; m < 1 << n; m++)
    if (ones.has(m) || dcs.has(m)) level.set(`${m}:0`, { value: m, mask: 0 });
  const found: Cube[] = [];
  while (level.size > 0) {
    const cubes = [...level.values()];
    const merged = new Set<string>();
    const next = new Map<string, Cube>();
    for (let i = 0; i < cubes.length; i++)
      for (let j = i + 1; j < cubes.length; j++) {
        const a = cubes[i]!;
        const b = cubes[j]!;
        if (a.mask !== b.mask) continue;
        const diff = a.value ^ b.value;
        if (diff === 0 || (diff & (diff - 1)) !== 0) continue;
        const c = { value: a.value & ~diff, mask: a.mask | diff };
        next.set(`${c.value}:${c.mask}`, c);
        merged.add(`${a.value}:${a.mask}`);
        merged.add(`${b.value}:${b.mask}`);
      }
    for (const [key, c] of level) if (!merged.has(key)) found.push(c);
    level = next;
  }
  // A prime made only of don't-cares never helps a cover.
  return found.filter((c) => cubeMinterms(n, c).some((m) => ones.has(m)));
}

/** Exported so tests can hold it against the K-map search on small functions. */
export function viaQuineMcCluskey(
  n: number,
  ones: ReadonlySet<number>,
  dcs: ReadonlySet<number>,
): Cube[] {
  return quineMcCluskey(n, ones, dcs).cover;
}

function quineMcCluskey(
  n: number,
  ones: ReadonlySet<number>,
  dcs: ReadonlySet<number>,
): { cover: Cube[]; exact: boolean } {
  const ps = primes(n, ones, dcs).sort((a, b) =>
    compareLists(cubeMinterms(n, a), cubeMinterms(n, b)),
  );
  const targets = [...ones].sort((a, b) => a - b);
  const covers = ps.map((p) => new Set(cubeMinterms(n, p).filter((m) => ones.has(m))));
  const byTarget = new Map(
    targets.map((t) => [t, ps.flatMap((_, i) => (covers[i]!.has(t) ? [i] : []))]),
  );
  const lits = ps.map((p) => cubeLiterals(n, p));

  let best: number[] | null = null;
  let bestLits = Infinity;
  let nodes = 0;
  const better = (chosen: number[], total: number): boolean => {
    if (!best) return true;
    if (chosen.length !== best.length) return chosen.length < best.length;
    if (total !== bestLits) return total < bestLits;
    const as = (ix: number[]) => ix.map((i) => ps[i]!);
    return compareCovers(n, as(chosen), as(best)) < 0;
  };
  const search = (chosen: number[], total: number, uncovered: Set<number>): void => {
    nodes++;
    if (uncovered.size === 0) {
      if (better(chosen, total)) {
        best = chosen;
        bestLits = total;
      }
      return;
    }
    if (best && (chosen.length >= best.length || nodes > SEARCH_BUDGET)) return;
    let pick = -1;
    let fewest = Infinity;
    for (const t of uncovered) {
      const k = byTarget.get(t)!.length;
      if (k < fewest || (k === fewest && t < pick)) {
        fewest = k;
        pick = t;
      }
    }
    for (const i of byTarget.get(pick)!) {
      const rest = new Set(uncovered);
      for (const m of covers[i]!) rest.delete(m);
      search([...chosen, i], total + lits[i]!, rest);
    }
  };
  search([], 0, new Set(targets));
  return { cover: (best ?? []).map((i) => ps[i]!), exact: nodes <= SEARCH_BUDGET };
}

/** The minimum sum-of-products cover of `ones` over `n` variables, `dontCares` free. */
export function minimalSop(
  n: number,
  ones: Iterable<number>,
  dontCares: Iterable<number> = [],
): Cube[] {
  return minimizeSop(n, ones, dontCares).cover;
}

/** `minimalSop`, saying whether the cover is proven minimal (false only past the search budget). */
export function minimizeSop(
  n: number,
  ones: Iterable<number>,
  dontCares: Iterable<number> = [],
): { cover: Cube[]; exact: boolean } {
  if (n < 0 || n > MAX_TABLE_INPUTS)
    throw new RangeError(`minimization supports 0..${MAX_TABLE_INPUTS} variables, got ${n}`);
  const on = new Set(ones);
  const dc = new Set([...dontCares].filter((m) => !on.has(m)));
  if (on.size === 0) return { cover: [], exact: true };
  if (on.size + dc.size === 1 << n)
    return { cover: [{ value: 0, mask: (1 << n) - 1 }], exact: true };
  if (n >= MIN_KMAP_INPUTS && n <= MAX_KMAP_INPUTS)
    return { cover: viaKmap(n, on, dc), exact: true };
  return quineMcCluskey(n, on, dc);
}
