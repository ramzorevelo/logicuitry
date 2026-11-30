// The breadboard document tab: its own document, history, tools and simulation.
// Not a circuitStore tab, so opening another schematic leaves it open. Every edit
// replaces `doc` with a new object: the netlist and checklist memoise per object.

import { create } from 'zustand';
import { breadboardChecks } from '../../core/breadboard/checks';
import { holeLabel, isSeated, partLeads, sameHole } from '../../core/breadboard/geometry';
import { bbNetlists } from '../../core/breadboard/netlist';
import {
  boardMoveRefusal,
  jumperRefusal,
  leadClash,
  seatRefusal,
} from '../../core/breadboard/placement';
import { buildSimBoard, compileBreadboard, type BbSim } from '../../core/breadboard/sim';
import type {
  BbPart,
  BoardSize,
  Breadboard,
  Hole,
  Jumper,
  JumperColor,
} from '../../core/breadboard/types';
import {
  newBreadboard,
  updateFromSchematic,
  type UpdateReport,
} from '../../core/breadboard/update';
import type { Board, ChipLibrary, Point, TimingSetting } from '../../core/model/types';
import { datasheetDelay, idealDelay } from '../../core/sim/delay';
import { Simulator } from '../../core/sim/kernel';
import { toString } from '../../core/value/busValue';
import type { DocFile } from '../../io/platform';
import type { SignalState } from '../../render/theme';
import {
  boardEmpty,
  boardToAdd,
  defaultJumperColor,
  nextId,
  rotatedPart,
  sameStructure,
  unseated,
  withBoardAt,
} from './breadboardEdit';

export type BbTool = 'select' | 'jumper' | 'place' | 'resistor';
export type BbDockTab = 'nets' | 'checks';
export type BbSelection = { kind: 'part' | 'jumper' | 'board'; id: string } | null;

export const RESISTOR_VALUES = [330, 1000, 10_000] as const;

export const POWER_LOCK_NOTICE = 'Power is on: turn it off to change the wiring';

const HISTORY_LIMIT = 200;

export interface BreadboardState {
  doc: Breadboard | null;
  /** Where Save writes; null until saved or opened from a writable file. */
  file: DocFile | null;
  /** The document as last saved or opened; any other object is unsaved work. */
  clean: Breadboard | null;
  /** The breadboard tab is the one showing. */
  front: boolean;
  past: Breadboard[];
  future: Breadboard[];
  selection: BbSelection;
  tool: BbTool;
  /** The tray part being placed, with its turn; R flips it before it lands. */
  placing: { partId: string; rot: 0 | 180 } | null;
  resistorOhms: number;
  legStart: Hole | null;
  /** Bends of the jumper being drawn, world points. */
  drawBends: Point[];
  powered: boolean;
  /** Switch id to its toggle value: 0 joins the common to leg 1, 1 to leg 3. */
  switches: Record<string, 0 | 1>;
  pressed: Record<string, boolean>;
  /** Bumped whenever a simulated value may have changed. */
  simRev: number;
  signals: boolean;
  /** Session only. */
  lastColor: JumperColor;
  shownNet: string | null;
  dockTab: BbDockTab;
  notice: string | null;
  report: UpdateReport | null;
  /** The open schematic's file name, kept by the document layer for New breadboard. */
  schematicFileName: string | null;
  /** A replace or close held until the unsaved prompt answers. */
  pendingDiscard: { action: string; run: () => void } | null;
  /** The camera, written into the file on save; never an undo step or an edit. */
  view: Breadboard['view'] | null;
}

export interface BreadboardActions {
  isDirty(): boolean;
  /** Adopts a document as a fresh tab: history cleared, power off, in front. */
  adopt(doc: Breadboard, file: DocFile | null, opts?: { dirty?: boolean; front?: boolean }): void;
  markSaved(file: DocFile | null, doc?: Breadboard): void;
  close(): void;
  newFromSchematic(board: Board, lib: ChipLibrary, fileName: string): void;
  setFront(front: boolean): void;
  setNotice(notice: string | null): void;
  setView(view: Breadboard['view']): void;
  setTool(tool: BbTool): void;
  setDockTab(tab: BbDockTab): void;
  setShownNet(name: string | null): void;
  toggleSignals(): void;
  select(sel: BbSelection): void;
  cancel(): void;
  undo(): void;
  redo(): void;
  startPlacing(partId: string): void;
  startResistor(ohms: number): void;
  /** Seats the part being placed, or a moved part; false with a notice when refused. */
  seat(part: BbPart): boolean;
  /** A click on a hole while drawing a jumper or placing a two-leg part. */
  clickHole(hole: Hole): void;
  addBend(p: Point): void;
  rotate(): void;
  deleteSelection(): void;
  returnToTray(id: string): void;
  setJumperBends(id: string, bends: Point[]): boolean;
  moveJumperEnd(id: string, end: 'a' | 'b', hole: Hole): boolean;
  straighten(id: string): void;
  setJumperColor(id: string, color: JumperColor): void;
  setResistorOhms(id: string, ohms: number): void;
  addBoard(size: BoardSize, railGap: boolean): void;
  moveBoard(id: string, at: Point): boolean;
  deleteBoard(id: string): void;
  toggleRailGap(id: string): void;
  setChecksHidden(keys: readonly string[], hidden: boolean): void;
  update(board: Board, lib: ChipLibrary): void;
  closeReport(): void;
  power(): void;
  flip(id: string): void;
  press(id: string, on: boolean): void;
  /** A cancelled press must not leave a button held in the sim. */
  releaseButtons(): void;
  gateStep(): void;
  /** Net value per jumper, for the core line; null when unpowered. */
  jumperSignals(): Map<string, SignalState> | null;
  litLeds(): Set<string>;
  requestDiscard(action: string, run: () => void): void;
  resolveDiscard(go: boolean): void;
}

export type BreadboardStore = BreadboardState & BreadboardActions;

interface LiveSim {
  doc: Breadboard;
  bb: BbSim;
  kernel: Simulator;
}
let live: LiveSim | null = null;

const delayFor = (t: TimingSetting) =>
  t.mode === 'datasheet' ? datasheetDelay(t.datasheet, t.vendor) : idealDelay;

const idle = (): Partial<BreadboardState> => ({
  tool: 'select',
  placing: null,
  legStart: null,
  drawBends: [],
});

function initial(): BreadboardState {
  return {
    doc: null,
    file: null,
    clean: null,
    front: false,
    past: [],
    future: [],
    selection: null,
    tool: 'select',
    placing: null,
    resistorOhms: RESISTOR_VALUES[0],
    legStart: null,
    drawBends: [],
    powered: false,
    switches: {},
    pressed: {},
    simRev: 0,
    signals: true,
    lastColor: 'yellow',
    shownNet: null,
    dockTab: 'nets',
    notice: null,
    report: null,
    schematicFileName: null,
    pendingDiscard: null,
    view: null,
  };
}

const multi = (doc: Breadboard) => doc.boards.length > 1;

/** Drops a selection whose target left the document. */
function keptSelection(doc: Breadboard, sel: BbSelection): BbSelection {
  if (!sel) return null;
  if (sel.kind === 'part') {
    const part = doc.parts.find((p) => p.id === sel.id);
    return part && isSeated(part) ? sel : null;
  }
  if (sel.kind === 'jumper') return doc.jumpers.some((j) => j.id === sel.id) ? sel : null;
  return doc.boards.some((b) => b.id === sel.id) ? sel : null;
}

export const useBreadboardStore = create<BreadboardStore>((set, get) => {
  /** One undo step; a connectivity edit checks `locked()` first. */
  const commit = (next: Breadboard, extra: Partial<BreadboardState> = {}) => {
    const { doc, past } = get();
    if (!doc || next === doc) return;
    if (sameStructure(next, doc)) {
      set({ notice: null, ...extra });
      return;
    }
    set({
      doc: next,
      past: [...past, doc].slice(-HISTORY_LIMIT),
      future: [],
      notice: null,
      ...extra,
    });
  };
  const locked = (): boolean => {
    if (!get().powered) return false;
    set({ notice: POWER_LOCK_NOTICE });
    return true;
  };
  const refuse = (notice: string) => set({ notice });
  const powerOff = () => {
    live = null;
    set((s) => ({ powered: false, notice: null, simRev: s.simRev + 1 }));
  };
  const readNet = (path: string | null): SignalState => {
    if (!live || !path) return 'Z';
    return toString(live.kernel.netValueByPath(path), 1) as SignalState;
  };
  const settle = () => {
    live?.kernel.settle();
    set((s) => ({ simRev: s.simRev + 1 }));
  };

  /** A two-leg part placed from the tray, or a new resistor. */
  const legPart = (s: BreadboardState, legs: [Hole, Hole]): BbPart | null => {
    const doc = s.doc!;
    if (s.tool === 'resistor')
      return {
        id: nextId(
          doc.parts.map((p) => p.id),
          'R',
        ),
        kind: 'resistor',
        ohms: s.resistorOhms,
        legs,
      };
    const part = doc.parts.find((p) => p.id === s.placing?.partId);
    if (!part || part.kind === 'dip' || part.kind === 'switch') return null;
    return { ...part, legs } as BbPart;
  };

  return {
    ...initial(),

    isDirty: () => {
      const { doc, clean } = get();
      return doc !== null && doc !== clean;
    },

    adopt: (doc, file, opts) => {
      live = null;
      set({
        ...initial(),
        signals: get().signals,
        lastColor: get().lastColor,
        schematicFileName: get().schematicFileName,
        doc,
        file,
        clean: opts?.dirty ? null : doc,
        front: opts?.front ?? true,
        simRev: get().simRev + 1,
      });
    },

    markSaved: (file, doc) => set((s) => ({ file, clean: doc ?? s.doc })),

    close: () => {
      live = null;
      set({
        ...initial(),
        signals: get().signals,
        lastColor: get().lastColor,
        schematicFileName: get().schematicFileName,
      });
    },

    newFromSchematic: (board, lib, fileName) => {
      get().adopt(newBreadboard(board, lib, fileName), null, { dirty: true });
    },

    setFront: (front) => {
      if (front && !get().doc) return;
      set({ front });
    },
    setNotice: (notice) => set({ notice }),
    setView: (view) => set({ view }),
    setTool: (tool) => {
      if (tool === 'jumper' && get().tool === 'jumper') return;
      set({ ...idle(), tool, notice: null });
    },
    setDockTab: (dockTab) => set({ dockTab }),
    setShownNet: (shownNet) => set({ shownNet }),
    toggleSignals: () => set((s) => ({ signals: !s.signals })),
    select: (selection) => set({ selection }),

    cancel: () => {
      get().releaseButtons();
      const s = get();
      if (s.legStart || s.placing || s.tool !== 'select') set({ ...idle(), notice: null });
      else set({ selection: null, notice: null, shownNet: null });
    },

    undo: () => {
      const { doc, past, future } = get();
      if (!doc || past.length === 0) return;
      if (get().powered) powerOff();
      const prev = past[past.length - 1]!;
      set({
        doc: prev,
        past: past.slice(0, -1),
        future: [doc, ...future],
        selection: keptSelection(prev, get().selection),
        notice: null,
        ...idle(),
      });
    },

    redo: () => {
      const { doc, past, future } = get();
      if (!doc || future.length === 0) return;
      if (get().powered) powerOff();
      const next = future[0]!;
      set({
        doc: next,
        past: [...past, doc],
        future: future.slice(1),
        selection: keptSelection(next, get().selection),
        notice: null,
        ...idle(),
      });
    },

    startPlacing: (partId) => {
      if (locked()) return;
      const part = get().doc?.parts.find((p) => p.id === partId);
      if (!part || isSeated(part)) return;
      set({ ...idle(), tool: 'place', placing: { partId, rot: 0 }, selection: null, notice: null });
    },

    startResistor: (ohms) => {
      if (locked()) return;
      set({ ...idle(), tool: 'resistor', resistorOhms: ohms, selection: null, notice: null });
    },

    seat: (part) => {
      const doc = get().doc;
      if (!doc || locked()) return false;
      // A drop back on its own seat is no edit, so it must not meet a refusal either.
      const current = doc.parts.find((p) => p.id === part.id);
      if (current && sameStructure(current, part)) {
        set({ ...idle(), selection: { kind: 'part', id: part.id }, notice: null });
        return true;
      }
      const reason = seatRefusal(doc, part);
      if (reason) {
        refuse(reason);
        return false;
      }
      const exists = doc.parts.some((p) => p.id === part.id);
      const parts = exists
        ? doc.parts.map((p) => (p.id === part.id ? part : p))
        : [...doc.parts, part];
      commit({ ...doc, parts }, { ...idle(), selection: { kind: 'part', id: part.id } });
      return true;
    },

    clickHole: (hole) => {
      const s = get();
      const doc = s.doc;
      if (!doc || locked()) return;
      const twoLeg = s.tool === 'resistor' || (s.tool === 'place' && legPart(s, [hole, hole]));
      if (s.tool !== 'jumper' && !twoLeg) return;
      if (!s.legStart) {
        const clash = leadClash(doc, [hole]);
        if (clash) {
          refuse(`${holeLabel(hole, multi(doc))} already holds a lead`);
          return;
        }
        set({ legStart: hole, drawBends: [], notice: null });
        return;
      }
      if (s.tool === 'jumper') {
        const j = { a: s.legStart, b: hole, bends: s.drawBends };
        const reason = jumperRefusal(doc, j);
        if (reason) {
          refuse(reason);
          return;
        }
        const color = defaultJumperColor(doc, [s.legStart, hole], s.lastColor);
        const jumper: Jumper = {
          id: nextId(
            doc.jumpers.map((x) => x.id),
            'J',
          ),
          ...j,
          color,
        };
        commit({ ...doc, jumpers: [...doc.jumpers, jumper] }, { legStart: null, drawBends: [] });
        return;
      }
      if (sameHole(s.legStart, hole)) {
        refuse('Two leads cannot share a hole');
        return;
      }
      const part = legPart(s, [s.legStart, hole]);
      if (part) get().seat(part);
    },

    addBend: (p) => {
      if (get().tool !== 'jumper' || !get().legStart) return;
      set((s) => ({ drawBends: [...s.drawBends, p] }));
    },

    rotate: () => {
      const s = get();
      if (s.placing) {
        set({ placing: { ...s.placing, rot: s.placing.rot === 0 ? 180 : 0 } });
        return;
      }
      const doc = s.doc;
      if (!doc || s.selection?.kind !== 'part') return;
      const part = doc.parts.find((p) => p.id === s.selection!.id);
      if (!part || !isSeated(part) || locked()) return;
      // A turn keeps the same holes, so nothing can newly clash with it.
      const turned = rotatedPart(part);
      commit({ ...doc, parts: doc.parts.map((p) => (p.id === part.id ? turned : p)) });
    },

    deleteSelection: () => {
      const s = get();
      const doc = s.doc;
      if (!doc || !s.selection) return;
      const sel = s.selection;
      if (sel.kind === 'board') {
        get().deleteBoard(sel.id);
        return;
      }
      if (locked()) return;
      if (sel.kind === 'jumper') {
        commit(
          { ...doc, jumpers: doc.jumpers.filter((j) => j.id !== sel.id) },
          { selection: null },
        );
        return;
      }
      const part = doc.parts.find((p) => p.id === sel.id);
      if (!part) return;
      if (part.kind === 'resistor') {
        commit({ ...doc, parts: doc.parts.filter((p) => p.id !== sel.id) }, { selection: null });
        return;
      }
      get().returnToTray(part.id);
    },

    returnToTray: (id) => {
      const doc = get().doc;
      if (!doc || locked()) return;
      commit(
        { ...doc, parts: doc.parts.map((p) => (p.id === id ? unseated(p) : p)) },
        { selection: null },
      );
    },

    setJumperBends: (id, bends) => {
      const doc = get().doc;
      const j = doc?.jumpers.find((x) => x.id === id);
      if (!doc || !j) return false;
      const reason = jumperRefusal(doc, { ...j, bends }, id);
      if (reason) {
        refuse(`Put back: ${reason}`);
        return false;
      }
      commit({ ...doc, jumpers: doc.jumpers.map((x) => (x.id === id ? { ...x, bends } : x)) });
      return true;
    },

    moveJumperEnd: (id, end, hole) => {
      const doc = get().doc;
      const j = doc?.jumpers.find((x) => x.id === id);
      if (!doc || !j || locked()) return false;
      const moved = { ...j, [end]: hole };
      const reason = jumperRefusal(doc, moved, id);
      if (reason) {
        refuse(`Put back: ${reason}`);
        return false;
      }
      commit({ ...doc, jumpers: doc.jumpers.map((x) => (x.id === id ? moved : x)) });
      return true;
    },

    straighten: (id) => {
      get().setJumperBends(id, []);
    },

    setJumperColor: (id, color) => {
      const doc = get().doc;
      if (!doc) return;
      if (doc.jumpers.find((j) => j.id === id)?.color === color) {
        set({ lastColor: color });
        return;
      }
      commit(
        { ...doc, jumpers: doc.jumpers.map((j) => (j.id === id ? { ...j, color } : j)) },
        { lastColor: color },
      );
    },

    setResistorOhms: (id, ohms) => {
      const doc = get().doc;
      const part = doc?.parts.find((p) => p.id === id);
      if (!doc || part?.kind !== 'resistor' || part.ohms === ohms) return;
      commit({
        ...doc,
        parts: doc.parts.map((p) => (p.id === id && p.kind === 'resistor' ? { ...p, ohms } : p)),
      });
    },

    addBoard: (size, railGap) => {
      const doc = get().doc;
      if (!doc || locked()) return;
      const board = boardToAdd(doc.boards, size, railGap);
      commit(
        { ...doc, boards: [...doc.boards, board] },
        { selection: { kind: 'board', id: board.id } },
      );
    },

    moveBoard: (id, at) => {
      const doc = get().doc;
      if (!doc || locked()) return false;
      const reason = boardMoveRefusal(doc, id, at);
      if (reason) {
        refuse(`Put back: ${reason}`);
        return false;
      }
      commit(withBoardAt(doc, id, at));
      return true;
    },

    deleteBoard: (id) => {
      const doc = get().doc;
      if (!doc || locked()) return;
      if (doc.boards.length === 1) {
        refuse('A breadboard keeps at least one board');
        return;
      }
      if (!boardEmpty(doc, id)) {
        refuse(`Clear ${id} first: a board must be empty to delete`);
        return;
      }
      commit({ ...doc, boards: doc.boards.filter((b) => b.id !== id) }, { selection: null });
    },

    toggleRailGap: (id) => {
      const doc = get().doc;
      const board = doc?.boards.find((b) => b.id === id);
      if (!doc || !board || board.size !== 'full' || locked()) return;
      commit({
        ...doc,
        boards: doc.boards.map((b) => (b.id === id ? { ...b, railGap: !b.railGap } : b)),
      });
    },

    setChecksHidden: (keys, hidden) => {
      const doc = get().doc;
      if (!doc) return;
      const now = new Set(doc.hiddenChecks ?? []);
      for (const k of keys) {
        if (hidden) now.add(k);
        else now.delete(k);
      }
      // Pruned to rows that still exist, so a stale key never hides a later row by accident.
      const live = new Set(breadboardChecks(doc).shown.flatMap((r) => r.keys));
      for (const r of breadboardChecks(doc).hidden) for (const k of r.keys) live.add(k);
      const hiddenChecks = [...now].filter((k) => live.has(k)).sort();
      commit({ ...doc, hiddenChecks });
    },

    update: (board, lib) => {
      const doc = get().doc;
      if (!doc || locked()) return;
      const result = updateFromSchematic(doc, board, lib);
      if (!result.ok) {
        refuse(
          `This breadboard was built from ${doc.source.file} (board ${doc.source.boardId}): open that schematic to update it`,
        );
        return;
      }
      commit(result.doc, {
        report: result.report,
        selection: keptSelection(result.doc, get().selection),
        ...idle(),
      });
    },

    closeReport: () => set({ report: null }),

    power: () => {
      const s = get();
      if (!s.doc) return;
      if (s.powered) {
        powerOff();
        return;
      }
      try {
        const bb = buildSimBoard(s.doc);
        const kernel = new Simulator(compileBreadboard(bb), delayFor(s.doc.timing));
        kernel.powerOn();
        for (const [id, path] of bb.sources) {
          const part = s.doc.parts.find((p) => p.id === id);
          if (part?.kind === 'switch') kernel.setToggleValue(path, s.switches[id] ?? 0);
          else if (part?.kind === 'button') kernel.setButtonPressed(path, s.pressed[id] ?? false);
        }
        kernel.settle();
        live = { doc: s.doc, bb, kernel };
        set({ ...idle(), powered: true, notice: null, simRev: s.simRev + 1 });
      } catch (e) {
        live = null;
        refuse(`Power: ${(e as Error).message}`);
      }
    },

    flip: (id) => {
      const value = get().switches[id] === 1 ? 0 : 1;
      set((s) => ({ switches: { ...s.switches, [id]: value } }));
      const path = live?.bb.sources.get(id);
      if (live && path) {
        live.kernel.setToggleValue(path, value);
        settle();
      } else set((s) => ({ simRev: s.simRev + 1 }));
    },

    press: (id, on) => {
      if ((get().pressed[id] ?? false) === on) return;
      set((s) => ({ pressed: { ...s.pressed, [id]: on } }));
      const path = live?.bb.sources.get(id);
      if (live && path) {
        live.kernel.setButtonPressed(path, on);
        settle();
      } else set((s) => ({ simRev: s.simRev + 1 }));
    },

    releaseButtons: () => {
      for (const [id, on] of Object.entries(get().pressed)) if (on) get().press(id, false);
    },

    gateStep: () => {
      if (!live) return;
      live.kernel.gateStep();
      set((s) => ({ simRev: s.simRev + 1 }));
    },

    jumperSignals: () => {
      if (!live || !get().powered) return null;
      const { doc, bb } = live;
      const nl = bbNetlists(doc).checklist;
      const out = new Map<string, SignalState>();
      for (const j of doc.jumpers) {
        const net = nl.netOf(j.a);
        out.set(j.id, readNet(net === undefined ? null : (bb.netPaths[net] ?? null)));
      }
      return out;
    },

    litLeds: () => {
      const out = new Set<string>();
      if (!live || !get().powered) return out;
      for (const [id, legs] of live.bb.leds)
        if (readNet(legs.anode) === '1' && readNet(legs.cathode) === '0') out.add(id);
      return out;
    },

    requestDiscard: (action, run) => {
      if (!get().isDirty()) run();
      else set({ pendingDiscard: { action, run } });
    },

    resolveDiscard: (go) => {
      const pending = get().pendingDiscard;
      set({ pendingDiscard: null });
      if (go) pending?.run();
    },
  };
});

/** The checks a part row selects: the first part or jumper id a row names. */
export function selectionFor(doc: Breadboard, ids: readonly string[]): BbSelection {
  for (const id of ids) {
    const part = doc.parts.find((p) => p.id === id);
    if (part && partLeads(part).length > 0) return { kind: 'part', id };
    if (doc.jumpers.some((j) => j.id === id)) return { kind: 'jumper', id };
  }
  return null;
}
