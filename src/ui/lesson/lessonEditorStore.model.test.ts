import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Lesson } from '../../core/model/types';
import { EXAMPLES } from '../../examples';
import { BUILTIN_LESSONS } from '../../examples/lessons';
import { useCircuitStore } from '../workbench-circuit/circuitStore';
import { lessonDirty, useLessonEditorStore } from './lessonEditorStore';
import { useLessonStore } from './lessonStore';

// History as positions, as for the other stores, plus the format v6 rule every edit must keep:
// a predict step is always followed by its answer, and an answer only ever follows a predict.

const SEED = 20261130;

const ed = () => useLessonEditorStore.getState();
const alu = EXAMPLES.find((e) => e.id === 'four-operation-alu')!;
const flags = BUILTIN_LESSONS.find((l) => l.id === 'alu-flags')!;
const contentOf = (l: Lesson) => JSON.stringify(l);

interface Model {
  pos: number;
  savedPos: number;
  undo: number[];
  redo: number[];
  content: Map<number, string>;
  next: number;
}
type Real = Record<string, never>;

function checkInvariants(m: Model): void {
  const s = ed();
  const steps = s.draft!.steps;
  expect(lessonDirty(s), 'dirty means away from the saved position').toBe(m.pos !== m.savedPos);
  expect(s.past.length > 0).toBe(m.undo.length > 0);
  expect(s.future.length > 0).toBe(m.redo.length > 0);
  expect(contentOf(s.draft!), 'undo and redo give back the same lesson').toBe(m.content.get(m.pos));
  expect(steps.length).toBeGreaterThan(0);
  expect(s.sel).toBeGreaterThanOrEqual(0);
  expect(s.sel).toBeLessThan(steps.length);
  steps.forEach((step, i) => {
    if (step.kind === 'predict')
      expect(steps[i + 1]?.kind, `answer after predict ${i}`).toBe('answer');
    if (step.kind === 'answer')
      expect(steps[i - 1]?.kind, `predict before answer ${i}`).toBe('predict');
  });
}

/** Runs an editor action and records a new position when it changed the lesson. */
function act(m: Model, fn: () => void): void {
  const before = ed().draft;
  fn();
  if (ed().draft !== before) {
    m.undo.push(m.pos);
    m.redo = [];
    m.pos = m.next++;
    m.content.set(m.pos, contentOf(ed().draft!));
  }
  checkInvariants(m);
}

const pickOf = (n: number) => n % ed().draft!.steps.length;

type Cmd = fc.Command<Model, Real>;

class Select implements Cmd {
  constructor(readonly pick: number) {}
  check = () => true;
  run(m: Model): void {
    act(m, () => ed().select(pickOf(this.pick)));
  }
  toString = () => `select #${this.pick}`;
}

class AddStep implements Cmd {
  constructor(readonly kind: 'narrate' | 'predict') {}
  check = () => true;
  run(m: Model): void {
    act(m, () => ed().addStep(this.kind));
  }
  toString = () => `add ${this.kind}`;
}

class DeleteStep implements Cmd {
  constructor(readonly pick: number) {}
  check = () => true;
  run(m: Model): void {
    act(m, () => ed().deleteStep(pickOf(this.pick)));
  }
  toString = () => `delete #${this.pick}`;
}

class DuplicateStep implements Cmd {
  constructor(readonly pick: number) {}
  check = () => true;
  run(m: Model): void {
    act(m, () => ed().duplicateStep(pickOf(this.pick)));
  }
  toString = () => `duplicate #${this.pick}`;
}

class MoveStep implements Cmd {
  constructor(
    readonly pick: number,
    readonly to: number,
  ) {}
  check = () => true;
  run(m: Model): void {
    act(m, () => ed().moveStep(pickOf(this.pick), this.to % (ed().draft!.steps.length + 1)));
  }
  toString = () => `move #${this.pick} to ${this.to}`;
}

class MoveUnit implements Cmd {
  constructor(
    readonly pick: number,
    readonly dir: -1 | 1,
  ) {}
  check = () => true;
  run(m: Model): void {
    act(m, () => ed().moveUnit(pickOf(this.pick), this.dir));
  }
  toString = () => `move unit #${this.pick} ${this.dir < 0 ? 'up' : 'down'}`;
}

class SetKind implements Cmd {
  constructor(readonly kind: 'narrate' | 'predict') {}
  check = () => true;
  run(m: Model): void {
    act(m, () => ed().setKind(this.kind));
  }
  toString = () => `selected step becomes ${this.kind}`;
}

class Undo implements Cmd {
  check = () => true;
  run(m: Model): void {
    ed().undo();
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
    ed().redo();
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
    ed().markSaved(ed().draft!);
    m.savedPos = m.pos;
    checkInvariants(m);
  }
  toString = () => 'save';
}

const commands = [
  fc.nat(15).map((n) => new Select(n)),
  fc.constantFrom('narrate' as const, 'predict' as const).map((k) => new AddStep(k)),
  fc.nat(15).map((n) => new DeleteStep(n)),
  fc.nat(15).map((n) => new DuplicateStep(n)),
  fc.tuple(fc.nat(15), fc.nat(16)).map(([n, to]) => new MoveStep(n, to)),
  fc
    .tuple(fc.nat(15), fc.constantFrom(-1 as const, 1 as const))
    .map(([n, d]) => new MoveUnit(n, d)),
  fc.constantFrom('narrate' as const, 'predict' as const).map((k) => new SetKind(k)),
  fc.constant(new Undo()),
  fc.constant(new Redo()),
  fc.constant(new Save()),
];

describe('Lesson editor history and step structure, model-based', () => {
  it('keeps dirty, undo, redo and predict/answer pairs consistent through any sequence', () => {
    fc.assert(
      fc.property(fc.commands(commands, { maxCommands: 30 }), (cmds) => {
        fc.modelRun(() => {
          // Module singletons: reset inside the run, not in beforeEach, which runs once per test.
          ed().close();
          useLessonStore.getState().close();
          if (alu.chips?.length)
            useCircuitStore.getState().loadChipDefs(structuredClone(alu.chips));
          useCircuitStore.getState().loadBoard(structuredClone(alu.board));
          ed().open(structuredClone(flags), 'alu-flags.lcirl');
          const lesson = ed().draft!;
          return {
            model: {
              pos: 0,
              savedPos: 0,
              undo: [],
              redo: [],
              content: new Map([[0, contentOf(lesson)]]),
              next: 1,
            },
            real: {},
          };
        }, cmds);
      }),
      { seed: SEED },
    );
  });
});
