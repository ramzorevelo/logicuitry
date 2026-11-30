// The States workbench shell: machine tabs, the tool rail, canvas, inspector and dock, and the
// workbench's own keys. The canvas binds the tool keys, Del and Esc; this binds the rest.

import { useEffect, useRef, useState } from 'react';
import { useCompact } from '../compact';
import { ExportDialog } from '../export/ExportDialog';
import { historyKey } from '../menu/shortcuts';
import { modalKeysHeld } from '../modalKeys';
import { isSelectTarget } from '../panelKeys';
import { MachineInspector } from './MachineInspector';
import { StatesCanvas } from './StatesCanvas';
import { StatesDock } from './StatesDock';
import { closeMachine, openMachineFiles, saveMachine, startMachine } from './machineDocument';
import { filePickersSupported } from '../../io/fsAccess';
import { activeTab, useStatesStore, type StatesTool } from './statesStore';
import { showMachineExport } from './useMachineDocument';
import { GenerateBoardDialog, useGenerateDialog } from './GenerateBoardDialog';
import { machineHash } from '../../core/fsm/hash';
import { useCircuitStore } from '../workbench-circuit/circuitStore';
import { useBreadboardStore } from '../workbench-breadboard/breadboardStore';
import { useShellStore } from '../store';
import './states.css';

const states = () => useStatesStore.getState();

/** Fields and the menus own their keys; a dialog owns every key. */
function typingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    isSelectTarget(target) ||
    target.isContentEditable
  );
}

function onKey(e: KeyboardEvent): void {
  if (modalKeysHeld() || e.defaultPrevented || typingTarget(e.target)) return;
  if (e.ctrlKey || e.metaKey) {
    const history = historyKey(e);
    const key = e.key.toLowerCase();
    const id = states().active;
    if (history) {
      e.preventDefault();
      // Mid-drag the gesture owns history; its end records the step.
      if (states().gestureStart) return;
      if (history === 'undo') states().undo();
      else states().redo();
    } else if (key === 's') {
      e.preventDefault();
      // Save As stands down where its menu item does: no picker to choose the new file.
      if (id && !(e.shiftKey && !filePickersSupported()))
        void saveMachine(id, { saveAs: e.shiftKey });
    } else if (key === 'o' && !e.shiftKey) {
      e.preventDefault();
      void openMachineFiles();
    } else if (key === 'e' && !e.shiftKey) {
      e.preventDefault();
      if (id) showMachineExport();
    }
    return;
  }
  if (e.altKey) return;
  const space = e.key === ' ';
  if (!space && e.key !== '.') return;
  // Space on a focused button is that button's click and nothing more.
  if (space && e.target instanceof HTMLButtonElement) return;
  e.preventDefault();
  // Held keys would race through states faster than a class can follow.
  if (e.repeat || !states().active) return;
  states().clockEdge();
}

const TOOL_BUTTONS: { id: StatesTool; label: string; key: string; icon: JSX.Element }[] = [
  {
    id: 'select',
    label: 'Select',
    key: '1',
    icon: <path d="M7 3 L7 21 L11.5 16.5 L15 23 L18 21.5 L14.5 15 L20 15 Z" fill="currentColor" />,
  },
  {
    id: 'state',
    label: 'State',
    key: '2',
    icon: <circle cx="13" cy="13" r="9" fill="none" stroke="currentColor" strokeWidth="2" />,
  },
  {
    id: 'arrow',
    label: 'Arrow',
    key: '3',
    icon: (
      <>
        <path d="M4 21 Q6 7 20 7" fill="none" stroke="currentColor" strokeWidth="2" />
        <path d="M15 3 L21 7 L15 11" fill="none" stroke="currentColor" strokeWidth="2" />
      </>
    ),
  },
];

function ToolRail({ compact }: { compact: boolean }) {
  const tool = useStatesStore((s) => s.tool);
  return (
    <nav className="states-palette" aria-label="Tools">
      {TOOL_BUTTONS.map((t) => (
        <button
          key={t.id}
          type="button"
          className="states-tool"
          aria-pressed={tool === t.id}
          title={`${t.label} (${t.key})`}
          onClick={() => states().setTool(t.id)}
        >
          <svg viewBox="0 0 26 26" aria-hidden="true">
            {t.icon}
          </svg>
          <span className="states-tool__label">{t.label}</span>
          {!compact && <span className="states-tool__key">{t.key}</span>}
        </button>
      ))}
    </nav>
  );
}

function TabStrip() {
  const order = useStatesStore((s) => s.order);
  const tabs = useStatesStore((s) => s.tabs);
  const active = useStatesStore((s) => s.active);
  if (order.length === 0) return null;
  return (
    <div className="circuit-tabs states-tabs" role="tablist" aria-label="Open machines">
      {order.map((id) => {
        const tab = tabs[id];
        if (!tab) return null;
        const dirty = tab.machine !== tab.clean;
        return (
          <span key={id} className={`circuit-tab${id === active ? ' circuit-tab--active' : ''}`}>
            <button
              type="button"
              role="tab"
              aria-selected={id === active}
              className="circuit-tab__label"
              title={tab.file ? tab.file.name : `${id}.lcirf, not saved yet`}
              onClick={() => states().setActive(id)}
            >
              {tab.machine.name || id}
              {dirty ? ' *' : ''}
              <span className="states-tab__type">
                {tab.machine.type === 'moore' ? 'Moore' : 'Mealy'}
              </span>
            </button>
            <button
              type="button"
              className="circuit-tab__close"
              title="Close machine"
              aria-label={`Close ${tab.machine.name || id}`}
              onClick={() => closeMachine(id)}
            >
              ×
            </button>
          </span>
        );
      })}
      <NewMachineButton />
      <span className="states-tabs__end">
        <LinkChip />
        <button
          type="button"
          className="tool-btn"
          disabled={!active}
          onClick={() => useGenerateDialog.getState().show()}
        >
          Generate board...
        </button>
      </span>
    </div>
  );
}

/** The open board, when it holds a circuit generated from the active machine. */
function LinkChip() {
  const active = useStatesStore((s) => s.active);
  const machine = useStatesStore((s) => (s.active ? s.tabs[s.active]?.machine : undefined));
  const board = useCircuitStore((s) => s.board);
  const fileName = useBreadboardStore((s) => s.schematicFileName);
  if (!active || !machine) return null;
  const linked = (board.groups ?? []).filter((g) => g.fsm?.machineId === active);
  if (linked.length === 0) return null;
  const stale = linked.some((g) => g.fsm!.hash !== machineHash(machine));
  return (
    <button
      type="button"
      className={`states-link-chip${stale ? ' states-link-chip--stale' : ''}`}
      title="Show the board in Circuit"
      onClick={() => useShellStore.getState().setWorkbench('circuit')}
    >
      Board: {fileName ?? board.name}
      {stale ? ', out of date' : ''}
    </button>
  );
}

/** The empty screen's choices, also behind the tab strip's `+`. */
const NEW_CHOICES: readonly (readonly [string, () => void])[] = [
  ['Blank Moore', () => startMachine('moore')],
  ['Blank Mealy', () => startMachine('mealy')],
  ['Traffic light', () => startMachine('traffic')],
  ['Snail', () => startMachine('snail')],
  ['Open machine...', () => void openMachineFiles()],
];

/** `+` at the end of the machine tabs; a menu, since a machine's type is fixed at creation. */
function NewMachineButton() {
  // Fixed to the viewport under the button: the strip scrolls sideways and would clip it.
  const [open, setOpen] = useState<{ left: number; top: number } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(null);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  return (
    <span className="states-newtab" ref={wrapRef}>
      <button
        type="button"
        className="states-newtab__btn"
        title="New or open a machine"
        aria-label="New or open a machine"
        aria-haspopup="menu"
        aria-expanded={!!open}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setOpen((o) => (o ? null : { left: r.left, top: r.bottom }));
        }}
      >
        +
      </button>
      {open && (
        <span className="states-newtab__menu" role="menu" style={open}>
          {NEW_CHOICES.map(([label, run]) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(null);
                run();
              }}
            >
              {label}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

function EmptyState() {
  return (
    <div className="states-empty">
      <h2>No machine open</h2>
      <p>Draw a state machine, step it by hand, and read its tables and equations.</p>
      <div className="states-empty__choices">
        {NEW_CHOICES.map(([label, run]) => (
          <button key={label} type="button" className="tool-btn" onClick={run}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function StatesWorkbench() {
  const compact = useCompact();
  const hasMachine = useStatesStore((s) => activeTab(s) !== null);
  const notice = useStatesStore((s) => s.notice);
  const generating = useGenerateDialog((s) => s.open);
  const generated = useStatesStore(activeTab)?.machine;

  useEffect(() => {
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className={`states-workbench${compact ? ' states-workbench--compact' : ''}`}>
      <TabStrip />
      {hasMachine ? (
        <div
          className="states-body"
          // A notice stays until the next press, never a timer.
          onPointerDownCapture={() => notice && states().setNotice(null)}
        >
          {!compact && <ToolRail compact={false} />}
          <div className="states-center">
            <div className="states-canvas-wrap">
              <StatesCanvas />
              {compact && <ToolRail compact />}
              {notice && (
                <div className="circuit-notices">
                  <div className="circuit-notice" role="status">
                    {notice}
                  </div>
                </div>
              )}
            </div>
            <StatesDock compact={compact} />
          </div>
          {!compact && <MachineInspector />}
        </div>
      ) : (
        <>
          <EmptyState />
          {notice && (
            <p className="states-empty__notice" role="status">
              {notice}
            </p>
          )}
        </>
      )}
      <ExportDialog />
      {generating && generated && (
        <GenerateBoardDialog
          machine={generated}
          onClose={() => useGenerateDialog.getState().hide()}
        />
      )}
    </div>
  );
}
