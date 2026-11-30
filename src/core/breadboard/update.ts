// Breadboard documents from a schematic: create one, and push schematic edits
// into one. One way only: the breadboard never writes back.

import { naturalCompare } from '../boolean/expr';
import type { Board, ChipLibrary } from '../model/types';
import { takeSnapshot, type DefaultedChoice } from './snapshot';
import type {
  BbEndpoint,
  BbPart,
  Breadboard,
  PackedGate,
  SkippedComponent,
  Snapshot,
  SnapshotNet,
  SnapshotPart,
} from './types';

export interface NetChange {
  /** The net's name after the update, or before it for a net that is gone. */
  name: string;
  added: BbEndpoint[];
  removed: BbEndpoint[];
}

export interface UpdateReport {
  /** New parts, all in the tray. */
  added: SnapshotPart[];
  /** Parts that left the document; their holes are free and jumpers stay. */
  removed: SnapshotPart[];
  netsChanged: NetChange[];
  packed: PackedGate[];
  defaulted: DefaultedChoice[];
  skipped: SkippedComponent[];
}

export type UpdateResult =
  | { ok: true; doc: Breadboard; report: UpdateReport }
  | { ok: false; reason: 'board-mismatch' };

export const FIRST_BOARD_ID = 'B1';

function trayPart(p: SnapshotPart): BbPart {
  switch (p.kind) {
    case 'dip':
      return { id: p.id, kind: 'dip', part: p.part ?? '' };
    case 'led':
      return { id: p.id, kind: 'led', color: p.color ?? 'red' };
    case 'switch':
      return { id: p.id, kind: 'switch' };
    case 'button':
      return { id: p.id, kind: 'button' };
  }
}

/** Every physical part in the tray, on one half board. */
export function newBreadboard(board: Board, lib: ChipLibrary, fileName: string): Breadboard {
  const { snapshot } = takeSnapshot(board, lib);
  return {
    format: 'lcir.breadboard',
    formatVersion: 1,
    id: `bb-${board.id}`,
    name: board.name,
    source: { file: fileName, boardId: board.id },
    snapshot,
    timing: { ...board.timing },
    boards: [{ id: FIRST_BOARD_ID, size: 'half', at: { x: 0, y: 0 } }],
    parts: snapshot.parts.map(trayPart),
    jumpers: [],
    view: { x: 0, y: 0, zoom: 1 },
  };
}

/** Same kind and package: anything else is a remove plus an add. */
function samePart(doc: BbPart, snap: SnapshotPart): boolean {
  return doc.kind === snap.kind && (doc.kind !== 'dip' || doc.part === snap.part);
}

const endpointKey = (e: BbEndpoint) => `${e.part}.${e.pin}`;
const netKey = (n: SnapshotNet) => n.endpoints.map(endpointKey).sort().join(' ');

/** Nets whose endpoint set changed, each paired with the old net it overlaps most. */
function netChanges(before: readonly SnapshotNet[], after: readonly SnapshotNet[]): NetChange[] {
  const beforeKeys = new Set(before.map(netKey));
  const afterKeys = new Set(after.map(netKey));
  const gone = before.filter((n) => !afterKeys.has(netKey(n)));
  const changed = after.filter((n) => !beforeKeys.has(netKey(n)));
  const paired = new Set<SnapshotNet>();
  const out: NetChange[] = [];
  for (const net of changed) {
    const mine = new Set(net.endpoints.map(endpointKey));
    let best: SnapshotNet | undefined;
    let bestShared = 0;
    for (const old of gone) {
      if (paired.has(old)) continue;
      const shared = old.endpoints.filter((e) => mine.has(endpointKey(e))).length;
      const better =
        shared > bestShared || (shared === bestShared && shared > 0 && old.name === net.name);
      if (better) {
        best = old;
        bestShared = shared;
      }
    }
    if (best) paired.add(best);
    const theirs = new Set(best?.endpoints.map(endpointKey));
    out.push({
      name: net.name,
      added: net.endpoints.filter((e) => !theirs.has(endpointKey(e))),
      removed: best?.endpoints.filter((e) => !mine.has(endpointKey(e))) ?? [],
    });
  }
  for (const old of gone)
    if (!paired.has(old)) out.push({ name: old.name, added: [], removed: old.endpoints });
  return out.sort((a, b) => naturalCompare(a.name, b.name));
}

function asSnapshotPart(p: BbPart, prev: Snapshot): SnapshotPart | undefined {
  if (p.kind === 'resistor') return undefined;
  const known = prev.parts.find((s) => s.id === p.id);
  if (known) return known;
  return { id: p.id, kind: p.kind, ...(p.kind === 'dip' ? { part: p.part } : {}), from: [] };
}

/**
 * Push the schematic into the breadboard. Seated parts and jumpers never
 * move; a removed part leaves the document; a new part joins the tray.
 */
export function updateFromSchematic(doc: Breadboard, board: Board, lib: ChipLibrary): UpdateResult {
  if (board.id !== doc.source.boardId) return { ok: false, reason: 'board-mismatch' };
  const { snapshot, defaulted } = takeSnapshot(board, lib, doc.snapshot);
  const wanted = new Map(snapshot.parts.map((p) => [p.id, p]));

  const removed: SnapshotPart[] = [];
  const kept: BbPart[] = [];
  for (const p of doc.parts) {
    if (p.kind === 'resistor') {
      kept.push(p);
      continue;
    }
    const snap = wanted.get(p.id);
    if (snap && samePart(p, snap)) {
      kept.push(
        p.kind === 'led' && snap.color && p.color !== snap.color ? { ...p, color: snap.color } : p,
      );
      continue;
    }
    const gone = asSnapshotPart(p, doc.snapshot);
    if (gone) removed.push(gone);
  }
  const keptIds = new Set(kept.map((p) => p.id));
  const added = snapshot.parts.filter((p) => !keptIds.has(p.id));

  return {
    ok: true,
    doc: {
      ...doc,
      snapshot,
      timing: { ...board.timing },
      parts: [...kept, ...added.map(trayPart)],
    },
    report: {
      added,
      removed,
      netsChanged: netChanges(doc.snapshot.nets, snapshot.nets),
      packed: snapshot.packing,
      defaulted,
      skipped: snapshot.skipped,
    },
  };
}
