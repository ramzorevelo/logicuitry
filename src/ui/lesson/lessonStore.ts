import { create } from 'zustand';
import type { Lesson, LessonDockTab } from '../../core/model/types';
import {
  autoplayMove,
  autoplaySeconds,
  advanceOps,
  ownOpCount,
  predictOf,
  replayPlan,
  pulseSkippedText,
  rowMissingText,
  rowWhileOffText,
  stepDockTab,
  stepHighlight,
  stepTab,
  type BoardOp,
} from '../../core/lesson';
import { useCircuitStore, type DockTab } from '../workbench-circuit/circuitStore';

interface LessonState {
  lesson: Lesson | null;
  step: number;
  /** Chip index the class picked, by predict step; its answer step reads it from there. */
  picked: ReadonlyMap<number, number>;
  /** Rows the current step skipped, as shown in its "This step" box. */
  notes: readonly string[];
  /** A step asked for Analyze, which is the workbench's own drawer: it opens
   *  the drawer and clears this, now or when it next mounts. */
  analyzePending: boolean;
  /** Started by the editor's Play: Esc and Close go back to it. */
  fromEditor: boolean;
  /** Autoplay is running. Pace and the question wait outlive a closed lesson, for the session. */
  autoplay: boolean;
  /** Seconds a step, overriding each step's own time; 0 = as authored. */
  autoplayPace: number;
  /** Autoplay holds on a question until a person moves on. */
  autoplayWait: boolean;
  /** Wall-clock ms when the countdown runs out, and its length; null while holding. */
  autoplayDeadline: number | null;
  autoplayTotalMs: number;
  startAutoplay: () => void;
  stopAutoplay: () => void;
  setAutoplayPace: (seconds: number) => void;
  setAutoplayWait: (wait: boolean) => void;
  analyzeServed: () => void;
  /** `keepDock`: handed over from the editor, so its dock at start stays the one Back rebuilds. */
  open: (
    lesson: Lesson,
    start?: number,
    opts?: { fromEditor?: boolean; keepDock?: boolean },
  ) => void;
  close: () => void;
  /** From a predict step this is its Reveal: the answer is the next step. */
  next: () => void;
  back: () => void;
  jump: (k: number) => void;
  pageDown: () => void;
  pageUp: () => void;
  pick: (chip: number) => void;
}

const DOCK_TABS: Record<Exclude<LessonDockTab, 'analyze'>, DockTab> = {
  waveform: 'waves',
  checks: 'checks',
  sequence: 'sequence',
};

const circuit = () => useCircuitStore.getState();

/** The dock as the lesson found it: a replay rebuilds it from here, as it rebuilds the board. */
let dockAtStart: { open: boolean; tab: DockTab } | null = null;

export function rememberDockAtStart(): void {
  const c = circuit();
  dockAtStart = { open: c.waveformOpen, tab: c.dockTab };
}

function restoreDockAtStart(): void {
  if (!dockAtStart) return;
  const c = circuit();
  if (c.waveformOpen !== dockAtStart.open) c.setWaveformOpen(dockAtStart.open);
  if (c.dockTab !== dockAtStart.tab) c.setDockTab(dockAtStart.tab);
}

const CLOSED = {
  lesson: null,
  step: 0,
  picked: new Map<number, number>(),
  notes: [],
  analyzePending: false,
  fromEditor: false,
  autoplay: false,
  autoplayDeadline: null,
  autoplayTotalMs: 0,
} as const;

let autoplayTimer: ReturnType<typeof setTimeout> | undefined;
const clearAutoplayTimer = () => {
  if (autoplayTimer !== undefined) clearTimeout(autoplayTimer);
  autoplayTimer = undefined;
};

/** The circuit store a replay drives: the app's, or a hidden one drawing step thumbnails. */
export type CircuitGetter = () => ReturnType<typeof useCircuitStore.getState>;

export const INPUTS_WHILE_OFF_TEXT = 'Set inputs skipped: the board is off';

export function inputsSkippedText(names: readonly string[]): string {
  return `Set inputs skipped ${names.join(', ')}: not an input on this board`;
}

export type GateNoteReason = 'off' | 'running' | 'settled';

export function gateSkippedText(why: GateNoteReason): string {
  const reason = {
    off: 'the board is off',
    running: 'Run is on, so time is already moving',
    settled: 'nothing is changing on the board',
  }[why];
  return `Gate steps skipped: ${reason}`;
}

export function gateStoppedText(done: number, n: number): string {
  return `Gate steps: the board settled after ${done} of ${n}`;
}

const labelOf = (store: CircuitGetter, id: string): string =>
  store().board.components.find((x) => x.id === id)?.label || id;

function applyGate(n: number, notes: string[], store: CircuitGetter): void {
  const c = store();
  if (!c.powered || c.running) {
    notes.push(gateSkippedText(c.powered ? 'running' : 'off'));
    return;
  }
  let done = 0;
  while (done < n && store().canStep()) {
    store().gateStep();
    done++;
  }
  if (done === 0) notes.push(gateSkippedText('settled'));
  else if (done < n) notes.push(gateStoppedText(done, n));
}

function applyOp(op: BoardOp, notes: string[], store: CircuitGetter): void {
  const c = store();
  switch (op.op) {
    case 'power':
      if (c.powered !== op.on) c.power();
      return;
    case 'timing': {
      if (c.timing.mode === op.mode) return;
      const wasPowered = c.powered;
      c.setSessionTiming(op.mode);
      if (wasPowered) store().power();
      return;
    }
    case 'row':
      if (store().applySequenceRow(op.index, op.settle)) return;
      notes.push(store().powered ? rowMissingText(op.index) : rowWhileOffText(op.index));
      return;
    case 'inputs': {
      const skipped = store().applyLessonInputs(op.set, op.settle);
      if (skipped === null) notes.push(INPUTS_WHILE_OFF_TEXT);
      else if (skipped.length > 0)
        notes.push(inputsSkippedText(skipped.map((id) => labelOf(store, id))));
      return;
    }
    case 'pulse': {
      const result = store().pulseClockOnce(op.clock);
      if (result !== 'ok') notes.push(pulseSkippedText(labelOf(store, op.clock), result));
      return;
    }
    case 'gate':
      applyGate(op.n, notes, store);
      return;
    case 'settle':
      if (store().canSettle()) store().settle();
  }
}

/** Board ops as Play applies them; returns the notes for what was skipped. */
export function applyOps(ops: readonly BoardOp[], store: CircuitGetter = circuit): string[] {
  const notes: string[] = [];
  for (const op of ops) applyOp(op, notes, store);
  return notes;
}

/** Rows, power and timing act on the board tab's sim, whatever tab is showing. */
function onBoardTab(): void {
  if (circuit().activeTabId !== 'board') circuit().setActiveTab('board');
}

/**
 * Step k as it looks however it was reached: replayed from the board as saved,
 * Run off. Returns the notes for rows step k itself skipped. `keepDock` leaves
 * the dock as the author has it, for a replay that stays on the same step.
 */
export function showStepOnBoard(
  lesson: Lesson,
  k: number,
  opts?: { keepDock?: boolean },
): string[] {
  onBoardTab();
  circuit().resetForLesson();
  const plan = replayPlan(lesson, k);
  const own = ownOpCount(lesson, k);
  applyOps(plan.ops.slice(0, plan.ops.length - own));
  const notes = applyOps(plan.ops.slice(plan.ops.length - own));
  circuit().setLessonHighlight(plan.highlight);
  if (!opts?.keepDock) restoreDockAtStart();
  openDockTab(plan.dock);
  if (plan.tab === 'analyze') openDockTab('analyze');
  return notes;
}

/** Analyze is the workbench's own drawer, so it is asked for rather than opened. */
function openDockTab(tab: LessonDockTab | undefined): void {
  if (!tab) return;
  if (tab === 'analyze') {
    useLessonStore.setState({ analyzePending: true });
    return;
  }
  circuit().setWaveformOpen(true);
  circuit().setDockTab(DOCK_TABS[tab]);
}

/** The board back to itself: no highlight, the saved timing mode. */
export function restoreBoardAfterLesson(): void {
  const c = circuit();
  c.setLessonHighlight([]);
  const saved = c.board.timing.mode;
  if (c.timing.mode !== saved) applyOp({ op: 'timing', mode: saved }, [], circuit);
}

export const useLessonStore = create<LessonState>((set, get) => {
  const replayTo = (lesson: Lesson, k: number) => {
    const notes = showStepOnBoard(lesson, k);
    set({ step: k, notes });
  };

  /** (Re)starts the countdown for where the lesson now stands. */
  const armAutoplay = () => {
    clearAutoplayTimer();
    const { lesson, step, autoplay, autoplayPace, autoplayWait } = get();
    const current = lesson?.steps[step];
    if (!autoplay || !lesson || !current) return;
    if (autoplayMove(lesson, step, autoplayWait) === 'hold') {
      set({ autoplayDeadline: null, autoplayTotalMs: 0 });
      return;
    }
    const p = predictOf(lesson.steps, step);
    const question = p === undefined ? undefined : lesson.steps[p];
    const ms = autoplaySeconds(current, autoplayPace, question) * 1000;
    set({ autoplayDeadline: Date.now() + ms, autoplayTotalMs: ms });
    autoplayTimer = setTimeout(() => {
      autoplayTimer = undefined;
      const st = get();
      if (!st.autoplay || !st.lesson) return;
      const now = autoplayMove(st.lesson, st.step, st.autoplayWait);
      if (now === 'next') st.next();
      else if (now === 'end') st.stopAutoplay();
    }, ms);
  };

  return {
    lesson: null,
    step: 0,
    picked: new Map(),
    notes: [],
    analyzePending: false,
    fromEditor: false,
    autoplay: false,
    autoplayPace: 0,
    autoplayWait: false,
    autoplayDeadline: null,
    autoplayTotalMs: 0,
    analyzeServed: () => set({ analyzePending: false }),

    startAutoplay: () => {
      if (!get().lesson) return;
      set({ autoplay: true });
      armAutoplay();
    },
    stopAutoplay: () => {
      clearAutoplayTimer();
      set({ autoplay: false, autoplayDeadline: null, autoplayTotalMs: 0 });
    },
    setAutoplayPace: (seconds) => {
      set({ autoplayPace: seconds });
      armAutoplay();
    },
    setAutoplayWait: (wait) => {
      set({ autoplayWait: wait });
      armAutoplay();
    },

    open: (lesson, start = 0, opts) => {
      if (lesson.steps.length === 0) return;
      const k = Math.max(0, Math.min(start, lesson.steps.length - 1));
      // From the editor, the editor's own start is the one Back rebuilds to.
      if (!opts?.fromEditor && !opts?.keepDock) rememberDockAtStart();
      get().stopAutoplay();
      set({ lesson, picked: new Map(), fromEditor: opts?.fromEditor ?? false });
      replayTo(lesson, k);
    },

    close: () => {
      if (!get().lesson) return;
      clearAutoplayTimer();
      set(CLOSED);
      restoreBoardAfterLesson();
    },

    next: () => {
      const { lesson, step } = get();
      const target = lesson?.steps[step + 1];
      if (!lesson || !target) return;
      circuit().clearTransientError();
      onBoardTab();
      const notes = applyOps(advanceOps(lesson, step));
      circuit().setLessonHighlight(stepHighlight(target));
      openDockTab(stepDockTab(target));
      if (stepTab(target) === 'analyze') openDockTab('analyze');
      set({ step: step + 1, notes });
      armAutoplay();
    },

    back: () => {
      const { step } = get();
      if (step > 0) get().jump(step - 1);
    },

    jump: (k) => {
      const { lesson } = get();
      if (!lesson || k < 0 || k >= lesson.steps.length) return;
      get().stopAutoplay();
      circuit().clearTransientError();
      replayTo(lesson, k);
      // A compile error raised by the replay says why the board is off; keep it.
      if (circuit().error) return;
      const paused = circuit().powered ? ': the sim is paused' : '';
      useCircuitStore.setState({ error: `lesson: Replayed to step ${k + 1}${paused}` });
    },

    pageDown: () => get().next(),

    pageUp: () => get().back(),

    pick: (chip) => {
      const { lesson, step, picked } = get();
      if (lesson?.steps[step]?.kind !== 'predict') return;
      const next = new Map(picked);
      if (next.get(step) === chip) next.delete(step);
      else next.set(step, chip);
      set({ picked: next });
    },
  };
});

// A lesson belongs to the board it opened over; another board ends it without
// touching that board's own timing, which loadBoard has just set.
useCircuitStore.subscribe((s, prev) => {
  if (s.boardLoads === prev.boardLoads || !useLessonStore.getState().lesson) return;
  clearAutoplayTimer();
  useLessonStore.setState(CLOSED);
});
