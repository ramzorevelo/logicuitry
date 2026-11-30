import './lesson.css';
import './lessonEditor.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  Component,
  LessonAction,
  LessonDockTab,
  LessonStep,
  NarrationPlacement,
  SequenceRow,
} from '../../core/model/types';
import { placeMenu, scrollParentOf, type MenuPlacement } from './menuPlacement';
import {
  announceStep,
  canInsertAt,
  defaultAction,
  lastRowBefore,
  lessonWarnings,
  moveAction,
  predictOf,
  removeAction,
  replaceAction,
  rowAction,
  unitRange,
  warningText,
  AUTOPLAY_MAX_SECONDS,
  autoplaySeconds,
  type LessonWarning,
  type NewActionKind,
  lessonBoardViewOf,
  stepHighlight,
  withNarration,
  withRevealFreely,
  withStepText,
} from '../../core/lesson';
import { EXAMPLES } from '../../examples';
import { useModalKeys } from '../modalKeys';
import { useThemeRevision } from '../theme/useThemeRevision';
import { useCircuitStore } from '../workbench-circuit/circuitStore';
import { lessonDirty, useLessonEditorStore } from './lessonEditorStore';
import { saveLessonDraft } from './lessonSave';
import { renderMarkdown } from './markdown';
import { StepFrames } from './workspace/stepFrames';
import { StepThumb } from './workspace/StepThumb';

const notice = (text: string) => useCircuitStore.setState({ error: `lesson: ${text}` });

const TAB_LABELS: Record<LessonDockTab, string> = {
  waveform: 'Waveform',
  analyze: 'Analyze',
  checks: 'Checks',
  sequence: 'Sequence',
};

const ACTION_TITLES: Record<LessonAction['kind'], string> = {
  row: 'Apply sequence row',
  inputs: 'Set inputs',
  power: 'Power',
  timing: 'Timing mode',
  highlight: 'Highlight parts',
  tab: 'Open dock tab',
  pulse: 'Clock pulse',
  gate: 'Gate steps',
};

const ADD_LABELS: Record<NewActionKind, string> = {
  row: 'Apply sequence row',
  inputs: 'Set inputs',
  highlight: 'Highlight parts',
  power: 'Power on or off',
  timing: 'Timing mode',
  tab: 'Open dock tab',
  pulse: 'Clock pulse',
  gate: 'Gate steps',
};

const GATE_MAX = 999;
const clampGate = (n: number): number => Math.min(GATE_MAX, Math.max(1, Math.round(n)));

const INPUT_KINDS: ReadonlySet<string> = new Set(['toggle', 'button', 'spdt']);

const NARRATION_AT: readonly (readonly [NarrationPlacement, string])[] = [
  ['panel', 'Panel'],
  ['caption', 'Caption'],
  ['callout', 'Callout'],
];

const NARRATION_HINT: Record<NarrationPlacement, string> = {
  panel: 'in the lesson panel',
  caption: 'as a caption under the board',
  callout: 'in a callout on a part',
};

function shortAction(a: LessonAction, nameOf: (id: string) => string): string {
  switch (a.kind) {
    case 'row':
      return `row ${a.index + 1}`;
    case 'inputs': {
      const ids = Object.keys(a.set);
      return ids.length > 0 ? `set ${ids.map(nameOf).join(', ')}` : 'set no inputs';
    }
    case 'gate':
      return `${a.n} gate ${a.n === 1 ? 'step' : 'steps'}`;
    case 'highlight':
      return `highlight ${a.components.length}`;
    case 'power':
      return a.on ? 'power on' : 'power off';
    case 'timing':
      return `${a.mode} timing`;
    case 'tab':
      return `${TAB_LABELS[a.tab]} tab`;
    case 'pulse':
      return `pulse ${a.clock ? nameOf(a.clock) : '?'}`;
  }
}

function rowLabel(row: SequenceRow | undefined, i: number): string {
  if (!row) return `Row ${i + 1}: missing`;
  return `Row ${i + 1}: ${row.note?.trim() || row.set.join(' ')}`;
}

/** Which warnings belong to which action; the rest are the step's own. */
function warningsOfAction(a: LessonAction, ws: readonly LessonWarning[]): LessonWarning[] {
  return ws.filter((w) => {
    switch (a.kind) {
      case 'row':
        return 'index' in w && w.index === a.index;
      case 'pulse':
        return 'clock' in w && w.clock === a.clock;
      case 'gate':
        return w.kind === 'gate-while-off';
      case 'inputs':
        if (w.kind === 'inputs-empty') return Object.keys(a.set).length === 0;
        return (
          (w.kind === 'input-missing' ||
            w.kind === 'input-not-switch' ||
            w.kind === 'input-too-wide') &&
          w.id in a.set
        );
      case 'highlight':
        if (w.kind === 'highlight-empty') return a.components.length === 0;
        return (
          (w.kind === 'missing-component' || w.kind === 'inside-chip') &&
          a.components.includes(w.id)
        );
      default:
        return false;
    }
  });
}

const nameIn =
  (byId: ReadonlyMap<string, Component>) =>
  (id: string): string =>
    byId.get(id)?.label || id;

const deletedText = (start: number, end: number): string =>
  end - start === 2
    ? `Steps ${start + 1} and ${end} deleted: Undo (Ctrl+Z) brings them back`
    : `Step ${start + 1} deleted: Undo (Ctrl+Z) brings it back`;

function useBoardView() {
  const board = useCircuitStore((s) => s.board);
  return useMemo(
    () => ({
      ...lessonBoardViewOf(board),
      byId: new Map<string, Component>(board.components.map((c) => [c.id, c])),
      name: board.name,
      example: EXAMPLES.some((e) => e.id === board.id),
    }),
    [board],
  );
}

function useStepWarnings(): LessonWarning[] {
  const draft = useLessonEditorStore((s) => s.draft);
  const view = useBoardView();
  return useMemo(() => (draft ? lessonWarnings(draft, view) : []), [draft, view]);
}

/** Left pane: the steps, in place of the palette. */
export function LessonStepList() {
  const draft = useLessonEditorStore((s) => s.draft);
  const sel = useLessonEditorStore((s) => s.sel);
  const saved = useLessonEditorStore((s) => s.saved);
  const canUndo = useLessonEditorStore((s) => s.past.length > 0);
  const canRedo = useLessonEditorStore((s) => s.future.length > 0);
  const warnings = useStepWarnings();
  const view = useBoardView();
  const listRef = useRef<HTMLOListElement>(null);
  /** The gap a drag would drop into: before step `drop`, or after the last at `drop === n`. */
  const [drop, setDrop] = useState<number | null>(null);
  const dragFrom = useRef<number | null>(null);
  const board = useCircuitStore((s) => s.board);
  const chipLib = useCircuitStore((s) => s.chipLib);
  const [frames] = useState(() => new StepFrames());
  useEffect(() => () => frames.dispose(), [frames]);
  useEffect(() => {
    if (draft) frames.update(board, chipLib, draft);
  }, [frames, board, chipLib, draft]);

  // A keyboard move or select keeps focus on the row it acted on.
  useEffect(() => {
    const list = listRef.current;
    if (!list?.contains(document.activeElement)) return;
    list.querySelector<HTMLElement>('.lesson-steps__row--sel')?.focus();
  }, [sel, draft]);

  if (!draft) return null;
  const ed = useLessonEditorStore.getState();
  const dirty = lessonDirty({ draft, saved });
  const n = draft.steps.length;

  const nameOf = nameIn(view.byId);

  /** A gap between a predict and its answer snaps to the pair's near edge. */
  const gapAt = (i: number, after: boolean): number => {
    const gap = i + (after ? 1 : 0);
    if (canInsertAt(draft.steps, gap)) return gap;
    return draft.steps[i]?.kind === 'answer' ? gap + 1 : gap - 1;
  };

  const onDrop = () => {
    const from = dragFrom.current;
    const gap = drop;
    dragFrom.current = null;
    setDrop(null);
    if (from === null || gap === null) return;
    const [start, end] = unitRange(draft.steps, from);
    if (gap >= start && gap <= end) return;
    ed.moveStep(from, gap > start ? gap - (end - start) : gap);
  };

  return (
    <section className="lesson-steps" aria-label="Lesson steps">
      <header className="lesson-steps__head">
        <div className="lesson-steps__title-row">
          <input
            type="text"
            className="lesson-steps__title"
            aria-label="Lesson title"
            value={draft.title}
            onFocus={ed.beginText}
            onChange={(e) => {
              const title = e.target.value;
              ed.editText((l) => ({ ...l, title }));
            }}
          />
          <button
            type="button"
            className="tool-btn lesson-panel__close"
            title="Close the lesson editor"
            aria-label="Close the lesson editor"
            onClick={() => ed.requestClose('Close the lesson editor')}
          >
            ×
          </button>
        </div>
        <span className="lesson-steps__sub">
          <span>
            over <b>{view.name}</b>
            {view.example ? ' (example)' : ''}
          </span>
          <span className={dirty ? 'lesson-steps__dirty' : undefined}>
            {dirty ? 'Unsaved changes' : 'Saved'}
          </span>
        </span>
      </header>
      <ol className="lesson-steps__list" ref={listRef} aria-label="Steps">
        {draft.steps.map((step, i) => {
          const first = step.prose.split('\n')[0]!.replace(/[*`]/g, '').trim();
          const warn = warnings.find((w) => w.step === i);
          const [start, end] = unitRange(draft.steps, i);
          const paired = end - start === 2;
          const answerOf = predictOf(draft.steps, i);
          const classes = ['lesson-steps__row'];
          if (i === sel) classes.push('lesson-steps__row--sel');
          if (answerOf !== undefined) classes.push('lesson-steps__row--answer');
          else if (paired) classes.push('lesson-steps__row--question');
          if (drop === i) classes.push('lesson-steps__row--drop-before');
          if (drop === n && i === n - 1) classes.push('lesson-steps__row--drop-after');
          const unitName = paired ? 'question and its answer' : 'step';
          return (
            <li
              key={i}
              className={classes.join(' ')}
              tabIndex={i === sel ? 0 : -1}
              aria-current={i === sel ? 'step' : undefined}
              draggable
              onClick={() => ed.select(i)}
              onDragStart={(e) => {
                dragFrom.current = i;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', String(i));
              }}
              onDragEnd={() => {
                dragFrom.current = null;
                setDrop(null);
              }}
              onDragOver={(e) => {
                if (dragFrom.current === null) return;
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                const gap = gapAt(i, e.clientY > r.top + r.height / 2);
                if (drop !== gap) setDrop(gap);
              }}
              onDrop={(e) => {
                e.preventDefault();
                onDrop();
              }}
            >
              <span className="lesson-steps__grip" aria-hidden="true" title="Drag to move">
                ⋮⋮
              </span>
              <span className="lesson-steps__num">{i + 1}</span>
              <span className="lesson-steps__body">
                <StepThumb index={i} step={step} frames={frames} />
                <span className={`lesson-steps__line${first ? '' : ' lesson-steps__line--empty'}`}>
                  <span className={`lesson-steps__tag lesson-steps__tag--${step.kind}`}>
                    {answerOf !== undefined ? `answer to ${answerOf + 1}` : step.kind}
                  </span>
                  {first || (answerOf !== undefined ? 'no explanation yet' : 'no prose yet')}
                </span>
                {step.actions.length > 0 && (
                  <span className="lesson-steps__sum">
                    {step.actions.map((a) => shortAction(a, nameOf)).join(' · ')}
                  </span>
                )}
                {warn && <span className="lesson-steps__warn">⚠ {warningText(warn)}</span>}
              </span>
              <span className="lesson-steps__ctl">
                <button
                  type="button"
                  className="tool-btn"
                  title="Move up (Alt+Up)"
                  aria-label={`Move ${unitName} up`}
                  disabled={start === 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    ed.moveUnit(i, -1);
                  }}
                >
                  ▲
                </button>
                <button
                  type="button"
                  className="tool-btn"
                  title="Move down (Alt+Down)"
                  aria-label={`Move ${unitName} down`}
                  disabled={end >= n}
                  onClick={(e) => {
                    e.stopPropagation();
                    ed.moveUnit(i, 1);
                  }}
                >
                  ▼
                </button>
                <button
                  type="button"
                  className="tool-btn"
                  title="Duplicate (Ctrl+D)"
                  aria-label={`Duplicate ${unitName}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    ed.duplicateStep(i);
                  }}
                >
                  ⧉
                </button>
                <button
                  type="button"
                  className="tool-btn"
                  title={end - start === n ? 'A lesson keeps at least one step' : 'Delete (Del)'}
                  aria-label={`Delete ${unitName}`}
                  disabled={end - start === n}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (ed.deleteStep(i)) notice(deletedText(start, end));
                  }}
                >
                  ✕
                </button>
              </span>
            </li>
          );
        })}
      </ol>
      <footer className="lesson-steps__foot">
        <span className="lesson-steps__group">
          <button type="button" className="tool-btn" onClick={() => ed.addStep('narrate')}>
            + Narrate
          </button>
          <button type="button" className="tool-btn" onClick={() => ed.addStep('predict')}>
            + Predict
          </button>
        </span>
        <span className="lesson-steps__group">
          <button
            type="button"
            className="tool-btn"
            title="Undo a lesson edit (Ctrl+Z)"
            disabled={!canUndo}
            onClick={ed.undo}
          >
            Undo
          </button>
          <button
            type="button"
            className="tool-btn"
            title="Redo (Ctrl+Y)"
            disabled={!canRedo}
            onClick={ed.redo}
          >
            Redo
          </button>
        </span>
      </footer>
    </section>
  );
}

/** MSB leftmost with bit indices for a bus toggle; 0 or 1 for a 1-bit toggle, a button or an SPDT. */
function InputValue({
  name,
  value,
  width,
  onChange,
}: {
  name: string;
  value: number;
  width: number;
  onChange: (value: number) => void;
}) {
  if (width <= 1)
    return (
      <span className="lesson-seg" role="group" aria-label={`${name} value`}>
        {[0, 1].map((v) => (
          <button
            key={v}
            type="button"
            className="tool-btn"
            aria-pressed={(value & 1) === v}
            onClick={() => onChange(v)}
          >
            {v}
          </button>
        ))}
      </span>
    );
  const bits = Array.from({ length: width }, (_, k) => width - 1 - k);
  return (
    <span className="lesson-bits" role="group" aria-label={`${name} bits`}>
      {bits.map((b) => {
        const on = ((value >>> b) & 1) === 1;
        return (
          <button
            key={b}
            type="button"
            className="tool-btn lesson-bits__bit"
            aria-pressed={on}
            aria-label={`${name} bit ${b}`}
            title={`bit ${b}`}
            onClick={() => onChange((value ^ (1 << b)) >>> 0)}
          >
            <span className="lesson-bits__index">{b}</span>
            {on ? 1 : 0}
          </button>
        );
      })}
    </span>
  );
}

function InputsFields({
  values,
  byId,
  inputWidths,
  onChange,
}: {
  values: Readonly<Record<string, number>>;
  byId: ReadonlyMap<string, Component>;
  inputWidths: ReadonlyMap<string, number> | undefined;
  onChange: (next: Record<string, number>) => void;
}) {
  const nameOf = nameIn(byId);
  const free = [...byId.values()]
    .filter((c) => INPUT_KINDS.has(c.kind) && !(c.id in values))
    .map((c) => [c.id, nameOf(c.id)] as const)
    .sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true }));
  return (
    <div className="lesson-inputs">
      {Object.entries(values).map(([id, value]) => {
        const known = byId.has(id);
        const name = nameOf(id);
        return (
          <div key={id} className="lesson-inputs__row">
            <span className="lesson-inputs__name" title={id}>
              {name}
              {known ? '' : ' (missing)'}
            </span>
            {known ? (
              <InputValue
                name={name}
                value={value}
                width={inputWidths?.get(id) ?? 1}
                onChange={(v) => onChange({ ...values, [id]: v })}
              />
            ) : (
              <span className="lesson-inputs__raw">{value}</span>
            )}
            <button
              type="button"
              className="tool-btn"
              aria-label={`Remove input ${name}`}
              onClick={() => {
                const next = { ...values };
                delete next[id];
                onChange(next);
              }}
            >
              ✕
            </button>
          </div>
        );
      })}
      <select
        aria-label="Add an input"
        value=""
        disabled={free.length === 0}
        onChange={(e) => {
          const id = e.target.value;
          if (id) onChange({ ...values, [id]: 0 });
        }}
      >
        <option value="">{free.length === 0 ? 'Every input is set' : 'Add an input'}</option>
        {free.map(([id, label]) => (
          <option key={id} value={id}>
            {label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** One undo step per press of - or +; typing in the box is one undo step for the whole entry. */
function GateFields({ n, index }: { n: number; index: number }) {
  const ed = useLessonEditorStore.getState();
  const withN = (next: number) => (s: LessonStep) =>
    replaceAction(s, index, { kind: 'gate', n: clampGate(next) });
  return (
    <span className="lesson-gate">
      <button
        type="button"
        className="tool-btn"
        aria-label="One gate step fewer"
        disabled={n <= 1}
        onClick={() => ed.updateSelected(withN(n - 1))}
      >
        -
      </button>
      <input
        type="number"
        className="lesson-gate__n"
        aria-label="Gate steps"
        min={1}
        max={GATE_MAX}
        step={1}
        value={n}
        onFocus={ed.beginText}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (e.target.value === '' || !Number.isFinite(v)) return;
          const sel = useLessonEditorStore.getState().sel;
          ed.editText((l) => ({
            ...l,
            steps: l.steps.map((s, i) => (i === sel ? withN(v)(s) : s)),
          }));
        }}
      />
      <button
        type="button"
        className="tool-btn"
        aria-label="One gate step more"
        disabled={n >= GATE_MAX}
        onClick={() => ed.updateSelected(withN(n + 1))}
      >
        +
      </button>
      <span className="lesson-field__hint">one gate delay each</span>
    </span>
  );
}

function ActionFields({
  action,
  index,
  rows,
  byId,
  inputWidths,
}: {
  action: LessonAction;
  index: number;
  rows: readonly SequenceRow[];
  byId: ReadonlyMap<string, Component>;
  inputWidths: ReadonlyMap<string, number> | undefined;
}) {
  const ed = useLessonEditorStore.getState();
  const pick = useLessonEditorStore((s) => s.pick);
  const set = (next: LessonAction) => ed.updateSelected((s) => replaceAction(s, index, next));
  switch (action.kind) {
    case 'row': {
      const options = rows.map((r, i) => ({ value: i, label: rowLabel(r, i) }));
      if (action.index >= rows.length)
        options.push({ value: action.index, label: rowLabel(undefined, action.index) });
      return (
        <select
          aria-label="Row"
          value={action.index}
          onChange={(e) => set(rowAction(Number(e.target.value), rows))}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    case 'inputs':
      return (
        <InputsFields
          values={action.set}
          byId={byId}
          inputWidths={inputWidths}
          onChange={(next) => set({ ...action, set: next })}
        />
      );
    case 'gate':
      return <GateFields n={action.n} index={index} />;
    case 'pulse': {
      const clocks = [...byId.values()].filter((c) => c.kind === 'clock');
      const stale = !clocks.some((c) => c.id === action.clock);
      return (
        <select
          aria-label="Clock"
          value={action.clock}
          onChange={(e) => set({ ...action, clock: e.target.value })}
        >
          {stale && <option value={action.clock}>{action.clock || 'no clock'}</option>}
          {clocks.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label || c.id}
            </option>
          ))}
        </select>
      );
    }
    case 'power':
      return (
        <span className="lesson-seg">
          {[true, false].map((on) => (
            <button
              key={String(on)}
              type="button"
              className="tool-btn"
              aria-pressed={action.on === on}
              onClick={() => set({ ...action, on })}
            >
              {on ? 'On' : 'Off'}
            </button>
          ))}
        </span>
      );
    case 'timing':
      return (
        <span className="lesson-seg">
          {(['ideal', 'datasheet'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className="tool-btn"
              aria-pressed={action.mode === mode}
              onClick={() => set({ ...action, mode })}
            >
              {mode === 'ideal' ? 'Ideal' : 'Datasheet'}
            </button>
          ))}
        </span>
      );
    case 'tab':
      return (
        <select
          aria-label="Tab"
          value={action.tab}
          onChange={(e) => set({ ...action, tab: e.target.value as LessonDockTab })}
        >
          {(Object.keys(TAB_LABELS) as LessonDockTab[]).map((t) => (
            <option key={t} value={t}>
              {TAB_LABELS[t]}
            </option>
          ))}
        </select>
      );
    case 'highlight': {
      const picking = pick?.action === index;
      return (
        <>
          <span className="lesson-parts">
            {action.components.length === 0 ? (
              <span className="lesson-parts__none">none</span>
            ) : (
              action.components.map((id) => (
                <span key={id} title={id}>
                  {byId.get(id)?.label || id}
                </span>
              ))
            )}
          </span>
          <button
            type="button"
            className="tool-btn"
            aria-pressed={picking}
            onClick={() => (picking ? ed.finishPick() : ed.beginPick(index))}
          >
            {picking ? 'Picking on the board' : 'Pick on board'}
          </button>
        </>
      );
    }
  }
}

function withoutSeconds(step: LessonStep): LessonStep {
  const copy = { ...step };
  delete copy.seconds;
  return copy;
}

/** Right pane: the selected step, in the lesson panel's place. */
export function LessonInspector() {
  const draft = useLessonEditorStore((s) => s.draft);
  const sel = useLessonEditorStore((s) => s.sel);
  const saved = useLessonEditorStore((s) => s.saved);
  const warnings = useStepWarnings();
  const view = useBoardView();
  const [addOpen, setAddOpen] = useState(false);
  const addRef = useRef<HTMLDivElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const [addPlacement, setAddPlacement] = useState<MenuPlacement>('down');
  const step = draft?.steps[sel];
  const choices = step?.choices?.length ?? 0;
  const presenting = useThemeRevision().includes('presentation');
  const [notesShown, setNotesShown] = useState(false);
  useEffect(() => {
    if (!presenting) setNotesShown(false);
  }, [presenting]);
  const notesMasked = presenting && !notesShown;
  // Typing on into a box nobody can see would put unseen text in the notes.
  useEffect(() => {
    const active = document.activeElement;
    if (notesMasked && active instanceof HTMLElement && active.id === 'lesson-notes') active.blur();
  }, [notesMasked]);
  const partOptions = useMemo(
    () =>
      [...view.byId.values()]
        .map((c) => [c.id, c.label || c.id] as const)
        .sort((a, b) => a[1].localeCompare(b[1], undefined, { numeric: true })),
    [view],
  );
  const choiceCount = useRef({ sel, count: choices });

  useEffect(() => setAddOpen(false), [sel]);
  useEffect(() => {
    if (!addOpen) return;
    const away = (e: PointerEvent) => {
      if (!addRef.current?.contains(e.target as Node)) setAddOpen(false);
    };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [addOpen]);
  useLayoutEffect(() => {
    const menu = addMenuRef.current;
    const anchor = addRef.current;
    if (!addOpen || !menu || !anchor) {
      setAddPlacement('down');
      return;
    }
    const a = anchor.getBoundingClientRect();
    const clip = scrollParentOf(anchor)?.getBoundingClientRect();
    const top = Math.max(clip?.top ?? 0, 0);
    const bottom = Math.min(clip?.bottom ?? window.innerHeight, window.innerHeight);
    const placement = placeMenu(bottom - a.bottom, a.top - top, menu.offsetHeight);
    setAddPlacement(placement);
    if (placement === 'scroll') menu.scrollIntoView({ block: 'nearest' });
  }, [addOpen]);

  // A choice just added takes the cursor; switching steps moves no focus.
  useEffect(() => {
    const last = choiceCount.current;
    if (last.sel === sel && choices > last.count)
      document
        .querySelectorAll<HTMLInputElement>('.lesson-choice input[type="text"]')
        [choices - 1]?.focus();
    choiceCount.current = { sel, count: choices };
  }, [choices, sel]);

  if (!draft || !step) return null;
  const ed = useLessonEditorStore.getState();
  const mine = warnings.filter((w) => w.step === sel);
  const ownWarnings = mine.filter(
    (w) => !step.actions.some((a) => warningsOfAction(a, [w]).length > 0),
  );
  const rows = view.sequence?.rows ?? [];
  const predict = step.kind === 'predict';
  const answerOf = predictOf(draft.steps, sel);
  const announced = announceStep(step, view.sequence, nameIn(view.byId), view.inputWidths);
  const has = (kind: LessonAction['kind']) => step.actions.some((a) => a.kind === kind);
  const dirty = lessonDirty({ draft, saved });
  const readSeconds = autoplaySeconds(
    withoutSeconds(step),
    0,
    answerOf !== undefined ? draft.steps[answerOf] : undefined,
  );

  const editStep = (fn: (s: LessonStep) => LessonStep) =>
    ed.editText((l) => ({ ...l, steps: l.steps.map((s, i) => (i === sel ? fn(s) : s)) }));

  const addAction = (kind: NewActionKind) => {
    setAddOpen(false);
    const action = defaultAction(kind, rows, lastRowBefore(draft, sel), [...(view.clockIds ?? [])]);
    ed.updateSelected((s) => ({ ...s, actions: [...s.actions, action] }));
    if (kind === 'highlight') ed.beginPick(step.actions.length);
  };

  return (
    <aside className="lesson-panel lesson-inspector" aria-label="Step inspector">
      <header className="lesson-inspector__head">
        <b>
          Step {sel + 1} of {draft.steps.length}
        </b>
        <span className="lesson-steps__group">
          <button
            type="button"
            className="tool-btn"
            title="Save the lesson (Ctrl+S)"
            onClick={() => void saveLessonDraft()}
          >
            {dirty ? 'Save *' : 'Save'}
          </button>
          <button
            type="button"
            className="tool-btn lesson-inspector__play"
            title="Play the lesson from this step; Esc comes back here"
            onClick={() => ed.play()}
          >
            Play from this step
          </button>
        </span>
      </header>
      <div className="lesson-panel__body lesson-inspector__body">
        <div className="lesson-field">
          <span className="lesson-field__label">Kind</span>
          {answerOf !== undefined ? (
            <span className="lesson-kind-fixed">
              Answer to step {answerOf + 1}
              <span className="lesson-field__hint">
                Moves, duplicates and deletes with its question
              </span>
            </span>
          ) : (
            <span className="lesson-seg">
              {(['narrate', 'predict'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  className="tool-btn"
                  aria-pressed={step.kind === kind}
                  title={
                    kind === 'predict'
                      ? 'A question; an answer step follows it'
                      : step.kind === 'predict'
                        ? 'The answer step stays, as a narrate step'
                        : undefined
                  }
                  onClick={() => {
                    if (step.kind !== kind) ed.setKind(kind);
                  }}
                >
                  {kind === 'narrate' ? 'Narrate' : 'Predict'}
                </button>
              ))}
            </span>
          )}
        </div>

        <div className="lesson-field">
          <label className="lesson-field__label" htmlFor="lesson-prose">
            {predict ? 'Question' : answerOf !== undefined ? 'Explanation' : 'Prose'}
            <span>
              {answerOf !== undefined ? 'shown after the reveal; ' : ''}Markdown: **bold**,
              *italic*, `code`, - lists
            </span>
          </label>
          <textarea
            id="lesson-prose"
            rows={4}
            value={step.prose}
            onFocus={ed.beginText}
            onChange={(e) => {
              const prose = e.target.value;
              editStep((s) => ({ ...s, prose }));
            }}
          />
          <div className="lesson-preview lesson-panel__prose">
            {step.prose.trim() ? (
              renderMarkdown(step.prose)
            ) : (
              <p className="lesson-parts__none">Nothing typed yet.</p>
            )}
          </div>
        </div>

        <div className="lesson-field">
          <span className="lesson-field__label">
            Show narration as<span>{NARRATION_HINT[step.narr?.at ?? 'panel']}</span>
          </span>
          <span className="lesson-narr">
            <span className="lesson-seg">
              {NARRATION_AT.map(([at, label]) => (
                <button
                  key={at}
                  type="button"
                  className="tool-btn"
                  aria-pressed={(step.narr?.at ?? 'panel') === at}
                  onClick={() => {
                    if ((step.narr?.at ?? 'panel') === at) return;
                    const part = step.narr?.part ?? stepHighlight(step)[0];
                    ed.updateSelected((s) => withNarration(s, at, part));
                  }}
                >
                  {label}
                </button>
              ))}
            </span>
            <label className="lesson-narr__part">
              on
              <select
                aria-label="Part the narration callout points at"
                disabled={step.narr?.at !== 'callout'}
                title={step.narr?.at === 'callout' ? undefined : 'Pick Callout first'}
                value={step.narr?.part ?? ''}
                onChange={(e) => {
                  const part = e.target.value;
                  ed.updateSelected((s) => withNarration(s, 'callout', part || undefined));
                }}
              >
                <option value="">Pick a part</option>
                {step.narr?.part && !view.byId.has(step.narr.part) && (
                  <option value={step.narr.part}>{step.narr.part} (missing)</option>
                )}
                {partOptions.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </span>
        </div>

        {predict && (
          <>
            <div className="lesson-field">
              <span className="lesson-field__label">
                Choices<span>for a show of hands; optional</span>
              </span>
              {(step.choices ?? []).map((c, ci) => (
                <div key={ci} className="lesson-choice">
                  <label title="The right answer; click again to clear">
                    <input
                      type="radio"
                      name={`lesson-right-${sel}`}
                      checked={!!c.right}
                      onChange={() => {}}
                      onClick={() =>
                        ed.updateSelected((s) => ({
                          ...s,
                          choices: (s.choices ?? []).map((x, k) => ({
                            text: x.text,
                            ...(k === ci && !c.right ? { right: true } : {}),
                          })),
                        }))
                      }
                    />
                    right
                  </label>
                  <input
                    type="text"
                    aria-label={`Choice ${ci + 1}`}
                    value={c.text}
                    onFocus={ed.beginText}
                    onChange={(e) => {
                      const text = e.target.value;
                      editStep((s) => ({
                        ...s,
                        choices: (s.choices ?? []).map((x, k) => (k === ci ? { ...x, text } : x)),
                      }));
                    }}
                  />
                  <button
                    type="button"
                    className="tool-btn"
                    aria-label={`Remove choice ${ci + 1}`}
                    onClick={() =>
                      ed.updateSelected((s) => ({
                        ...s,
                        choices: (s.choices ?? []).filter((_, k) => k !== ci),
                      }))
                    }
                  >
                    ✕
                  </button>
                </div>
              ))}
              <div>
                <button
                  type="button"
                  className="tool-btn"
                  onClick={() =>
                    ed.updateSelected((s) => ({
                      ...s,
                      choices: [...(s.choices ?? []), { text: '' }],
                    }))
                  }
                >
                  + Choice
                </button>
              </div>
            </div>
            <span className="lesson-field__hint">
              The explanation is the answer step, step {sel + 2}.
            </span>
            <div className="lesson-field">
              <label className="lesson-check">
                <input
                  type="checkbox"
                  checked={!!step.revealFreely}
                  onChange={(e) => {
                    const on = e.target.checked;
                    ed.updateSelected((s) => withRevealFreely(s, on));
                  }}
                />
                Reveal freely (no pick needed)
              </label>
              <span className="lesson-field__hint">
                Off: a student working alone must pick a choice before Reveal works. Your own Play
                never waits.
              </span>
            </div>
          </>
        )}

        <div className="lesson-field">
          <label className="lesson-field__label" htmlFor="lesson-headline">
            Headline<span>large under the board, for every viewer</span>
          </label>
          <input
            id="lesson-headline"
            className="lesson-headline"
            type="text"
            value={step.headline ?? ''}
            placeholder="For example: 3 + 2: watch Y and the flags"
            onFocus={ed.beginText}
            onChange={(e) => {
              const text = e.target.value;
              editStep((s) => withStepText(s, 'headline', text));
            }}
          />
        </div>

        <div className="lesson-field">
          <label className="lesson-field__label" htmlFor="lesson-notes">
            Speaker notes<span>only you; never shown in Play or to students</span>
          </label>
          <div className={`lesson-notes${notesMasked ? ' lesson-notes--masked' : ''}`}>
            <textarea
              id="lesson-notes"
              rows={2}
              value={step.notes ?? ''}
              placeholder="For example: give them 30 seconds"
              aria-hidden={notesMasked || undefined}
              tabIndex={notesMasked ? -1 : undefined}
              onFocus={ed.beginText}
              onChange={(e) => {
                const text = e.target.value;
                editStep((s) => withStepText(s, 'notes', text));
              }}
            />
            {notesMasked && (
              <div className="lesson-notes__mask">
                <span>Speaker notes hidden: the audience can see this screen.</span>
                <button type="button" className="tool-btn" onClick={() => setNotesShown(true)}>
                  Show anyway
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="lesson-field">
          <label className="lesson-field__label" htmlFor="lesson-seconds">
            Autoplay seconds
            <span>empty reads it: {readSeconds} s</span>
          </label>
          <input
            id="lesson-seconds"
            className="lesson-seconds"
            type="number"
            min={1}
            max={AUTOPLAY_MAX_SECONDS}
            step={1}
            value={step.seconds ?? ''}
            placeholder={String(readSeconds)}
            onFocus={ed.beginText}
            onChange={(e) => {
              const n = Math.round(Number(e.target.value));
              editStep((s) =>
                e.target.value === '' || !Number.isFinite(n)
                  ? withoutSeconds(s)
                  : { ...s, seconds: Math.min(AUTOPLAY_MAX_SECONDS, Math.max(1, n)) },
              );
            }}
          />
        </div>

        <div className="lesson-field">
          <span className="lesson-field__label">
            Board actions<span>run in this order</span>
          </span>
          {step.actions.map((a, ai) => {
            const ws = warningsOfAction(a, mine);
            const changed = a.kind === 'row' && ws.some((w) => w.kind === 'row-changed');
            return (
              <div key={ai} className={`lesson-act${ws.length ? ' lesson-act--bad' : ''}`}>
                <div className="lesson-act__head">
                  <span>{ACTION_TITLES[a.kind]}</span>
                  <span>
                    <button
                      type="button"
                      className="tool-btn"
                      aria-label="Move action up"
                      disabled={ai === 0}
                      onClick={() => ed.updateSelected((s) => moveAction(s, ai, ai - 1))}
                    >
                      ▲
                    </button>
                    <button
                      type="button"
                      className="tool-btn"
                      aria-label="Move action down"
                      disabled={ai === step.actions.length - 1}
                      onClick={() => ed.updateSelected((s) => moveAction(s, ai, ai + 1))}
                    >
                      ▼
                    </button>
                    <button
                      type="button"
                      className="tool-btn"
                      aria-label="Remove action"
                      onClick={() => ed.updateSelected((s) => removeAction(s, ai))}
                    >
                      ✕
                    </button>
                  </span>
                </div>
                <div className="lesson-act__fields">
                  <ActionFields
                    action={a}
                    index={ai}
                    rows={rows}
                    byId={view.byId}
                    inputWidths={view.inputWidths}
                  />
                </div>
                {ws.map((w, k) => (
                  <span key={k} className="lesson-act__warn">
                    ⚠ {warningText(w)}
                  </span>
                ))}
                {changed && a.kind === 'row' && (
                  <button
                    type="button"
                    className="tool-btn lesson-act__fix"
                    onClick={() =>
                      ed.updateSelected((s) => replaceAction(s, ai, rowAction(a.index, rows)))
                    }
                  >
                    Use the row as it is now
                  </button>
                )}
              </div>
            );
          })}
          <div className="lesson-add" ref={addRef}>
            <button
              type="button"
              className="tool-btn"
              aria-expanded={addOpen}
              aria-haspopup="menu"
              onClick={() => setAddOpen((o) => !o)}
            >
              + Action
            </button>
            {addOpen && (
              <div
                ref={addMenuRef}
                className={`lesson-add__menu${addPlacement === 'up' ? ' lesson-add__menu--up' : ''}`}
                role="menu"
              >
                {(Object.keys(ADD_LABELS) as NewActionKind[]).map((kind) => {
                  const why =
                    kind === 'row' && rows.length === 0
                      ? 'The board has no sequence rows: add them in the Sequence tab'
                      : kind === 'pulse' && (view.clockIds?.size ?? 0) === 0
                        ? 'The board has no clock part'
                        : kind === 'inputs' && (view.inputWidths?.size ?? 0) === 0
                          ? 'The board has no toggle, button or SPDT switch'
                          : (kind === 'highlight' || kind === 'tab') && has(kind)
                            ? 'This step already has one'
                            : undefined;
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="menuitem"
                      disabled={!!why}
                      title={why}
                      onClick={() => addAction(kind)}
                    >
                      {ADD_LABELS[kind]}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <span className="lesson-field__hint">
            Highlights last for this step only. Power, timing, rows, inputs and the open tab carry
            into later steps.
          </span>
          {predict && (
            <span className="lesson-field__hint">
              Rows and Set inputs here set up the question. Gate steps and Clock pulse play the
              outcome, so they belong on the answer step.
            </span>
          )}
        </div>

        {ownWarnings.map((w, k) => (
          <div key={k} className="lesson-act lesson-act--bad">
            <span className="lesson-act__warn">⚠ {warningText(w)}</span>
            {w.kind === 'predict-shows-outcome' && (
              <button
                type="button"
                className="tool-btn lesson-act__fix"
                onClick={() => ed.moveOutcomeToAnswer(sel)}
              >
                Move to the answer step
              </button>
            )}
          </div>
        ))}

        <div className="lesson-field">
          <span className="lesson-field__label">The class sees</span>
          <div className="lesson-panel__acts">
            <b>This step</b>
            {announced.length > 0 ? (
              announced.map((line, i) => <span key={i}>{line}</span>)
            ) : (
              <span>No change to the board</span>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}

/** Over the canvas: what the board shows, or the pick in progress. */
export function LessonCanvasBar() {
  const draft = useLessonEditorStore((s) => s.draft);
  const sel = useLessonEditorStore((s) => s.sel);
  const pick = useLessonEditorStore((s) => s.pick);
  const playing = useLessonEditorStore((s) => s.playing);
  if (!draft || playing) return null;
  const ed = useLessonEditorStore.getState();
  const step = draft.steps[sel];
  if (!step) return null;
  if (pick) {
    const a = step.actions[pick.action];
    const count = a?.kind === 'highlight' ? a.components.length : 0;
    return (
      <div className="lesson-canvas-bar lesson-canvas-bar--picking" role="status">
        <span>
          Click parts to highlight them on step {sel + 1}. <b>{count}</b> picked.
        </span>
        <span className="lesson-canvas-bar__spacer" />
        <button type="button" className="tool-btn" onClick={ed.finishPick}>
          Done <kbd>Enter</kbd>
        </button>
        <button type="button" className="tool-btn" onClick={ed.cancelPick}>
          Cancel <kbd>Esc</kbd>
        </button>
      </div>
    );
  }
  return (
    <div className="lesson-canvas-bar">
      <span>Board at step {sel + 1}, as the class sees it</span>
      <span className="lesson-canvas-bar__spacer" />
      <span className="lesson-canvas-bar__hint">Board locked while editing</span>
    </div>
  );
}

/** Save, Discard or Cancel for an unsaved lesson. */
export function LessonUnsavedDialog() {
  const pending = useLessonEditorStore((s) => s.pendingClose);
  const title = useLessonEditorStore((s) => s.draft?.title);
  if (!pending) return null;
  return <UnsavedLessonPrompt action={pending.action} title={title ?? ''} />;
}

function UnsavedLessonPrompt({ action, title }: { action: string; title: string }) {
  const ed = useLessonEditorStore.getState();
  useModalKeys(() => ed.resolveClose('cancel'));
  return (
    <div
      className="package-overlay"
      onPointerDown={(e) => e.target === e.currentTarget && ed.resolveClose('cancel')}
    >
      <div className="package-dialog close-tab-dialog" role="dialog" aria-label={action}>
        <h3>{action}</h3>
        <p className="label-conflict-hint">
          The lesson {title ? `"${title}" ` : ''}has unsaved changes.
        </p>
        <div className="label-conflict-buttons">
          <button
            type="button"
            className="tool-btn"
            autoFocus
            onClick={() =>
              void saveLessonDraft().then((ok) => {
                if (ok) useLessonEditorStore.getState().resolveClose('saved');
              })
            }
          >
            Save
          </button>
          <button type="button" className="tool-btn" onClick={() => ed.resolveClose('discard')}>
            Discard
          </button>
          <button type="button" className="tool-btn" onClick={() => ed.resolveClose('cancel')}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
