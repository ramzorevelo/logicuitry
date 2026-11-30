// Where a generated group's machine is and whether the group still matches it.

import type { FsmLink } from '../model/types';
import { machineHash } from './hash';
import type { Machine } from './types';

/** A machine the lookup can find: an open States tab, or a file in the library's `machines/`. */
export interface MachineSource {
  machine: Machine;
  from: 'tab' | 'library';
  /** Never written to a file: an unsaved tab. */
  unsaved?: boolean;
  /** The file it was read from, to tell two library matches apart. */
  fileName?: string;
}

export type LinkStatus =
  | { kind: 'sync' | 'stale'; source: MachineSource }
  | { kind: 'missing' }
  | { kind: 'ambiguous'; sources: MachineSource[] };

/** Open tabs first (unsaved edits count), then the library; two library files of one id pick
 *  neither, since updating from the wrong one would silently rebuild a different machine. */
export function linkStatus(link: FsmLink, sources: readonly MachineSource[]): LinkStatus {
  const ofId = sources.filter((s) => s.machine.id === link.machineId);
  const tab = ofId.find((s) => s.from === 'tab');
  const found = tab ? [tab] : ofId;
  if (found.length === 0) return { kind: 'missing' };
  if (found.length > 1) return { kind: 'ambiguous', sources: found };
  const source = found[0]!;
  return { kind: machineHash(source.machine) === link.hash ? 'sync' : 'stale', source };
}
