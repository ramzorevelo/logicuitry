// Derived reads per machine object. Every edit replaces the machine, so a WeakMap keyed by it
// is exact: a clock edge or an input flip keeps the object and recomputes nothing.

import { machineChecks, type MachineCheck } from '../../core/fsm/check';
import { encodeStates, type Encoded } from '../../core/fsm/encode';
import { machineEquations, type MachineEquations } from '../../core/fsm/equations';
import {
  outputTable,
  stateTable,
  type OutputTableRow,
  type StateTableRow,
  type TableOptions,
} from '../../core/fsm/table';
import type { Machine } from '../../core/fsm/types';

function memo<T>(compute: (m: Machine) => T): (m: Machine) => T {
  const cache = new WeakMap<Machine, T>();
  return (m) => {
    if (cache.has(m)) return cache.get(m)!;
    const value = compute(m);
    cache.set(m, value);
    return value;
  };
}

export const checksOf: (m: Machine) => MachineCheck[] = memo(machineChecks);
export const encodingOf: (m: Machine) => Encoded = memo(encodeStates);
export const equationsOf: (m: Machine) => MachineEquations = memo(machineEquations);
export const outputTableOf: (m: Machine) => OutputTableRow[] = memo(outputTable);

const tables = new WeakMap<Machine, Map<string, StateTableRow[]>>();

export function stateTableOf(m: Machine, opts: TableOptions): StateTableRow[] {
  const key = `${opts.compact ? 1 : 0}${opts.unusedCodes ? 1 : 0}`;
  let byOpts = tables.get(m);
  if (!byOpts) {
    byOpts = new Map();
    tables.set(m, byOpts);
  }
  let rows = byOpts.get(key);
  if (!rows) {
    rows = stateTable(m, opts);
    byOpts.set(key, rows);
  }
  return rows;
}
