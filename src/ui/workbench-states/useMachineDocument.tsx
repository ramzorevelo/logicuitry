// The States workbench's File, Edit and Machine menus and its unsaved-changes prompt. Lives in the
// shell like the board's document layer, so the prompt can answer a window close from anywhere.

import { useMemo } from 'react';
import { deleteItems } from '../../core/fsm/edit';
import { filePickersSupported } from '../../io/fsAccess';
import { useExportDialog } from '../export/exportActions';
import type { Menu } from '../menu/menuModel';
import { SHORTCUTS } from '../menu/shortcuts';
import { useShellStore } from '../store';
import { UnsavedChangesDialog } from '../workbench-circuit/UnsavedChangesDialog';
import {
  closeMachine,
  openMachineFiles,
  saveMachine,
  startMachine,
  useMachineGuard,
} from './machineDocument';
import { activeTab, useStatesStore, type StatesTool } from './statesStore';
import { useGenerateDialog } from './GenerateBoardDialog';

const states = () => useStatesStore.getState();

export const showMachineExport = () => useExportDialog.getState().show('diagram');

/** Deletes the selected state (with its arrows) or arrow as one undo step. */
export function deleteSelection(): void {
  const sel = activeTab(states())?.selection;
  if (!sel) return;
  states().edit((m) =>
    sel.kind === 'state' ? deleteItems(m, [sel.id], []) : deleteItems(m, [], [sel.id]),
  );
}

const TOOLS: { id: StatesTool; label: string; key: string }[] = [
  { id: 'select', label: 'Select tool', key: '1' },
  { id: 'state', label: 'State tool', key: '2' },
  { id: 'arrow', label: 'Arrow tool', key: '3' },
];

export interface MachineDocument {
  /** Empty off the States workbench, so its items never sit on another workbench's bar. */
  menus: Menu[];
  dialogs: JSX.Element | null;
}

export function useMachineDocument(): MachineDocument {
  const onStates = useShellStore((s) => s.workbench) === 'states';
  const active = useStatesStore((s) => s.active);
  const tab = useStatesStore(activeTab);
  const tool = useStatesStore((s) => s.tool);
  const dirty = !!tab && tab.machine !== tab.clean;
  const canUndo = !!tab && tab.past.length > 0;
  const canRedo = !!tab && tab.future.length > 0;
  const hasSelection = !!tab?.selection;

  const menus = useMemo<Menu[]>(() => {
    if (!onStates) return [];
    const none = !active;
    return [
      {
        id: 'file',
        items: [
          {
            id: 'newMachine',
            label: 'New machine',
            items: [
              { id: 'newMoore', label: 'Blank Moore', run: () => startMachine('moore') },
              { id: 'newMealy', label: 'Blank Mealy', run: () => startMachine('mealy') },
              { id: 'newTraffic', label: 'Traffic light', run: () => startMachine('traffic') },
              { id: 'newSnail', label: 'Snail', run: () => startMachine('snail') },
            ],
          },
          {
            id: 'openMachine',
            label: 'Open machine...',
            shortcut: SHORTCUTS.open,
            run: () => void openMachineFiles(),
          },
          { separator: true },
          {
            id: 'saveMachine',
            label: dirty ? 'Save machine *' : 'Save machine',
            shortcut: SHORTCUTS.save,
            disabled: none,
            run: () => active && void saveMachine(active),
          },
          {
            id: 'saveMachineAs',
            label: 'Save machine as...',
            shortcut: SHORTCUTS.saveAs,
            disabled: none || !filePickersSupported(),
            run: () => active && void saveMachine(active, { saveAs: true }),
          },
          { separator: true },
          {
            id: 'exportMachine',
            label: 'Export image...',
            shortcut: SHORTCUTS.exportImage,
            disabled: none,
            run: showMachineExport,
          },
          { separator: true },
          {
            id: 'closeMachine',
            label: 'Close machine',
            disabled: none,
            run: () => active && closeMachine(active),
          },
        ],
      },
      {
        id: 'edit',
        items: [
          {
            id: 'undo',
            label: 'Undo',
            shortcut: SHORTCUTS.undo,
            disabled: !canUndo,
            run: () => states().undo(),
          },
          {
            id: 'redo',
            label: 'Redo',
            shortcut: SHORTCUTS.redo,
            disabled: !canRedo,
            run: () => states().redo(),
          },
          { separator: true },
          {
            id: 'delete',
            label: 'Delete',
            shortcut: SHORTCUTS.delete,
            disabled: !hasSelection,
            run: deleteSelection,
          },
        ],
      },
      {
        id: 'machine',
        items: [
          {
            id: 'clockEdge',
            label: 'Clock edge',
            shortcut: 'Space',
            disabled: none,
            run: () => states().clockEdge(),
          },
          { id: 'reset', label: 'Reset', disabled: none, run: () => states().resetStep() },
          { separator: true },
          {
            id: 'generateBoard',
            label: 'Generate board...',
            disabled: none,
            run: () => useGenerateDialog.getState().show(),
          },
          { separator: true },
          ...TOOLS.map((t) => ({
            id: `tool-${t.id}`,
            label: t.label,
            shortcut: t.key,
            checked: tool === t.id,
            disabled: none,
            run: () => states().setTool(t.id),
          })),
        ],
      },
    ];
  }, [onStates, active, dirty, canUndo, canRedo, hasSelection, tool]);

  const pending = useMachineGuard((s) => s.pending);
  const tabs = useStatesStore((s) => s.tabs);
  const allFiled = pending?.ids.every((id) => tabs[id]?.file) ?? false;
  const hasLibrary = useShellStore((s) => s.chipsDir) !== null;
  const dialogs = pending ? (
    <UnsavedChangesDialog
      action={pending.action}
      hasFile={allFiled || hasLibrary || !filePickersSupported()}
      detail={
        pending.ids.length === 1
          ? `${tabs[pending.ids[0]!]?.machine.name ?? 'This machine'} has unsaved changes.`
          : `${pending.ids.length} machines have unsaved changes.`
      }
      onSave={() => {
        void (async () => {
          for (const id of pending.ids) if (!(await saveMachine(id))) return;
          useMachineGuard.getState().clear();
          pending.run();
        })();
      }}
      onDiscard={() => {
        useMachineGuard.getState().clear();
        pending.run();
      }}
      onCancel={() => useMachineGuard.getState().clear()}
    />
  ) : null;

  return { menus, dialogs };
}
