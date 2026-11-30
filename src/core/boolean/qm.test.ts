import { describe, expect, it } from 'vitest';
import { cubeLiterals, cubeMinterms, minimalSop, viaQuineMcCluskey, type Cube } from './qm';

/** Deterministic test data; core never reaches for Math.random. */
function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function covered(n: number, cover: readonly Cube[]): Set<number> {
  return new Set(cover.flatMap((c) => cubeMinterms(n, c)));
}

function assertCover(n: number, ones: Set<number>, dcs: Set<number>, cover: readonly Cube[]): void {
  const got = covered(n, cover);
  for (const m of ones) expect(got.has(m)).toBe(true);
  for (const m of got) expect(ones.has(m) || dcs.has(m)).toBe(true);
}

const cost = (n: number, cover: readonly Cube[]) => [
  cover.length,
  cover.reduce((s, c) => s + cubeLiterals(n, c), 0),
];

describe('minimalSop', () => {
  it('handles the constants and a lone variable', () => {
    expect(minimalSop(3, [])).toEqual([]);
    expect(minimalSop(2, [0, 1, 2, 3])).toEqual([{ value: 0, mask: 3 }]);
    expect(minimalSop(0, [0])).toEqual([{ value: 0, mask: 0 }]);
    expect(minimalSop(1, [0])).toEqual([{ value: 0, mask: 0 }]);
    expect(minimalSop(1, [1], [0])).toEqual([{ value: 0, mask: 1 }]);
  });

  it("finds the textbook traffic-light D0 = S1'S0'TA' + S1S0'TB'", () => {
    // Variables S1 S0 TA TB, MSB first.
    const ones = [0b0000, 0b0001, 0b1000, 0b1010];
    const cover = minimalSop(4, ones);
    expect(cover).toHaveLength(2);
    expect(cost(4, cover)).toEqual([2, 6]);
  });

  it('agrees with the K-map search on every 3-variable function', () => {
    for (let f = 0; f < 256; f++) {
      const ones = new Set([...Array(8).keys()].filter((m) => (f >> m) & 1));
      const kmap = minimalSop(3, ones);
      const qm = viaQuineMcCluskey(3, ones, new Set());
      expect(cost(3, qm)).toEqual(cost(3, kmap));
      assertCover(3, ones, new Set(), qm);
    }
  });

  it("agrees with the K-map search on sampled 4-variable functions with don't-cares", () => {
    const rand = lcg(42);
    for (let k = 0; k < 300; k++) {
      const ones = new Set<number>();
      const dcs = new Set<number>();
      for (let m = 0; m < 16; m++) {
        const r = rand();
        if (r < 0.4) ones.add(m);
        else if (r < 0.55) dcs.add(m);
      }
      const kmap = minimalSop(4, ones, dcs);
      const qm = viaQuineMcCluskey(4, ones, dcs);
      expect(cost(4, qm)).toEqual(cost(4, kmap));
      assertCover(4, ones, dcs, kmap);
    }
  });

  it('covers 5- to 8-variable functions exactly, deterministically', () => {
    const rand = lcg(7);
    for (const n of [5, 6, 7, 8]) {
      for (let k = 0; k < 6; k++) {
        const ones = new Set<number>();
        const dcs = new Set<number>();
        for (let m = 0; m < 1 << n; m++) {
          const r = rand();
          if (r < 0.2) ones.add(m);
          else if (r < 0.3) dcs.add(m);
        }
        const a = minimalSop(n, ones, dcs);
        assertCover(n, ones, dcs, a);
        expect(minimalSop(n, ones, dcs)).toEqual(a);
      }
    }
  });

  it('finds the two-term cover of an 8-variable function', () => {
    // f = v0 v1 + v6' v7', with nothing else on.
    const ones: number[] = [];
    for (let m = 0; m < 256; m++) if ((m & 0xc0) === 0xc0 || (m & 0x03) === 0) ones.push(m);
    expect(cost(8, minimalSop(8, ones))).toEqual([2, 4]);
  });
});
