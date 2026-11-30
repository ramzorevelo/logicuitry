// Load/save pipeline for library files. Load: parse -> migrate (old versions keep
// loading) -> validate -> typed. Save: stamp the envelope and pretty-print. The
// parse half is pure and node-testable; fsAccess supplies the bytes.

import type { Breadboard } from '../core/breadboard/types';
import type { Machine } from '../core/fsm/types';
import type { Board, ChipDef, Group, Lesson } from '../core/model/types';
import { migrate } from './migrations';
import { repairLesson, validateDocument } from './validate';

export type LibraryDoc = ChipDef | Board | Lesson | Breadboard | Machine;

export class LibraryLoadError extends Error {
  constructor(
    message: string,
    readonly errors: string[] = [],
  ) {
    super(message);
    this.name = 'LibraryLoadError';
  }
}

/** JSON text -> migrated, schema-valid, typed document. Throws on any failure. */
export function parseDocument(text: string): LibraryDoc {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // Not the parser's message: on a photo or video it echoes binary bytes.
    throw new LibraryLoadError('not a Logicuitry file');
  }
  if (typeof raw !== 'object' || raw === null)
    throw new LibraryLoadError('file is not a JSON object');

  const migrated = migrate(raw as Record<string, unknown>);
  const result = validateDocument(migrated);
  if (!result.valid) throw new LibraryLoadError('file failed schema validation', result.errors);
  const doc = migrated as unknown as LibraryDoc;
  return doc.format === 'lcir.lesson' ? repairLesson(doc).lesson : doc;
}

export function serializeDocument(doc: LibraryDoc): string {
  return `${JSON.stringify(doc.format === 'lcir.board' ? oldestBoardFormat(doc) : doc, null, 2)}\n`;
}

/** An emptied generated group counts as gone, as it does for its state record. */
function linksMachine(board: Board): boolean {
  const used = new Set(board.components.map((c) => c.group));
  return (board.groups ?? []).some((g) => g.fsm && used.has(g.id));
}

function withoutMachineLink(group: Group): Group {
  const plain = { ...group };
  delete plain.fsm;
  return plain;
}

const usesBoardV17 = (board: Board): boolean =>
  (board.stateMachines?.length ?? 0) > 0 || linksMachine(board);

/**
 * Board v17 only added optional `stateMachines` and group `fsm` links, so a board without
 * them is written as v16: the app before it refuses any newer version, and a class mid-update
 * would otherwise lose every file the new app saved.
 */
function oldestBoardFormat(board: Board): Board | Record<string, unknown> {
  if (usesBoardV17(board)) return board;
  const old: Record<string, unknown> = { ...board, formatVersion: 16 };
  delete old['stateMachines'];
  if (board.groups) old['groups'] = board.groups.map(withoutMachineLink);
  return old;
}
