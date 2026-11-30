import { describe, expect, it } from 'vitest';
import { createRing, type RingStorage } from './ring';

function fakeStorage(
  seed: Record<string, string> = {},
): RingStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(seed));
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
}

const isNum = (x: unknown): x is number => typeof x === 'number';

describe('createRing', () => {
  it('keeps the newest entries up to its capacity, oldest first', () => {
    const ring = createRing(3, 'k', 1000, isNum);
    for (let i = 1; i <= 5; i++) ring.push(i);
    expect(ring.items()).toEqual([3, 4, 5]);
  });

  it('mirrors itself into storage and reads it back after a reload', () => {
    const storage = fakeStorage();
    const before = createRing(3, 'k', 1000, isNum);
    before.restore(storage);
    before.push(1);
    before.push(2);
    const after = createRing(3, 'k', 1000, isNum);
    after.push(9);
    after.restore(storage);
    expect(after.items()).toEqual([1, 2, 9]);
  });

  it('drops stored data it cannot read, or that is oversized, and starts empty', () => {
    for (const raw of ['not json', '{"a":1}', '["x"]', JSON.stringify(Array(2000).fill(1))]) {
      const storage = fakeStorage({ k: raw });
      const ring = createRing(3, 'k', 1000, isNum);
      ring.restore(storage);
      expect(ring.items()).toEqual([]);
      expect(storage.data.has('k')).toBe(false);
    }
  });

  it('stores only the newest entries that fit, so a reload never drops them all as oversized', () => {
    const storage = fakeStorage();
    const before = createRing(10, 'k', 12, isNum);
    before.restore(storage);
    for (let i = 100; i < 110; i++) before.push(i);
    const after = createRing(10, 'k', 12, isNum);
    after.restore(storage);
    expect(after.items()).toEqual([108, 109]);
  });

  it('keeps working in memory when storage throws', () => {
    const ring = createRing(2, 'k', 1000, isNum);
    ring.restore({
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => {},
    });
    ring.push(1);
    expect(ring.items()).toEqual([1]);
  });
});
