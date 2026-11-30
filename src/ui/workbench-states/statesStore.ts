// The States workbench: open machine tabs, each with its own history, selection and step session.
// Every edit replaces `machine` with a new object, so `machine !== clean` is the dirty test and
// an undo back to the saved object reads clean again.

import { create } from 'zustand';
import type { EditResult } from '../../core/fsm/edit';
import type { InputValues } from '../../core/fsm/machine';
import { stepMachine } from '../../core/fsm/step';
import type { Machine } from '../../core/fsm/types';
import type { DocFile } from '../../io/platform';

export type StatesTool = 'select' | 'state' | 'arrow';
export type StatesDockTab = 'step' | 'table' | 'encoding' | 'equations' | 'checks' | 'selected';
export type StatesSelection = { kind: 'state' | 'arrow'; id: string } | null;

const HISTORY_LIMIT = 200;
export const TRAIL_LIMIT = 32;

export interface TrailEntry {
  stateId: string;
  /** The arrow taken into this state; null for a reset. */
  arrowId: string | null;
}

/** Hand stepping. Session state: never saved, never restored. */
export interface StepSession {
  current: string;
  inputs: Record<string, 0 | 1>;
  /** Oldest first, at most TRAIL_LIMIT. */
  trail: TrailEntry[];
  /** The cycle number of `trail[0]`; grows as the cap drops old entries, so numbers stay real. */
  firstCycle: number;
  lastArrow: string | null;
  /** A refused edge's reason, cleared by the next step or reset. */
  message: string | null;
}

export interface MachineTab {
  machine: Machine;
  /** As last saved or opened; null when never saved. */
  clean: Machine | null;
  /** Where Save writes; null until saved or opened from a writable file. */
  file: DocFile | null;
  past: Machine[];
  future: Machine[];
  selection: StatesSelection;
  step: StepSession;
}

export interface StatesState {
  /** Keyed by machine id: one tab per machine. */
  tabs: Record<string, MachineTab>;
  /** Tab strip order. */
  order: string[];
  active: string | null;
  tool: StatesTool;
  dockTab: StatesDockTab;
  notice: string | null;
  /** The machine before a drag started; the drag's end turns it into one undo step. */
  gestureStart: Machine | null;
}

export interface StatesActions {
  /** Adds a tab, or focuses the existing tab for that id (its content is kept). */
  open(machine: Machine, file: DocFile | null, opts?: { dirty?: boolean }): void;
  close(id: string): void;
  setActive(id: string): void;
  isDirty(id: string): boolean;
  markSaved(id: string, file: DocFile | null, machine?: Machine): void;
  /** Save As minted a new id: the tab moves to it, history kept. */
  rekey(oldId: string, machine: Machine, file: DocFile | null): void;
  setTool(tool: StatesTool): void;
  setDockTab(tab: StatesDockTab): void;
  setNotice(notice: string | null): void;
  select(sel: StatesSelection): void;
  /** Applies a pure edit to the active machine as one undo step; a refusal becomes the notice.
   *  `select` picks the result's new id (addState, addArrow). */
  edit(fn: (m: Machine) => EditResult, opts?: { select?: 'state' | 'arrow' }): EditResult | null;
  /** Starts a drag: later `preview` calls change the machine without history. */
  beginGesture(): void;
  preview(fn: (m: Machine) => EditResult): void;
  /** Ends a drag; one undo step when the machine changed. */
  endGesture(): void;
  /** Esc mid-drag: back to the machine the drag started from. */
  cancelGesture(): void;
  undo(): void;
  redo(): void;
  setInput(name: string, value: 0 | 1): void;
  clockEdge(): void;
  resetStep(): void;
}

export type StatesStore = StatesState & StatesActions;

export function freshStep(m: Machine): StepSession {
  return {
    current: m.reset,
    inputs: Object.fromEntries(m.inputs.map((n) => [n, 0 as const])),
    trail: [{ stateId: m.reset, arrowId: null }],
    firstCycle: 0,
    lastArrow: null,
    message: null,
  };
}

/** Keeps the step session valid after an edit: a vanished state anywhere on the trail resets the
 *  run, inputs follow the machine's input list, and a vanished last arrow stops being highlighted.
 *  Not filtering the trail: dropped entries renumber it into a history that never happened. */
export function reconcileStep(step: StepSession, m: Machine): StepSession {
  if (runVanished(step, m)) return freshStep(m);
  const inputs = Object.fromEntries(m.inputs.map((n) => [n, step.inputs[n] ?? (0 as const)]));
  const arrowIds = new Set(m.arrows.map((a) => a.id));
  return {
    ...step,
    inputs,
    lastArrow: step.lastArrow && arrowIds.has(step.lastArrow) ? step.lastArrow : null,
  };
}

function runVanished(step: StepSession, m: Machine): boolean {
  const stateIds = new Set(m.states.map((s) => s.id));
  return !stateIds.has(step.current) || step.trail.some((t) => !stateIds.has(t.stateId));
}

/** A run an edit reset, so undoing that edit can bring it back. */
interface ResetRun {
  /** The machine the edit started from. */
  from: Machine;
  before: StepSession;
  after: StepSession;
}

/** Keyed by the machine the resetting edit produced; weak so dropped history frees it. */
const resetRuns = new WeakMap<Machine, ResetRun>();

const sameRun = (a: StepSession, b: StepSession): boolean =>
  a.current === b.current &&
  a.lastArrow === b.lastArrow &&
  a.firstCycle === b.firstCycle &&
  a.trail.length === b.trail.length &&
  a.trail.every((t, i) => t.stateId === b.trail[i]!.stateId && t.arrowId === b.trail[i]!.arrowId);

/** `withMachine` for history moves and edits: a run reset by the edit being undone comes back
 *  as it was, unless it was stepped since; a run this move resets is remembered. */
function moveTo(tab: MachineTab, machine: Machine): MachineTab {
  const undone = resetRuns.get(tab.machine);
  if (undone && undone.from === machine && sameRun(undone.after, tab.step)) {
    const before = { ...undone.before, inputs: tab.step.inputs };
    return withMachine({ ...tab, step: before }, machine);
  }
  const next = withMachine(tab, machine);
  if (runVanished(tab.step, machine))
    resetRuns.set(machine, { from: tab.machine, before: tab.step, after: next.step });
  return next;
}

/** Save As copies the history under a new id; the remembered runs follow their machines'
 *  copies, or undo after Save As would lose them. */
function carryResetRuns(copies: ReadonlyMap<Machine, Machine>): void {
  for (const [old, copy] of copies) {
    const run = resetRuns.get(old);
    if (run) resetRuns.set(copy, { ...run, from: copies.get(run.from) ?? run.from });
  }
}

function reconcileSelection(sel: StatesSelection, m: Machine): StatesSelection {
  if (!sel) return null;
  const list = sel.kind === 'state' ? m.states : m.arrows;
  return list.some((x) => x.id === sel.id) ? sel : null;
}

const capped = (past: Machine[], m: Machine): Machine[] => [...past, m].slice(-HISTORY_LIMIT);

/** The active tab with `machine` swapped in, selection and step kept valid. */
function withMachine(tab: MachineTab, machine: Machine): MachineTab {
  return {
    ...tab,
    machine,
    selection: reconcileSelection(tab.selection, machine),
    step: reconcileStep(tab.step, machine),
  };
}

export const useStatesStore = create<StatesStore>((set, get) => {
  const patchActive = (fn: (tab: MachineTab) => MachineTab | null): void => {
    const { active, tabs } = get();
    const tab = active ? tabs[active] : undefined;
    if (!active || !tab) return;
    const next = fn(tab);
    if (next) set({ tabs: { ...tabs, [active]: next } });
  };

  return {
    tabs: {},
    order: [],
    active: null,
    tool: 'select',
    dockTab: 'step',
    notice: null,
    gestureStart: null,

    open(machine, file, opts) {
      const { tabs, order } = get();
      if (tabs[machine.id]) {
        if (get().active !== machine.id) set({ active: machine.id, notice: null });
        return;
      }
      const tab: MachineTab = {
        machine,
        clean: opts?.dirty ? null : machine,
        file,
        past: [],
        future: [],
        selection: null,
        step: freshStep(machine),
      };
      set({
        tabs: { ...tabs, [machine.id]: tab },
        order: [...order, machine.id],
        active: machine.id,
        notice: null,
      });
    },

    close(id) {
      const { tabs, order, active } = get();
      if (!tabs[id]) return;
      const rest = { ...tabs };
      delete rest[id];
      const i = order.indexOf(id);
      const nextOrder = order.filter((x) => x !== id);
      const nextActive =
        active === id ? (nextOrder[Math.min(i, nextOrder.length - 1)] ?? null) : active;
      const notice = nextActive === active ? get().notice : null;
      set({ tabs: rest, order: nextOrder, active: nextActive, notice, gestureStart: null });
    },

    setActive(id) {
      if (get().tabs[id]) set({ active: id, notice: null, gestureStart: null });
    },

    isDirty(id) {
      const tab = get().tabs[id];
      return !!tab && tab.machine !== tab.clean;
    },

    markSaved(id, file, machine) {
      const { tabs } = get();
      const tab = tabs[id];
      if (!tab) return;
      const saved = machine ?? tab.machine;
      set({ tabs: { ...tabs, [id]: { ...tab, machine: saved, clean: saved, file } } });
    },

    rekey(oldId, machine, file) {
      const { tabs, order, active } = get();
      const tab = tabs[oldId];
      if (!tab) return;
      const rest = { ...tabs };
      delete rest[oldId];
      // History carries the old id too: an undo after Save As must not bring it back.
      const copies = new Map<Machine, Machine>([[tab.machine, machine]]);
      const withId = (m: Machine): Machine => {
        const copy = { ...m, id: machine.id };
        copies.set(m, copy);
        return copy;
      };
      rest[machine.id] = {
        ...tab,
        machine,
        clean: machine,
        file,
        past: tab.past.map(withId),
        future: tab.future.map(withId),
      };
      carryResetRuns(copies);
      set({
        tabs: rest,
        order: order.map((x) => (x === oldId ? machine.id : x)),
        active: active === oldId ? machine.id : active,
      });
    },

    setTool: (tool) => set({ tool }),
    setDockTab: (dockTab) => set({ dockTab }),
    setNotice: (notice) => set({ notice }),
    select: (selection) => patchActive((tab) => ({ ...tab, selection })),

    edit(fn, opts) {
      const { active, tabs } = get();
      const tab = active ? tabs[active] : undefined;
      if (!active || !tab) return null;
      const result = fn(tab.machine);
      if (!result.ok) {
        set({ notice: result.error });
        return result;
      }
      if (result.machine === tab.machine) return result;
      const next = moveTo(tab, result.machine);
      const selection =
        opts?.select && result.id ? { kind: opts.select, id: result.id } : next.selection;
      set({
        tabs: {
          ...tabs,
          [active]: {
            ...next,
            selection,
            past: capped(tab.past, tab.machine),
            future: [],
          },
        },
        notice: result.notice ?? null,
      });
      return result;
    },

    beginGesture() {
      const { active, tabs } = get();
      const tab = active ? tabs[active] : undefined;
      set({ gestureStart: tab ? tab.machine : null });
    },

    preview(fn) {
      patchActive((tab) => {
        const result = fn(tab.machine);
        return result.ok ? withMachine(tab, result.machine) : null;
      });
    },

    endGesture() {
      const start = get().gestureStart;
      set({ gestureStart: null });
      if (!start) return;
      patchActive((tab) =>
        tab.machine === start ? null : { ...tab, past: capped(tab.past, start), future: [] },
      );
    },

    cancelGesture() {
      const start = get().gestureStart;
      set({ gestureStart: null });
      if (start) patchActive((tab) => withMachine(tab, start));
    },

    // A notice describes the edit just made; undo and redo make it false, so both clear it.
    undo() {
      patchActive((tab) => {
        const prev = tab.past[tab.past.length - 1];
        if (!prev) return null;
        set({ notice: null });
        return {
          ...moveTo(tab, prev),
          past: tab.past.slice(0, -1),
          future: [tab.machine, ...tab.future],
        };
      });
    },

    redo() {
      patchActive((tab) => {
        const next = tab.future[0];
        if (!next) return null;
        set({ notice: null });
        return {
          ...moveTo(tab, next),
          past: capped(tab.past, tab.machine),
          future: tab.future.slice(1),
        };
      });
    },

    setInput(name, value) {
      patchActive((tab) =>
        name in tab.step.inputs
          ? { ...tab, step: { ...tab.step, inputs: { ...tab.step.inputs, [name]: value } } }
          : null,
      );
    },

    clockEdge() {
      patchActive((tab) => {
        const { step, machine } = tab;
        const result = stepMachine(machine, step.current, step.inputs as InputValues);
        if (!result.ok) return { ...tab, step: { ...step, message: result.reason } };
        const full = [...step.trail, { stateId: result.next, arrowId: result.arrowId }];
        const dropped = Math.max(0, full.length - TRAIL_LIMIT);
        return {
          ...tab,
          step: {
            ...step,
            current: result.next,
            lastArrow: result.arrowId,
            trail: full.slice(dropped),
            firstCycle: step.firstCycle + dropped,
            message: null,
          },
        };
      });
    },

    resetStep() {
      patchActive((tab) => ({
        ...tab,
        step: { ...freshStep(tab.machine), inputs: { ...tab.step.inputs } },
      }));
    },
  };
});

/** The active tab, or null. */
export function activeTab(s: StatesState): MachineTab | null {
  return s.active ? (s.tabs[s.active] ?? null) : null;
}
