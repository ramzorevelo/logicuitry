import { describe, expect, it } from 'vitest';
import { packGates } from './packing';
import type { SnapshotPart } from './types';

const nand = (path: string) => ({ path, part: '74LS00' });

describe('packGates', () => {
  it('fills sections in natural path order, not array order', () => {
    const p = packGates(['main/nand10', 'main/nand2', 'main/nand1'].map(nand));
    expect(p.gates).toEqual([
      { path: 'main/nand1', dip: '+1', section: 1 },
      { path: 'main/nand2', dip: '+1', section: 2 },
      { path: 'main/nand10', dip: '+1', section: 3 },
    ]);
    expect(p.dips).toEqual([
      {
        id: '+1',
        part: '74LS00',
        fresh: true,
        sections: ['main/nand1', 'main/nand2', 'main/nand10', undefined],
      },
    ]);
  });

  it('opens a new DIP only when every section of that part is taken', () => {
    const p = packGates([
      ...['g1', 'g2', 'g3', 'g4', 'g5'].map((g) => nand(`main/${g}`)),
      { path: 'main/x', part: '74LS08' },
    ]);
    expect(p.dips.map((d) => [d.id, d.part])).toEqual([
      ['+1', '74LS00'],
      ['+2', '74LS00'],
      ['+3', '74LS08'],
    ]);
  });

  it('keeps stored sections, then fills the spare ones of existing DIPs first', () => {
    const parts: SnapshotPart[] = [
      { id: 'U3', kind: 'dip', part: '74LS00', from: ['main/a'] },
      { id: 'U1', kind: 'dip', part: '74LS00', from: ['main/b'] },
    ];
    const prev = {
      parts,
      packing: [
        { path: 'main/a', dip: 'U3', section: 4 },
        { path: 'main/b', dip: 'U1', section: 2 },
      ],
    };
    const p = packGates(['main/a', 'main/b', 'main/c', 'main/d'].map(nand), prev);
    expect(p.gates).toEqual([
      { path: 'main/a', dip: 'U3', section: 4 },
      { path: 'main/b', dip: 'U1', section: 2 },
      { path: 'main/c', dip: 'U1', section: 1 },
      { path: 'main/d', dip: 'U1', section: 3 },
    ]);
    expect(p.dips.map((d) => d.id)).toEqual(['U1', 'U3']);
  });

  it('moves a gate whose part changed and drops a DIP left empty', () => {
    const prev = {
      parts: [{ id: 'U1', kind: 'dip' as const, part: '74LS00', from: ['main/a'] }],
      packing: [{ path: 'main/a', dip: 'U1', section: 1 }],
    };
    const p = packGates([{ path: 'main/a', part: '74LS08' }], prev);
    expect(p.gates).toEqual([{ path: 'main/a', dip: '+1', section: 1 }]);
    expect(p.dips.map((d) => d.id)).toEqual(['+1']);
  });
});
