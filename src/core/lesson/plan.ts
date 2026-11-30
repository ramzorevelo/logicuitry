import type {
  BoardSequence,
  Lesson,
  LessonAction,
  LessonDockTab,
  LessonStep,
  TimingMode,
} from '../model/types';

/** What a lesson needs to know about its board; the UI builds it from the store. */
export interface LessonBoardView {
  /** Top-level component ids. */
  componentIds: ReadonlySet<string>;
  sequence?: BoardSequence | undefined;
  /** Top-level clock part ids; absent skips the clock-kind check. */
  clockIds?: ReadonlySet<string>;
  /** Top-level toggle, button and SPDT ids to their bit width; absent skips the input-kind check. */
  inputWidths?: ReadonlyMap<string, number>;
}

const INPUT_KINDS: ReadonlySet<string> = new Set(['toggle', 'button', 'spdt']);

export function lessonBoardViewOf(board: {
  components: readonly { id: string; kind: string; params?: Record<string, unknown> }[];
  sequence?: BoardSequence | undefined;
}): LessonBoardView {
  const inputWidths = new Map<string, number>();
  for (const c of board.components)
    if (INPUT_KINDS.has(c.kind))
      inputWidths.set(c.id, c.kind === 'toggle' ? Number(c.params?.['width'] ?? 1) : 1);
  return {
    componentIds: new Set(board.components.map((c) => c.id)),
    sequence: board.sequence,
    clockIds: new Set(board.components.filter((c) => c.kind === 'clock').map((c) => c.id)),
    inputWidths,
  };
}

/**
 * One board change, in the order it must happen. A row or inputs op with
 * `settle` false leaves its changes pending for a later gate op.
 */
export type BoardOp =
  | { op: 'power'; on: boolean }
  | { op: 'timing'; mode: TimingMode }
  | { op: 'row'; index: number; settle: boolean }
  | { op: 'inputs'; set: Record<string, number>; settle: boolean }
  | { op: 'pulse'; clock: string }
  | { op: 'gate'; n: number }
  | { op: 'settle' };

function opOf(action: LessonAction, settle: boolean): BoardOp | undefined {
  switch (action.kind) {
    case 'power':
      return { op: 'power', on: action.on };
    case 'timing':
      return { op: 'timing', mode: action.mode };
    case 'row':
      return { op: 'row', index: action.index, settle };
    case 'inputs':
      return { op: 'inputs', set: { ...action.set }, settle };
    case 'pulse':
      return { op: 'pulse', clock: action.clock };
    case 'gate':
      return { op: 'gate', n: action.n };
    default:
      return undefined;
  }
}

/** Actions that advance time, so on a predict step they play the outcome; rows and inputs are setup. */
export const isOutcomeAction = (a: LessonAction): boolean =>
  a.kind === 'gate' || a.kind === 'pulse';

/** A step's actions as ops, in order. Highlights and tab are not ops. */
export function stepOps(step: LessonStep): BoardOp[] {
  const lastGate = step.actions.map((a) => a.kind).lastIndexOf('gate');
  const ops: BoardOp[] = [];
  step.actions.forEach((action, i) => {
    const op = opOf(action, i > lastGate);
    if (op) ops.push(op);
  });
  return ops;
}

/** True when the step leaves the board mid-propagation for the class to watch. */
export const endsUnsettled = (step: LessonStep | undefined): boolean =>
  step?.actions.some((a) => a.kind === 'gate') ?? false;

/** Step k's own ops on entry: a settle first when the step before stopped mid-propagation. */
export function stepEntryOps(lesson: Lesson, k: number): BoardOp[] {
  const step = lesson.steps[k];
  if (!step) return [];
  const ops = stepOps(step);
  return endsUnsettled(lesson.steps[k - 1]) ? [{ op: 'settle' }, ...ops] : ops;
}

/** How many of `replayPlan(lesson, k).ops` are step k's own: the tail of that list. */
export const ownOpCount = (lesson: Lesson, k: number): number => stepEntryOps(lesson, k).length;

/** The tab a step opens: its last tab action wins. */
export function stepTab(step: LessonStep): LessonDockTab | undefined {
  let tab: LessonDockTab | undefined;
  for (const action of step.actions) if (action.kind === 'tab') tab = action.tab;
  return tab;
}

/** A tab that lives in the dock; Analyze is a drawer of its own and opens beside it. */
export type LessonDockPanelTab = Exclude<LessonDockTab, 'analyze'>;

/** The dock tab a step leaves showing: its last tab action that is not Analyze. */
export function stepDockTab(step: LessonStep): LessonDockPanelTab | undefined {
  let tab: LessonDockPanelTab | undefined;
  for (const action of step.actions)
    if (action.kind === 'tab' && action.tab !== 'analyze') tab = action.tab;
  return tab;
}

/** Union of a step's highlight actions, first mention first. */
export function stepHighlight(step: LessonStep): string[] {
  const ids = new Set<string>();
  for (const action of step.actions)
    if (action.kind === 'highlight') for (const id of action.components) ids.add(id);
  return [...ids];
}

/**
 * Board state for showing step k, from the lesson start (board as saved,
 * unpowered, Run off): the entry ops of every step through k. Highlights never
 * carry; the open tab does. `dock` is the dock tab showing, which a later
 * Analyze leaves open, as Next does.
 */
export function replayPlan(
  lesson: Lesson,
  k: number,
): { ops: BoardOp[]; highlight: string[]; tab?: LessonDockTab; dock?: LessonDockPanelTab } {
  const ops: BoardOp[] = [];
  let tab: LessonDockTab | undefined;
  let dock: LessonDockPanelTab | undefined;
  lesson.steps.slice(0, k + 1).forEach((step, i) => {
    ops.push(...stepEntryOps(lesson, i));
    tab = stepTab(step) ?? tab;
    dock = stepDockTab(step) ?? dock;
  });
  const current = lesson.steps[k];
  return {
    ops,
    highlight: current ? stepHighlight(current) : [],
    ...(tab ? { tab } : {}),
    ...(dock ? { dock } : {}),
  };
}

export const advanceOps = (lesson: Lesson, k: number): BoardOp[] => stepEntryOps(lesson, k + 1);
