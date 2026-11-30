// States tabs as files: New, Open, Save, Save As, close guards and their share of the session.

import { create } from 'zustand';
import { blankMachine } from '../../core/fsm/edit';
import { snailMachine, trafficLightMachine } from '../../core/fsm/examples';
import type { Machine } from '../../core/fsm/types';
import { slugify, uniqueId } from '../../core/lesson/edit';
import { machineFileName, pickDocumentFiles, readDocumentFile } from '../../io/boardFile';
import { FSM_EXT } from '../../io/docExtensions';
import {
  docFileWritable,
  exportDoc,
  filePickersSupported,
  listFiles,
  pickSavePath,
  PermissionLapsedError,
  writeDoc,
  writeDocFile,
  type DocFile,
  type LibraryDir,
} from '../../io/fsAccess';
import { parseDocument, serializeDocument } from '../../io/library';
import {
  loadSession,
  saveSession,
  type Session,
  type SessionMachineTab,
} from '../../io/sessionStore';
import { validateDocument } from '../../io/validate';
import { useShellStore } from '../store';
import { useStatesStore, type StatesState } from './statesStore';

const states = () => useStatesStore.getState();
const notice = (text: string) => states().setNotice(text);

export type NewMachineKind = 'moore' | 'mealy' | 'traffic' | 'snail';

/** A slug of `name` no open tab uses yet. */
export function mintMachineId(name: string, taken: Iterable<string>): string {
  return uniqueId(slugify(name), new Set(taken));
}

/** A built-in machine read back as a file would be, so it meets the same migration and checks. */
function builtinMachine(m: Machine): Machine {
  const doc = parseDocument(serializeDocument(m));
  if (doc.format !== 'lcir.fsm') throw new Error(`${m.name} is not a machine`);
  return doc;
}

/** Blank machines get a fresh id; the H&H examples keep theirs, so opening one twice focuses it. */
export function newMachine(kind: NewMachineKind, openIds: Iterable<string>): Machine {
  if (kind === 'traffic') return builtinMachine(trafficLightMachine());
  if (kind === 'snail') return builtinMachine(snailMachine());
  const name = kind === 'moore' ? 'Moore machine' : 'Mealy machine';
  return blankMachine(kind, mintMachineId(name, openIds), name);
}

/** Opens a new machine as an unsaved tab and shows States. */
export function startMachine(kind: NewMachineKind): void {
  const m = newMachine(kind, Object.keys(states().tabs));
  useShellStore.getState().setWorkbench('states');
  states().open(m, null, { dirty: true });
}

/** Opens a read machine in its own tab, or focuses the tab already holding its id. */
export function openMachineDoc(machine: Machine, file: DocFile | null): void {
  useShellStore.getState().setWorkbench('states');
  const already = !!states().tabs[machine.id];
  states().open(machine, file && docFileWritable(file) ? file : null);
  if (already) notice(`${machine.name} is already open; its tab keeps your edits`);
}

/** File > Open machine: one or more `.lcirf` files, each into a tab. */
export async function openMachineFiles(): Promise<void> {
  const shell = useShellStore.getState();
  let files: DocFile[];
  try {
    files = await pickDocumentFiles(shell.chipsDir ?? shell.boardsDir ?? undefined, [FSM_EXT]);
  } catch (e) {
    notice(`Open: ${(e as Error).message}`);
    return;
  }
  const failed: string[] = [];
  for (const file of files) {
    try {
      const doc = await readDocumentFile(file);
      if (doc.kind === 'machine') openMachineDoc(doc.machine, file);
      else failed.push(`${file.name} is a ${doc.kind}, not a machine`);
    } catch (e) {
      failed.push(`${file.name}: ${(e as Error).message}`);
    }
  }
  if (failed.length > 0) notice(`Not opened: ${failed.join('; ')}`);
}

/** Ids of the machines in the library's `machines/` folder; none when the folder is missing. */
async function libraryMachineIds(library: LibraryDir): Promise<string[]> {
  try {
    const names = await listFiles(library, 'machines');
    return names.filter((n) => n.endsWith(FSM_EXT)).map((n) => n.slice(0, -FSM_EXT.length));
  } catch {
    return [];
  }
}

/** Writes to a held file; null when permission lapsed or the file is gone, so a picker asks. */
async function writeBack(file: DocFile, text: string): Promise<DocFile | null> {
  try {
    await writeDocFile(file, text);
    return file;
  } catch (e) {
    if (e instanceof PermissionLapsedError) return null;
    if (e instanceof Error && e.name === 'NotFoundError') return null;
    throw e;
  }
}

async function pickAndWrite(fileName: string, text: string): Promise<DocFile | null> {
  const shell = useShellStore.getState();
  const file = await pickSavePath(fileName, shell.chipsDir ?? shell.boardsDir ?? undefined);
  if (!file) return null;
  await writeDocFile(file, text);
  return file;
}

/** Marks `written` saved without undoing edits made while the write was in flight. */
function settleSaved(id: string, written: Machine, file: DocFile | null): void {
  const tab = states().tabs[id];
  if (!tab) return;
  if (tab.machine === written) states().markSaved(id, file, written);
  else
    useStatesStore.setState((s) => ({
      tabs: { ...s.tabs, [id]: { ...tab, clean: written, file } },
    }));
}

/**
 * Save writes back to the file the machine came from; else to the library's `machines/` folder as
 * `<id>.lcirf`; else to a picked file, or a download without pickers. Save As mints a new id first.
 * False when nothing was written, so a prompt that asked to save stays up.
 */
export async function saveMachine(id: string, opts: { saveAs?: boolean } = {}): Promise<boolean> {
  const tab = states().tabs[id];
  if (!tab) return false;
  const saveAs = !!opts.saveAs;
  const library = useShellStore.getState().chipsDir;
  const inLibrary = library ? await libraryMachineIds(library) : [];
  const machine = saveAs
    ? {
        ...tab.machine,
        id: mintMachineId(tab.machine.name, [...Object.keys(states().tabs), ...inLibrary]),
      }
    : tab.machine;
  const check = validateDocument(machine);
  if (!check.valid) {
    notice(`Save: ${check.errors[0]}`);
    return false;
  }
  const fileName = machineFileName(machine);
  const text = serializeDocument(machine);
  let file: DocFile | null = null;
  let where = fileName;
  try {
    if (!saveAs && tab.file) {
      file = await writeBack(tab.file, text);
      if (!file) file = await pickAndWrite(fileName, text);
      if (!file) {
        notice(`Save: Could not write ${tab.file.name}. Save again to choose a file`);
        return false;
      }
      where = file.name;
    } else if (library && !saveAs) {
      // A tab never saved may share its id with another machine's file: two blank machines,
      // or a fresh example beside an edited copy. Never overwrite that file silently.
      if (!tab.clean && inLibrary.includes(machine.id)) {
        notice(`Save: machines/${fileName} already exists. Use Save As to keep both`);
        return false;
      }
      await writeDoc(library, 'machines', fileName, machine);
      where = `machines/${fileName}`;
    } else if (filePickersSupported()) {
      file = await pickAndWrite(fileName, text);
      if (!file) return false;
      where = file.name;
    } else if (library) {
      await writeDoc(library, 'machines', fileName, machine);
      where = `machines/${fileName}`;
    } else exportDoc(machine, fileName);
  } catch (e) {
    notice(`Save: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
  const writable = file && docFileWritable(file) ? file : null;
  if (saveAs) states().rekey(id, machine, writable);
  else settleSaved(id, machine, writable);
  // The write is async and a close prompt saves other tabs: never label another tab "Saved".
  if (states().active === machine.id) notice(`Saved ${where}`);
  return true;
}

export function dirtyMachineIds(): string[] {
  const s = states();
  return s.order.filter((id) => s.isDirty(id));
}

interface PendingGuard {
  action: string;
  ids: string[];
  run: () => void;
}

interface MachineGuardState {
  pending: PendingGuard | null;
  /** Runs `run` now when none of `ids` has unsaved edits, else asks Save, Discard or Cancel. */
  request(action: string, ids: readonly string[], run: () => void): void;
  clear(): void;
}

export const useMachineGuard = create<MachineGuardState>((set) => ({
  pending: null,
  request(action, ids, run) {
    const dirty = ids.filter((id) => states().isDirty(id));
    if (dirty.length === 0) run();
    else set({ pending: { action, ids: dirty, run } });
  },
  clear: () => set({ pending: null }),
}));

/** Closes a tab, asking first when it has unsaved edits. */
export function closeMachine(id: string): void {
  useMachineGuard.getState().request('Close machine', [id], () => states().close(id));
}

/** The States tabs' share of the autosave, ready to spread; empty when none is open. */
export function machineSessionOf(
  s: Pick<StatesState, 'tabs' | 'order' | 'active'>,
): Pick<Session, 'machineTabs' | 'activeMachine'> {
  const machineTabs: SessionMachineTab[] = s.order.flatMap((id) => {
    const tab = s.tabs[id];
    if (!tab) return [];
    return [
      {
        machine: tab.machine,
        ...(tab.file ? { file: tab.file } : {}),
        dirty: tab.machine !== tab.clean,
      },
    ];
  });
  if (machineTabs.length === 0) return {};
  return { machineTabs, ...(s.active ? { activeMachine: s.active } : {}) };
}

/**
 * Puts a session's machine tabs back through the normal parse, so a stale or hand-edited session
 * is migrated and validated like a file. A tab that fails is dropped; the rest still open.
 */
export function restoreMachineTabs(
  session: Pick<Session, 'machineTabs' | 'activeMachine'>,
): number {
  let restored = 0;
  for (const saved of session.machineTabs ?? []) {
    try {
      const doc = parseDocument(serializeDocument(saved.machine));
      if (doc.format !== 'lcir.fsm' || states().tabs[doc.id]) continue;
      states().open(doc, saved.file ?? null, { dirty: saved.dirty });
      restored++;
    } catch {
      // One bad tab must not cost the others.
    }
  }
  const active = session.activeMachine;
  if (active && states().tabs[active]) states().setActive(active);
  return restored;
}

/** Rewrites the stored session's machine tabs now. Quitting cannot wait for the debounced
 *  autosave, which would otherwise restore tabs the user just discarded. */
export async function flushMachineSession(): Promise<void> {
  const session = await loadSession();
  if (!session) return;
  const rest: Session = { ...session };
  delete rest.machineTabs;
  delete rest.activeMachine;
  await saveSession({ ...rest, ...machineSessionOf(states()) });
}
