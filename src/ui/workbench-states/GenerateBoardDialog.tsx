// Generate board: the machine as a circuit in the Circuit workbench, on a new board or beside the
// open board's content, linked to the machine so Update from diagram can rebuild it.

import { useMemo, useState } from 'react';
import { create } from 'zustand';
import { synthesizeMachine } from '../../core/fsm/synth';
import type { Machine } from '../../core/fsm/types';
import type { FsmGenOptions } from '../../core/model/types';
import { builtinChipLibrary } from '../../core/parts/packages';
import { schematicTheme } from '../../render/theme';
import { openBoardDocument } from '../document/boardRequests';
import { useShellStore } from '../store';
import { useLessonEditorStore } from '../lesson/lessonEditorStore';
import { useLessonStore } from '../lesson/lessonStore';
import { useModalKeys } from '../modalKeys';
import { blockedText, buildBlockedReason } from '../workbench-circuit/blockedNotice';
import { starterBoard, useCircuitStore } from '../workbench-circuit/circuitStore';
import { DEFAULT_GEN_OPTIONS, generatedBoard } from '../workbench-circuit/fsmBoard';

/** Whether Generate board is up; the tab strip button and the Machine menu both open it. */
export const useGenerateDialog = create<{ open: boolean; show(): void; hide(): void }>((set) => ({
  open: false,
  show: () => set({ open: true }),
  hide: () => set({ open: false }),
}));

// The last choice, for the session: a class generating several machines keeps one build style.
let lastOptions: FsmGenOptions = DEFAULT_GEN_OPTIONS;

export type GenerateTarget = 'new' | 'this';

/** Why Generate cannot replace or add to the board now, in the words the dialog shows. */
export function generateBlock(target: GenerateTarget = 'new'): string | null {
  const cs = useCircuitStore.getState();
  const tab = cs.tabs.find((t) => t.id === cs.activeTabId)?.kind ?? 'board';
  const reason = buildBlockedReason({
    tab,
    viewOnly: false,
    lessonEdit: (() => {
      const ed = useLessonEditorStore.getState();
      return ed.draft !== null && !ed.playing;
    })(),
    lessonPlay: useLessonStore.getState().lesson !== null,
    mode: cs.mode,
    powered: cs.powered,
  });
  if (!reason) return null;
  if (reason === 'board-tab')
    return target === 'new'
      ? 'Generate opens a board: show the board tab in Circuit first.'
      : 'Show the board tab in Circuit first.';
  if (reason === 'powered-place') return 'Power off the board in Circuit first.';
  return blockedText(reason);
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly { value: T; text: string; hint?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="states-gen__group">
      <legend>{label}</legend>
      {options.map((o) => (
        <label key={o.value} className="settings-row">
          <input
            type="radio"
            name={label}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
          />
          <span className="settings-row__text">
            <span>{o.text}</span>
            {o.hint ? <span className="settings-row__hint">{o.hint}</span> : null}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function GenerateBoardDialog({
  machine,
  onClose,
}: {
  machine: Machine;
  onClose: () => void;
}) {
  useModalKeys(onClose);
  const [options, setOptions] = useState<FsmGenOptions>(lastOptions);
  // Always a new board first: adding changes the board the class is looking at.
  const [target, setTarget] = useState<GenerateTarget>('new');
  const [refused, setRefused] = useState<string | null>(null);
  const synth = useMemo(() => synthesizeMachine(machine, options), [machine, options]);
  const set = (patch: Partial<FsmGenOptions>) => {
    setRefused(null);
    setOptions((o) => ({ ...o, ...patch }));
  };

  const generate = () => {
    const block = generateBlock(target);
    if (block) return setRefused(block);
    const cs = useCircuitStore.getState();
    if (target === 'this') {
      const added = cs.addFsmGroup(machine, options, schematicTheme());
      if (!added.ok) return setRefused(added.reason);
      cs.requestFit();
      useShellStore.getState().setWorkbench('circuit');
      lastOptions = options;
      return onClose();
    }
    const lib = new Map([...builtinChipLibrary(), ...cs.chipLib]);
    const result = generatedBoard(machine, options, starterBoard(), schematicTheme(), lib);
    if (!result.ok) return setRefused(result.reason);
    if (!openBoardDocument(result.board, `Generate ${machine.name}`))
      return setRefused('The board could not be opened.');
    lastOptions = options;
    onClose();
  };

  return (
    <div
      className="package-overlay"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="package-dialog states-gen"
        role="dialog"
        aria-modal="true"
        aria-labelledby="states-gen-title"
      >
        <h3 id="states-gen-title">Generate board from {machine.name}</h3>
        <div className="package-scroll">
          <Choice
            label="Board"
            value={target}
            onChange={(t) => {
              setRefused(null);
              setTarget(t);
            }}
            options={[
              {
                value: 'new',
                text: 'New board',
                hint: 'Replaces the open board, asking to save it.',
              },
              {
                value: 'this',
                text: 'Add to this board',
                hint: 'Beside what is on the board now. Undo removes it.',
              },
            ]}
          />
          <Choice
            label="Build with"
            value={options.build}
            onChange={(build) => set({ build })}
            options={[
              { value: 'gates', text: 'Gates and D flip-flops' },
              {
                value: 'dip',
                text: '74LS chips',
                hint: '74LS74 flip-flops and 2-input gate DIPs, each with VCC and GND.',
              },
            ]}
          />
          <Choice
            label="Logic"
            value={options.logic}
            onChange={(logic) => set({ logic })}
            options={[
              { value: 'sop', text: 'As minimized (AND-OR)' },
              { value: 'nand', text: 'NAND only' },
              { value: 'nor', text: 'NOR only' },
            ]}
          />
          <Choice
            label="Clock"
            value={options.clock}
            onChange={(clock) => set({ clock })}
            options={[
              { value: 'source', text: 'Clock source', hint: 'Runs when the board is powered.' },
              { value: 'button', text: 'Push button', hint: 'One edge per press.' },
            ]}
          />
          <p className="analyze-muted">
            Inputs become switches and outputs LEDs. A RESET button holds the reset state while
            pressed: the flip-flops start unknown, so press RESET first. The circuit is linked to
            this machine.
          </p>
          {/* SPEC: past the variable cap the reason says to use one-hot; Generate follows the
              machine's own encoding rather than overriding it. */}
          {!synth.ok ? <p className="build-error">{synth.reason}</p> : null}
          {refused ? <p className="build-error">{refused}</p> : null}
        </div>
        <div className="label-conflict-buttons">
          <button type="button" className="tool-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="tool-btn" disabled={!synth.ok} onClick={generate}>
            Generate
          </button>
        </div>
      </div>
    </div>
  );
}
