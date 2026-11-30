// The linked-machine strip over the board: each generated group, the machine it came from, and
// whether it is in sync. Machines are looked up in the open States tabs, then `machines/`.

import { useEffect, useMemo, useState } from 'react';
import { linkStatus, type LinkStatus, type MachineSource } from '../../core/fsm/link';
import type { Board, FsmLink } from '../../core/model/types';
import { FSM_EXT } from '../../io/docExtensions';
import { listFiles, readDoc, type LibraryDir } from '../../io/fsAccess';
import { useShellStore } from '../store';
import { useStatesStore, type MachineTab } from '../workbench-states/statesStore';
import { useCircuitStore } from './circuitStore';

export interface LinkRow {
  groupId: string;
  link: FsmLink;
  status: LinkStatus;
  text: string;
  /** What the strip's button does, if it has one. */
  action: 'update' | 'open' | null;
}

const names = (sources: readonly MachineSource[]) =>
  sources.map((s) => `${s.machine.name} (${s.fileName ?? 'open tab'})`).join(', ');

/** The strip's words for one link. The name is the machine's live one where it was found. */
export function linkText(link: FsmLink, status: LinkStatus): string {
  const where = (s: MachineSource) =>
    s.unsaved ? `${s.machine.name}, an unsaved machine` : s.machine.name;
  switch (status.kind) {
    case 'sync':
      return `Generated from ${where(status.source)}: in sync with the diagram.`;
    case 'stale':
      return `Generated from ${where(status.source)}: out of date with the diagram.`;
    case 'missing':
      return `Generated from ${link.machineName}, which is not open in States or in the library's machines folder.`;
    case 'ambiguous':
      return `Generated from ${link.machineName}, but ${status.sources.length} machines have its id: ${names(status.sources)}. Open the one you mean in States.`;
  }
}

/** One row per linked group, in board order. */
export function linkRows(board: Board, sources: readonly MachineSource[]): LinkRow[] {
  return (board.groups ?? []).flatMap((g) => {
    if (!g.fsm) return [];
    const status = linkStatus(g.fsm, sources);
    const action =
      status.kind === 'stale' ? 'update' : status.kind === 'sync' ? null : ('open' as const);
    // Two copies of one machine read alike; the group's own name tells their rows apart.
    const text = linkText(g.fsm, status);
    const named = g.name === g.fsm.machineName ? text : `${g.name}: ${text}`;
    return [{ groupId: g.id, link: g.fsm, status, text: named, action }];
  });
}

export function tabSources(tabs: Readonly<Record<string, MachineTab>>): MachineSource[] {
  return Object.values(tabs).map((t) => ({
    machine: t.machine,
    from: 'tab' as const,
    ...(t.clean === null ? { unsaved: true } : {}),
    ...(t.file ? { fileName: t.file.name } : {}),
  }));
}

async function libraryMachines(root: LibraryDir): Promise<MachineSource[]> {
  let files: string[];
  try {
    files = await listFiles(root, 'machines');
  } catch {
    return [];
  }
  const out: MachineSource[] = [];
  for (const fileName of files.filter((n) => n.endsWith(FSM_EXT))) {
    try {
      const doc = await readDoc(root, 'machines', fileName);
      if (doc.format === 'lcir.fsm') out.push({ machine: doc, from: 'library', fileName });
    } catch {
      // An unreadable file is not a match; the strip says not found rather than failing.
    }
  }
  return out;
}

/** Link rows for the board in front, kept current as tabs, saves and the library change. */
export function useLinkRows(): LinkRow[] {
  const board = useCircuitStore((s) => s.board);
  const tabs = useStatesStore((s) => s.tabs);
  const library = useShellStore((s) => s.chipsDir);
  const linkedIds = (board.groups ?? []).flatMap((g) => (g.fsm ? [g.fsm.machineId] : [])).join();
  // A save or a closed tab is when the library copy starts to matter.
  const savedKey = Object.values(tabs)
    .map((t) => `${t.machine.id}:${t.file?.name ?? ''}:${t.clean ? 1 : 0}`)
    .join();
  const [fromLibrary, setFromLibrary] = useState<MachineSource[]>([]);
  useEffect(() => {
    if (!library || !linkedIds) {
      setFromLibrary([]);
      return;
    }
    let live = true;
    void libraryMachines(library).then((found) => {
      if (live) setFromLibrary(found);
    });
    return () => {
      live = false;
    };
  }, [library, linkedIds, savedKey]);
  return useMemo(
    () => linkRows(board, [...tabSources(tabs), ...fromLibrary]),
    [board, tabs, fromLibrary],
  );
}
