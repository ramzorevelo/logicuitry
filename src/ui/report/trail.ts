// What the app did just before a bug: workbench, tool and power changes, opens and saves, undo,
// dialogs, lesson steps. Names and counts only, never board content, labels, net names or lesson
// text: the report form is anonymous and students may send one.

import { createRing, type RingStorage } from './ring';

export interface TrailEntry {
  at: number;
  event: string;
  detail?: string;
}

export const TRAIL_CAPACITY = 40;
const TRAIL_KEY = 'lcir.reportTrail';

const isEntry = (x: unknown): x is TrailEntry => {
  const e = x as Partial<TrailEntry> | null;
  return (
    typeof e === 'object' &&
    e !== null &&
    typeof e.at === 'number' &&
    typeof e.event === 'string' &&
    (e.detail === undefined || typeof e.detail === 'string')
  );
};

const ring = createRing<TrailEntry>(TRAIL_CAPACITY, TRAIL_KEY, 64_000, isEntry);

export function trail(event: string, detail?: string): void {
  ring.push({ at: Date.now(), event, ...(detail !== undefined ? { detail } : {}) });
}

export function recentTrail(): readonly TrailEntry[] {
  return ring.items();
}

export function restoreTrail(storage: RingStorage): void {
  ring.restore(storage);
}

/** For tests: an empty ring with no storage behind it. */
export function resetTrail(): void {
  ring.clear();
}
