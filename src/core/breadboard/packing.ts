// Loose schematic gates into 74LS package sections, stable across updates.

import { naturalCompare } from '../boolean/expr';
import { getPackage } from '../parts/packages';
import type { PackedGate, SnapshotPart } from './types';

/** One loose gate bit, with the package part its gate key resolved to. */
export interface LooseGate {
  path: string;
  part: string;
}

/** A packed DIP: `id` is its designator, or a provisional `+n` until the snapshot names it. */
export interface PackedDip {
  id: string;
  part: string;
  fresh: boolean;
  /** Gate path per section, index 0 = section 1. */
  sections: (string | undefined)[];
}

export interface Packing {
  /** By gate path, natural order; `dip` is the DIP's `id`. */
  gates: PackedGate[];
  /** Existing DIPs that kept a gate, natural order, then fresh ones in opening order. */
  dips: PackedDip[];
}

export interface PrevPacking {
  packing: readonly PackedGate[];
  parts: readonly SnapshotPart[];
}

const sectionCount = (part: string): number => getPackage(part)?.gates ?? 0;

/**
 * Stored assignments stay, then spare sections of existing DIPs fill, then a
 * new DIP opens. Gates go in natural path order, so array order never matters.
 */
export function packGates(gates: readonly LooseGate[], prev?: PrevPacking): Packing {
  const sorted = [...gates].sort((a, b) => naturalCompare(a.path, b.path));
  const prevParts = new Map((prev?.parts ?? []).map((p) => [p.id, p]));
  const existing = new Map<string, PackedDip>();
  for (const g of prev?.packing ?? []) {
    const part = prevParts.get(g.dip);
    if (existing.has(g.dip) || part?.kind !== 'dip' || !part.part) continue;
    const n = sectionCount(part.part);
    if (n > 0)
      existing.set(g.dip, {
        id: g.dip,
        part: part.part,
        fresh: false,
        sections: Array<undefined>(n).fill(undefined),
      });
  }
  const ordered = [...existing.values()].sort((a, b) => naturalCompare(a.id, b.id));
  const fresh: PackedDip[] = [];
  const at = new Map<string, { dip: PackedDip; section: number }>();
  const place = (path: string, dip: PackedDip, section: number) => {
    dip.sections[section - 1] = path;
    at.set(path, { dip, section });
  };

  const prevByPath = new Map((prev?.packing ?? []).map((g) => [g.path, g]));
  const unplaced: LooseGate[] = [];
  for (const gate of sorted) {
    const was = prevByPath.get(gate.path);
    const dip = was ? existing.get(was.dip) : undefined;
    const slot = was ? was.section - 1 : -1;
    if (dip?.part === gate.part && slot >= 0 && slot < dip.sections.length && !dip.sections[slot])
      place(gate.path, dip, slot + 1);
    else unplaced.push(gate);
  }

  for (const gate of unplaced) {
    const spare = [...ordered, ...fresh]
      .filter((d) => d.part === gate.part)
      .map((dip) => ({ dip, slot: dip.sections.findIndex((s) => s === undefined) }))
      .find((c) => c.slot >= 0);
    if (spare) {
      place(gate.path, spare.dip, spare.slot + 1);
      continue;
    }
    const n = sectionCount(gate.part);
    if (n === 0) continue;
    const dip: PackedDip = {
      id: `+${fresh.length + 1}`,
      part: gate.part,
      fresh: true,
      sections: Array<undefined>(n).fill(undefined),
    };
    fresh.push(dip);
    place(gate.path, dip, 1);
  }

  return {
    gates: sorted.flatMap((g) => {
      const a = at.get(g.path);
      return a ? [{ path: g.path, dip: a.dip.id, section: a.section }] : [];
    }),
    dips: [...ordered.filter((d) => d.sections.some((s) => s !== undefined)), ...fresh],
  };
}
