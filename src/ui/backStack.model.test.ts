import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createBackStack, type BackStack, type HistoryPort } from './backStack';

// Random sequences of opening, closing and Back against a fake Chrome history. The model is only
// the list of open layers and how each one closed; the history is checked against it whenever no
// traversal is in flight.

const SEED = 20261130;

/** Chrome-like session history: `go` lands later, when `deliver` runs, and a second `go` asked for
 *  before then would be folded into the first, so the fake counts it as a fault. */
class FakeHistory implements HistoryPort {
  entries: unknown[];
  index: number;
  pending: number | null = null;
  faults: string[] = [];

  constructor(entries: unknown[]) {
    this.entries = entries;
    this.index = entries.length - 1;
  }

  pushState(data: unknown): void {
    if (this.pending !== null) this.faults.push('push while a traversal is in flight');
    this.entries = [...this.entries.slice(0, this.index + 1), data];
    this.index++;
  }

  go(delta: number): void {
    if (this.pending !== null) this.faults.push('second traversal folded into the first');
    else this.pending = delta;
  }

  get state(): unknown {
    return this.entries[this.index];
  }

  /** Lands the traversal in flight, if any; false when there was none. */
  deliver(stack: BackStack): boolean {
    if (this.pending === null) return false;
    const delta = this.pending;
    this.pending = null;
    const next = Math.max(0, Math.min(this.entries.length - 1, this.index + delta));
    if (next !== this.index) {
      this.index = next;
      stack.onPop();
    }
    return true;
  }

  back(stack: BackStack): void {
    if (this.index === 0) return;
    this.index--;
    stack.onPop();
  }
}

type ClosedBy = 'back' | 'other';
interface Model {
  open: number[];
  closed: Map<number, ClosedBy>;
  next: number;
}
interface Real {
  stack: BackStack;
  history: FakeHistory;
  release: Map<number, () => void>;
  closeCalls: Map<number, number>;
}

const layerDepth = (state: unknown): number => {
  const entry = state as { lcirLayer?: boolean; depth?: number } | null;
  return entry?.lcirLayer ? (entry.depth ?? 0) : 0;
};

function checkInvariants(m: Model, r: Real): void {
  expect(r.history.faults).toEqual([]);
  expect(r.stack.depth).toBe(m.open.length);
  for (const id of m.open) expect(r.closeCalls.get(id) ?? 0).toBe(0);
  for (const [id, by] of m.closed) expect(r.closeCalls.get(id) ?? 0).toBe(by === 'back' ? 1 : 0);
  if (r.history.pending === null) expect(layerDepth(r.history.state)).toBe(m.open.length);
}

type Cmd = fc.Command<Model, Real>;

class Open implements Cmd {
  check = () => true;
  run(m: Model, r: Real): void {
    const id = m.next++;
    r.release.set(
      id,
      r.stack.open(() => r.closeCalls.set(id, (r.closeCalls.get(id) ?? 0) + 1)),
    );
    m.open.push(id);
    checkInvariants(m, r);
  }
  toString = () => 'open';
}

/** A layer closed by its own button or Esc, not by Back. */
class CloseOther implements Cmd {
  constructor(readonly pick: number) {}
  check = (m: Readonly<Model>) => m.open.length > 0;
  run(m: Model, r: Real): void {
    const id = m.open[this.pick % m.open.length]!;
    r.release.get(id)!();
    m.open.splice(m.open.indexOf(id), 1);
    m.closed.set(id, 'other');
    checkInvariants(m, r);
  }
  toString = () => `close #${this.pick} by other means`;
}

/** Two layers closing in one task, as a dialog that closes its menu with it. */
class CloseTopTwo implements Cmd {
  check = (m: Readonly<Model>) => m.open.length >= 2;
  run(m: Model, r: Real): void {
    for (const id of m.open.splice(-2).reverse()) {
      r.release.get(id)!();
      m.closed.set(id, 'other');
    }
    checkInvariants(m, r);
  }
  toString = () => 'close the top two at once';
}

class Deliver implements Cmd {
  check = () => true;
  run(m: Model, r: Real): void {
    r.history.deliver(r.stack);
    checkInvariants(m, r);
  }
  toString = () => 'deliver traversal';
}

/** The user's Back, only once the history has settled: with layers open it closes the top one. */
class Back implements Cmd {
  check = (m: Readonly<Model>) => m.open.length > 0;
  run(m: Model, r: Real): void {
    while (r.history.deliver(r.stack));
    r.history.back(r.stack);
    const id = m.open.pop()!;
    m.closed.set(id, 'back');
    // The closed layer's effect cleanup releases it after Back already took its entry.
    r.release.get(id)!();
    while (r.history.deliver(r.stack));
    checkInvariants(m, r);
  }
  toString = () => 'Back';
}

const commands = [
  fc.constant(new Open()),
  fc.nat(7).map((n) => new CloseOther(n)),
  fc.constant(new CloseTopTwo()),
  fc.constant(new Deliver()),
  fc.constant(new Back()),
];

describe('Back stack, model-based', () => {
  it('keeps one entry per open layer through any order of opens, closes and Back', () => {
    fc.assert(
      fc.property(fc.nat(2), fc.commands(commands, { maxCommands: 40 }), (stale, cmds) => {
        // Entries a reload left behind with layers open: dropStale must clear them first.
        const entries: unknown[] = [null];
        for (let d = 1; d <= stale; d++) entries.push({ lcirLayer: true, depth: d });
        const history = new FakeHistory(entries);
        const stack = createBackStack(history);
        stack.dropStale();
        fc.modelRun(
          () => ({
            model: { open: [], closed: new Map(), next: 0 },
            real: { stack, history, release: new Map(), closeCalls: new Map() },
          }),
          cmds,
        );
        while (history.deliver(stack));
        expect(history.faults).toEqual([]);
        expect(layerDepth(history.state)).toBe(stack.depth);
      }),
      { seed: SEED },
    );
  });
});
