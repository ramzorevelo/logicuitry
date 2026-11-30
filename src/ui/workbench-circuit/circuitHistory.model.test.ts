import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Board } from '../../core/model/types';
import { isDirtyAgainst, restoredCleanMark, type CleanMark } from '../document/cleanMark';
import { createCircuitStore, starterBoard } from './circuitStore';

// The model is history positions only: dirty must mean "not at the saved position", as in an
// editor. The real side keeps its own clean mark, as the document hook does.

const SEED = 20261130;

/** Two named pins on separate nets: wiring them raises a label conflict. */
const baseBoard = (): Board => ({
  ...starterBoard(),
  components: [
    { id: 'sw1', kind: 'toggle', pos: { x: 0, y: 0 } },
    { id: 'in1', kind: 'inport', pos: { x: 0, y: 64 }, label: 'A' },
    { id: 'led1', kind: 'led', pos: { x: 160, y: 0 } },
    { id: 'sw2', kind: 'toggle', pos: { x: 0, y: 128 }, label: 'S' },
  ],
  wires: [],
  junctions: [],
});

interface Model {
  pos: number;
  savedPos: number;
  undo: number[];
  redo: number[];
  /** The board's content at each position, as first seen there. */
  content: Map<number, string>;
  powered: boolean;
  next: number;
}
interface Real {
  store: ReturnType<typeof createCircuitStore>;
  clean: CleanMark;
}

const state = (r: Real) => r.store.getState();
const contentOf = (r: Real) => JSON.stringify(state(r).board);

function checkInvariants(m: Model, r: Real): void {
  const s = state(r);
  expect(isDirtyAgainst(s.board, r.clean), 'dirty means away from the saved position').toBe(
    m.pos !== m.savedPos,
  );
  expect(s.canUndo()).toBe(m.undo.length > 0);
  expect(s.canRedo()).toBe(m.redo.length > 0);
  expect(contentOf(r), 'undo and redo give back the same board').toBe(m.content.get(m.pos));
  expect(s.powered).toBe(m.powered);
  expect(s.labelConflict).toBeNull();
}

/** Records a successful edit as a new position. */
function edited(m: Model, r: Real): void {
  m.undo.push(m.pos);
  m.redo = [];
  m.pos = m.next++;
  m.content.set(m.pos, contentOf(r));
}

type Cmd = fc.Command<Model, Real>;

class Place implements Cmd {
  constructor(
    readonly kind: 'and' | 'or' | 'not',
    readonly slot: number,
  ) {}
  check = () => true;
  run(m: Model, r: Real): void {
    state(r).place(this.kind, { x: 320 + 48 * (this.slot % 6), y: 48 * (this.slot % 7) }, 8);
    // The UI refuses a powered placement; the store takes it and powers off, as any rewiring does.
    edited(m, r);
    m.powered = false;
    checkInvariants(m, r);
  }
  toString = () => `place ${this.kind} at slot ${this.slot}`;
}

/** Wires the two named pins, which raises the label conflict, then answers the dialog. */
class WireConflict implements Cmd {
  constructor(readonly answer: 'cancel' | 'keep both' | 'pick A') {}
  check = (m: Readonly<Model>) => !m.powered;
  run(m: Model, r: Real): void {
    const already = state(r).board.wires.some((w) =>
      [w.a, w.b].every((e) => e.kind === 'pin' && (e.component === 'in1' || e.component === 'sw2')),
    );
    const parts = state(r).board.components.map((c) => c.id);
    if (already || !parts.includes('in1') || !parts.includes('sw2')) return;
    const before = state(r).board;
    state(r).addWire(
      { kind: 'pin', component: 'in1', pin: 'y' },
      { kind: 'pin', component: 'sw2', pin: 'y' },
    );
    // Labels already made equal: no dialog, a plain wiring step.
    if (state(r).labelConflict === null) {
      if (state(r).board !== before) edited(m, r);
      checkInvariants(m, r);
      return;
    }
    if (this.answer === 'cancel') {
      state(r).cancelLabelConflict();
      expect(state(r).board, 'a cancelled edit leaves the board as it was').toBe(before);
    } else {
      edited(m, r);
      // The relabel is a step of its own after the wire's; keeping both labels changes nothing.
      state(r).applyLabelConflicts([this.answer === 'pick A' ? 'A' : null]);
      if (this.answer === 'pick A') edited(m, r);
    }
    checkInvariants(m, r);
  }
  toString = () => `wire the named pins, then ${this.answer}`;
}

/** Deletes one part (and its wires); undo must bring it back where it was in the list. */
class Delete implements Cmd {
  constructor(readonly pick: number) {}
  check = () => true;
  run(m: Model, r: Real): void {
    const parts = state(r).board.components;
    if (parts.length === 0) return;
    state(r).deleteSelection(new Set([parts[this.pick % parts.length]!.id]));
    edited(m, r);
    m.powered = false;
    checkInvariants(m, r);
  }
  toString = () => `delete part #${this.pick}`;
}

/** Groups two parts, on a board that has no groups yet as most examples do. */
class Group implements Cmd {
  check = (m: Readonly<Model>) => !m.powered;
  run(m: Model, r: Real): void {
    const parts = state(r).board.components;
    if (parts.length < 2) return;
    state(r).setSelection(new Set([parts[0]!.id, parts[1]!.id]));
    if (state(r).groupSelection() === null) return;
    edited(m, r);
    checkInvariants(m, r);
  }
  toString = () => 'group the first two parts';
}

class Power implements Cmd {
  check = () => true;
  run(m: Model, r: Real): void {
    const before = state(r).board;
    state(r).power();
    m.powered = !m.powered;
    expect(state(r).board, 'power never edits the board').toBe(before);
    checkInvariants(m, r);
  }
  toString = () => 'power';
}

class Step implements Cmd {
  check = (m: Readonly<Model>) => m.powered;
  run(m: Model, r: Real): void {
    const before = state(r).board;
    state(r).gateStep();
    state(r).settle();
    expect(state(r).board, 'stepping never edits the board').toBe(before);
    checkInvariants(m, r);
  }
  toString = () => 'gate step, settle';
}

class Undo implements Cmd {
  check = () => true;
  run(m: Model, r: Real): void {
    state(r).undo();
    const to = m.undo.pop();
    if (to !== undefined) {
      m.redo.push(m.pos);
      m.pos = to;
      // Every edit here changes wiring, so stepping through history powers off.
      m.powered = false;
    }
    checkInvariants(m, r);
  }
  toString = () => 'undo';
}

class Redo implements Cmd {
  check = () => true;
  run(m: Model, r: Real): void {
    state(r).redo();
    const to = m.redo.pop();
    if (to !== undefined) {
      m.undo.push(m.pos);
      m.pos = to;
      m.powered = false;
    }
    checkInvariants(m, r);
  }
  toString = () => 'redo';
}

/** Save and Save As set the same clean mark. */
class Save implements Cmd {
  check = () => true;
  run(m: Model, r: Real): void {
    r.clean = state(r).board;
    m.savedPos = m.pos;
    checkInvariants(m, r);
  }
  toString = () => 'save';
}

class Load implements Cmd {
  check = () => true;
  run(m: Model, r: Real): void {
    state(r).loadBoard(baseBoard());
    r.clean = restoredCleanMark(false, state(r).board);
    m.undo = [];
    m.redo = [];
    m.pos = m.next++;
    m.savedPos = m.pos;
    m.powered = false;
    m.content.set(m.pos, contentOf(r));
    checkInvariants(m, r);
  }
  toString = () => 'load';
}

const commands = [
  fc
    .tuple(fc.constantFrom('and' as const, 'or' as const, 'not' as const), fc.nat(41))
    .map(([kind, slot]) => new Place(kind, slot)),
  fc
    .constantFrom('cancel' as const, 'keep both' as const, 'pick A' as const)
    .map((a) => new WireConflict(a)),
  fc.nat(9).map((n) => new Delete(n)),
  fc.constant(new Group()),
  fc.constant(new Power()),
  fc.constant(new Step()),
  fc.constant(new Undo()),
  fc.constant(new Redo()),
  fc.constant(new Save()),
  fc.constant(new Load()),
];

describe('Circuit history and clean mark, model-based', () => {
  it('keeps dirty, undo, redo and power consistent through any sequence', () => {
    fc.assert(
      fc.property(fc.commands(commands, { maxCommands: 30 }), (cmds) => {
        fc.modelRun(() => {
          const store = createCircuitStore();
          store.getState().loadBoard(baseBoard());
          const board = store.getState().board;
          return {
            model: {
              pos: 0,
              savedPos: 0,
              undo: [],
              redo: [],
              content: new Map([[0, JSON.stringify(board)]]),
              powered: false,
              next: 1,
            },
            real: { store, clean: board },
          };
        }, cmds);
      }),
      // 100 runs missed the redo loss after a cancelled conflict; 1000 take about half a second.
      { seed: SEED, numRuns: 1000 },
    );
  });
});
