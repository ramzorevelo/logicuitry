// The breadboard tab as a file: Save, Save As, Open, close, and its share of the session.
// Kept apart from the schematic's document layer because the two files live side by side.

import type { Breadboard } from '../../core/breadboard/types';
import {
  breadboardFileName,
  rememberRecentBoard,
  saveBoardAs,
  writeBoardTo,
} from '../../io/boardFile';
import { BREADBOARD_ENABLED } from '../../io/features';
import { docFileWritable, exportDoc, filePickersSupported } from '../../io/fsAccess';
import { parseDocument, serializeDocument } from '../../io/library';
import type { DocFile } from '../../io/platform';
import type { Session } from '../../io/sessionStore';
import { useShellStore } from '../store';
import { useBreadboardStore, type BreadboardState } from './breadboardStore';

const bb = () => useBreadboardStore.getState();

/** The document as written: the live camera rides along, the rest is the doc itself. */
export function docToWrite(s: Pick<BreadboardState, 'doc' | 'view'>): Breadboard | null {
  if (!s.doc) return null;
  return s.view ? { ...s.doc, view: s.view } : s.doc;
}

const remember = (file: DocFile) =>
  void rememberRecentBoard({ name: file.name, file, openedAt: Date.now() }).catch(() => {
    // The recent list is a convenience.
  });

/** Save As; false when the picker was dismissed or the write failed. */
export async function saveBreadboardAs(): Promise<boolean> {
  const s = bb();
  const doc = docToWrite(s);
  const saved = s.doc;
  if (!doc) return false;
  try {
    const startIn = useShellStore.getState().boardsDir ?? undefined;
    const file = await saveBoardAs(doc, breadboardFileName(doc), startIn);
    if (!file) return false;
    bb().markSaved(docFileWritable(file) ? file : null, saved ?? undefined);
    if (docFileWritable(file)) remember(file);
    return true;
  } catch (e) {
    bb().setNotice(`Save: ${(e as Error).message}`);
    return false;
  }
}

/** Save to the file it came from, else Save As, else a download. */
export async function saveBreadboard(): Promise<boolean> {
  const s = bb();
  const doc = docToWrite(s);
  const saved = s.doc;
  if (!doc) return false;
  if (!s.file) {
    if (filePickersSupported()) return saveBreadboardAs();
    exportDoc(doc, breadboardFileName(doc));
    bb().markSaved(null, saved ?? undefined);
    return true;
  }
  try {
    if (await writeBoardTo(s.file, doc)) {
      bb().markSaved(s.file, saved ?? undefined);
      remember(s.file);
      return true;
    }
    return saveBreadboardAs();
  } catch (e) {
    bb().setNotice(`Save: ${(e as Error).message}`);
    return false;
  }
}

/** Opens a `.lcirbb` into the breadboard tab, asking first when the open one has unsaved edits. */
export function openBreadboardDoc(doc: Breadboard, file: DocFile | null): void {
  bb().requestDiscard('Open another breadboard', () => {
    const writable = file && docFileWritable(file) ? file : null;
    bb().adopt(doc, writable);
    if (writable) remember(writable);
  });
}

export function closeBreadboard(): void {
  bb().requestDiscard('Close the breadboard', () => bb().close());
}

/** The tab's share of the autosave, ready to spread; empty when no breadboard is open. */
export function breadboardSessionOf(
  s: Pick<BreadboardState, 'doc' | 'view' | 'file' | 'clean'>,
): Pick<Session, 'breadboard'> {
  const doc = docToWrite(s);
  if (!doc) return {};
  return { breadboard: { doc, ...(s.file ? { file: s.file } : {}), dirty: s.doc !== s.clean } };
}

/**
 * Puts a session's breadboard back, through the normal parse so a stale or hand-edited
 * session is migrated and validated like a file. Never in front: the schematic opens first.
 */
export function restoreBreadboardSession(session: Pick<Session, 'breadboard'>): boolean {
  const saved = session.breadboard;
  if (!saved || !BREADBOARD_ENABLED) return false;
  try {
    const doc = parseDocument(serializeDocument(saved.doc));
    if (doc.format !== 'lcir.breadboard') return false;
    bb().adopt(doc, saved.file ?? null, { dirty: saved.dirty, front: false });
    return true;
  } catch {
    return false;
  }
}
