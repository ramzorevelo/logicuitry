import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addState, deleteItems, moveState } from '../../core/fsm/edit';
import { trafficLightMachine } from '../../core/fsm/examples';
import type { Machine } from '../../core/fsm/types';
import { TRAIL_LIMIT, activeTab, useStatesStore, type MachineTab } from './statesStore';

// History is modelled as positions, as for the Circuit store; the hand-stepped run is checked by
// rules any run must keep, plus a delete-then-undo round trip that must give the run back.

const SEED = 20261130;

const store = () => useStatesStore.getState();
const tab = (): MachineTab => activeTab(store())!;
/** Save As changes the id and nothing an undo should see. */
const contentOf = (m: Machine) => JSON.stringify({ ...m, id: '' });
const runOf = (t: MachineTab) => ({
  current: t.step.current,
  firstCycle: t.step.firstCycle,
  trail: t.step.trail,
  lastArrow: t.step.lastArrow,
});

interface Model {
  pos: number;
  savedPos: number;
  undo: number[];
  redo: number[];
  content: Map<number, string>;
  next: number;
  saveAs: number;
}
type Real = Record<string, never>;

function checkInvariants(m: Model): void {
  const t = tab();
  expect(store().isDirty(t.machine.id), 'dirty means away from the saved position').toBe(
    m.pos !== m.savedPos,
  );
  expect(t.past.length > 0).toBe(m.undo.length > 0);
  expect(t.future.length > 0).toBe(m.redo.length > 0);
  expect(contentOf(t.machine), 'undo and redo give back the same machine').toBe(
    m.content.get(m.pos),
  );
  const { step, machine } = t;
  const ids = new Set(machine.states.map((s) => s.id));
  expect(step.trail.length).toBeGreaterThan(0);
  expect(step.trail.length).toBeLessThanOrEqual(TRAIL_LIMIT);
  expect(step.trail.at(-1)!.stateId).toBe(step.current);
  for (const entry of step.trail) expect(ids.has(entry.stateId), 'trail state exists').toBe(true);
  if (step.firstCycle > 0)
    expect(step.trail, 'only a full trail drops entries').toHaveLength(TRAIL_LIMIT);
}

function edited(m: Model): void {
  m.undo.push(m.pos);
  m.redo = [];
  m.pos = m.next++;
  m.content.set(m.pos, contentOf(tab().machine));
}

/** Runs a machine edit and records a new position when it changed the machine. */
function runEdit(m: Model, fn: (x: Machine) => ReturnType<typeof addState>): void {
  const before = tab().machine;
  store().edit(fn);
  if (tab().machine !== before) edited(m);
}

type Cmd = fc.Command<Model, Real>;

class ClockEdge implements Cmd {
  check = () => true;
  run(m: Model): void {
    const before = tab().step;
    store().clockEdge();
    const after = tab().step;
    if (after.message === null) {
      expect(after.firstCycle + after.trail.length, 'one accepted edge is one cycle').toBe(
        before.firstCycle + before.trail.length + 1,
      );
    }
    checkInvariants(m);
  }
  toString = () => 'clock edge';
}

class SetInput implements Cmd {
  constructor(
    readonly input: number,
    readonly value: 0 | 1,
  ) {}
  check = () => true;
  run(m: Model): void {
    const inputs = tab().machine.inputs;
    if (inputs.length > 0) store().setInput(inputs[this.input % inputs.length]!, this.value);
    checkInvariants(m);
  }
  toString = () => `input #${this.input} = ${this.value}`;
}

class ResetStep implements Cmd {
  check = () => true;
  run(m: Model): void {
    store().resetStep();
    expect(tab().step.firstCycle).toBe(0);
    expect(tab().step.trail).toHaveLength(1);
    checkInvariants(m);
  }
  toString = () => 'reset run';
}

class AddState implements Cmd {
  constructor(readonly slot: number) {}
  check = () => true;
  run(m: Model): void {
    runEdit(m, (x) => addState(x, 80 * (this.slot % 8), 400 + 80 * this.slot));
    checkInvariants(m);
  }
  toString = () => `add state at slot ${this.slot}`;
}

class MoveState implements Cmd {
  constructor(readonly pick: number) {}
  check = () => true;
  run(m: Model): void {
    const states = tab().machine.states;
    const s = states[this.pick % states.length]!;
    runEdit(m, (x) => moveState(x, s.id, s.x + 16, s.y));
    checkInvariants(m);
  }
  toString = () => `move state #${this.pick}`;
}

class DeleteState implements Cmd {
  constructor(readonly pick: number) {}
  check = () => true;
  run(m: Model): void {
    const states = tab().machine.states;
    const id = states[this.pick % states.length]!.id;
    runEdit(m, (x) => deleteItems(x, [id], []));
    checkInvariants(m);
  }
  toString = () => `delete state #${this.pick}`;
}

/** The 2026-11-29 fixes as one round trip: deleting a state on the run resets it, and undo,
 *  with or without a Save As in between, gives the run back. */
class DeleteOnTrailThenUndo implements Cmd {
  constructor(
    readonly pick: number,
    readonly saveAsBetween: boolean,
  ) {}
  check = () => true;
  run(m: Model): void {
    const t = tab();
    const onTrail = [...new Set(t.step.trail.map((e) => e.stateId))];
    const id = onTrail[this.pick % onTrail.length]!;
    const run = runOf(t);
    const before = t.machine;
    store().edit((x) => deleteItems(x, [id], []));
    if (tab().machine === before) return checkInvariants(m);
    edited(m);
    expect(tab().step.trail, 'deleting a state on the run resets it').toHaveLength(1);
    if (this.saveAsBetween) new SaveAs().run(m);
    store().undo();
    m.redo.push(m.pos);
    m.pos = m.undo.pop()!;
    expect(runOf(tab()), 'undo gives the reset run back').toEqual(run);
    checkInvariants(m);
  }
  toString = () =>
    `delete state #${this.pick} on the run${this.saveAsBetween ? ', Save As' : ''}, undo`;
}

class Undo implements Cmd {
  check = () => true;
  run(m: Model): void {
    store().undo();
    const to = m.undo.pop();
    if (to !== undefined) {
      m.redo.push(m.pos);
      m.pos = to;
    }
    checkInvariants(m);
  }
  toString = () => 'undo';
}

class Redo implements Cmd {
  check = () => true;
  run(m: Model): void {
    store().redo();
    const to = m.redo.pop();
    if (to !== undefined) {
      m.undo.push(m.pos);
      m.pos = to;
    }
    checkInvariants(m);
  }
  toString = () => 'redo';
}

class Save implements Cmd {
  check = () => true;
  run(m: Model): void {
    store().markSaved(tab().machine.id, null);
    m.savedPos = m.pos;
    checkInvariants(m);
  }
  toString = () => 'save';
}

/** Save As mints a new id: the tab moves to it with its history. */
class SaveAs implements Cmd {
  check = () => true;
  run(m: Model): void {
    const t = tab();
    const machine = { ...t.machine, id: `copy-${m.saveAs++}` };
    store().rekey(t.machine.id, machine, null);
    store().markSaved(machine.id, null, machine);
    m.savedPos = m.pos;
    checkInvariants(m);
  }
  toString = () => 'save as';
}

const commands = [
  fc.constant(new ClockEdge()),
  fc.tuple(fc.nat(3), fc.constantFrom(0 as const, 1 as const)).map(([i, v]) => new SetInput(i, v)),
  fc.constant(new ResetStep()),
  fc.nat(9).map((n) => new AddState(n)),
  fc.nat(9).map((n) => new MoveState(n)),
  fc.nat(9).map((n) => new DeleteState(n)),
  fc.tuple(fc.nat(9), fc.boolean()).map(([n, s]) => new DeleteOnTrailThenUndo(n, s)),
  fc.constant(new Undo()),
  fc.constant(new Redo()),
  fc.constant(new Save()),
  fc.constant(new SaveAs()),
];

describe('States store history and run, model-based', () => {
  it('keeps dirty, undo, redo and the hand-stepped run consistent through any sequence', () => {
    fc.assert(
      fc.property(fc.commands(commands, { maxCommands: 60 }), (cmds) => {
        fc.modelRun(() => {
          // A module singleton: reset inside the run, or each run starts from the last one's state.
          useStatesStore.setState({
            tabs: {},
            order: [],
            active: null,
            tool: 'select',
            dockTab: 'step',
            notice: null,
            gestureStart: null,
          });
          store().open(trafficLightMachine(), null);
          return {
            model: {
              pos: 0,
              savedPos: 0,
              undo: [],
              redo: [],
              content: new Map([[0, contentOf(tab().machine)]]),
              next: 1,
              saveAs: 0,
            },
            real: {},
          };
        }, cmds);
      }),
      { seed: SEED, numRuns: 300 },
    );
  });
});
