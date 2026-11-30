import type { StoreApi } from 'zustand';
import { stepEntryOps, stepOps } from '../../../core/lesson';
import type { Board, ChipLibrary, Lesson, LessonStep } from '../../../core/model/types';
import {
  createCircuitStore,
  type FrozenSignals,
  type useCircuitStore,
} from '../../workbench-circuit/circuitStore';
import { applyOps } from '../lessonStore';

type CircuitState = ReturnType<typeof useCircuitStore.getState>;

/** Step k's signals as Play shows it on that step. Null when unpowered. */
export type StepFrame = { signals: FrozenSignals | null };

/** What a step does to the board; prose, headline and highlights leave it alone. */
export function stepSignature(step: LessonStep): string {
  return JSON.stringify(stepOps(step));
}

export function firstChanged(before: readonly string[], after: readonly string[]): number {
  const n = Math.min(before.length, after.length);
  for (let i = 0; i < n; i++) if (before[i] !== after[i]) return i;
  return n;
}

/**
 * Walks a lesson on a hidden circuit store, so each frame comes from the code Play runs:
 * every step's entry ops in turn, as Next.
 */
export function* walkLesson(
  board: Board,
  chipLib: ChipLibrary,
  lesson: Lesson,
): Generator<StepFrame> {
  const store: StoreApi<CircuitState> = createCircuitStore();
  store.setState({ board, chipLib });
  const get = store.getState;
  get().resetForLesson();
  for (let k = 0; k < lesson.steps.length; k++) {
    try {
      applyOps(stepEntryOps(lesson, k), get);
      yield { signals: get().frozenSignals() };
    } catch {
      yield { signals: null };
    }
  }
}

type Idle = (fn: (deadline: { timeRemaining: () => number }) => void) => number;

const hasIdle = typeof globalThis.requestIdleCallback === 'function';
const idle: Idle = hasIdle
  ? (fn) => globalThis.requestIdleCallback(fn)
  : (fn) => Number(globalThis.setTimeout(() => fn({ timeRemaining: () => 8 }), 0));
const cancelIdle = (id: number) =>
  hasIdle ? globalThis.cancelIdleCallback(id) : globalThis.clearTimeout(id);

/**
 * Frames for every step, kept until the board, its chips or a step's board actions change.
 * Typing never re-walks. The walk runs in idle slices so a long lesson never freezes the editor.
 */
export class StepFrames {
  private frames: (StepFrame | undefined)[] = [];
  private sigs: string[] = [];
  private board: Board | null = null;
  private chipLib: ChipLibrary | null = null;
  private walk: { gen: Generator<StepFrame>; at: number; keepBelow: number } | null = null;
  private pending: number | null = null;
  private listeners = new Set<() => void>();
  private version = 0;

  update(board: Board, chipLib: ChipLibrary, lesson: Lesson): void {
    const sigs = lesson.steps.map(stepSignature);
    const sameBoard = board === this.board && chipLib === this.chipLib;
    const from = sameBoard ? firstChanged(this.sigs, sigs) : 0;
    if (sameBoard && from === sigs.length && sigs.length === this.sigs.length) return;
    this.board = board;
    this.chipLib = chipLib;
    this.sigs = sigs;
    this.frames = this.frames.slice(0, Math.min(from, sigs.length));
    // Only steps dropped off the end: every frame left is still right.
    if (from >= sigs.length && this.frames.length === sigs.length) {
      this.walk = null;
      this.notify();
      return;
    }
    // No checkpoint to resume from: the walk starts over, but frames before `from` stay shown.
    this.walk = { gen: walkLesson(board, chipLib, lesson), at: 0, keepBelow: from };
    this.notify();
    this.schedule();
  }

  frame(k: number): StepFrame | undefined {
    return this.frames[k];
  }

  /** Bumps whenever a frame lands, for useSyncExternalStore. */
  getVersion = (): number => this.version;

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  dispose(): void {
    if (this.pending !== null) cancelIdle(this.pending);
    this.pending = null;
    this.walk = null;
    this.frames = [];
    // A remount (StrictMode, or the area re-shown) calls update again and must walk afresh.
    this.sigs = [];
    this.board = null;
    this.chipLib = null;
    this.listeners.clear();
  }

  /** Runs the whole walk now; tests and a print need every frame at once. */
  flush(): void {
    while (this.walk && this.stepOnce());
  }

  private schedule(): void {
    if (this.pending !== null || !this.walk) return;
    this.pending = idle((deadline) => {
      this.pending = null;
      let landed = false;
      do landed = this.stepOnce() || landed;
      while (this.walk && deadline.timeRemaining() > 2);
      if (landed) this.notify();
      this.schedule();
    });
  }

  /** One step of the walk; false once it is done. */
  private stepOnce(): boolean {
    const walk = this.walk;
    if (!walk) return false;
    const next = walk.gen.next();
    if (next.done) {
      this.walk = null;
      return false;
    }
    if (walk.at >= walk.keepBelow || !this.frames[walk.at]) this.frames[walk.at] = next.value;
    walk.at++;
    return true;
  }

  private notify(): void {
    this.version++;
    for (const fn of [...this.listeners]) fn();
  }
}
