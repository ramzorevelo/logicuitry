import { describe, expect, it } from 'vitest';
import { History, applyToCircuit, diffCircuits, type ApplyFn, type Command } from './history';
import type { Circuit, Component } from '../../core/model/types';

const comp = (id: string, x = 0): Component => ({ id, kind: 'and', pos: { x, y: 0 } });
const circuit = (components: Component[]): Circuit => ({ components, wires: [], junctions: [] });
const clone = (c: Circuit): Circuit => JSON.parse(JSON.stringify(c)) as Circuit;

describe('history diff + apply', () => {
  it('diffs an add into one picked item and skips unchanged entities', () => {
    const before = circuit([comp('a')]);
    const after = circuit([comp('a'), comp('b')]);
    const cmd = diffCircuits(before, after, 'place');
    expect(cmd.items).toHaveLength(1);
    expect(cmd.items[0]).toMatchObject({ kind: 'component', id: 'b', before: null });
  });

  it('undo reverts an add, redo reapplies it, as one step', () => {
    const state = circuit([comp('a')]);
    const before = clone(state);
    applyToCircuit(state, 'component', 'b', comp('b'));
    const cmd = diffCircuits(before, state, 'place');

    const history = new History();
    history.commit(cmd);
    const apply: ApplyFn = (kind, id, value) =>
      applyToCircuit(state, kind, id, value as Component | null);

    history.undo(apply);
    expect(state.components.map((c) => c.id)).toEqual(['a']);
    history.redo(apply);
    expect(state.components.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('a move (modify) round-trips through undo/redo', () => {
    const state = circuit([comp('a', 0)]);
    const before = clone(state);
    applyToCircuit(state, 'component', 'a', comp('a', 40));
    const history = new History();
    history.commit(diffCircuits(before, state, 'move'));
    const apply: ApplyFn = (kind, id, value) =>
      applyToCircuit(state, kind, id, value as Component | null);
    history.undo(apply);
    expect(state.components[0]!.pos.x).toBe(0);
    history.redo(apply);
    expect(state.components[0]!.pos.x).toBe(40);
  });

  it('committing clears the redo stack', () => {
    const history = new History();
    history.commit({
      label: 'a',
      items: [{ kind: 'component', id: 'x', before: null, after: comp('x') }],
    });
    history.undo(() => {});
    expect(history.canRedo).toBe(true);
    history.commit({
      label: 'b',
      items: [{ kind: 'component', id: 'y', before: null, after: comp('y') }],
    });
    expect(history.canRedo).toBe(false);
  });

  describe('commitOnto', () => {
    const moveCmd = (id: string, from: number, to: number): Command => ({
      label: 'move',
      items: [{ kind: 'component', id, before: comp(id, from), after: comp(id, to) }],
    });

    it('folds into the run while it is the newest step, keeping the first before', () => {
      const history = new History();
      const run = history.commitOnto(moveCmd('a', 0, 8), null);
      expect(history.commitOnto(moveCmd('a', 8, 16), run)).toBe(run);
      expect(history.commitOnto(moveCmd('b', 0, 8), run)).toBe(run);
      expect(run!.items).toEqual([
        { kind: 'component', id: 'a', before: comp('a', 0), after: comp('a', 16) },
        { kind: 'component', id: 'b', before: comp('b', 0), after: comp('b', 8) },
      ]);
      const state = circuit([comp('a', 16), comp('b', 8)]);
      history.undo((kind, id, value) => applyToCircuit(state, kind, id, value));
      expect(state.components.map((c) => c.pos.x)).toEqual([0, 0]);
      expect(history.canUndo).toBe(false);
    });

    it('starts a new step once another step is newer than the run', () => {
      const history = new History();
      const run = history.commitOnto(moveCmd('a', 0, 8), null);
      history.commit(moveCmd('b', 0, 8));
      const next = history.commitOnto(moveCmd('a', 8, 16), run);
      expect(next).not.toBe(run);
      expect(history.newest).toBe(next);
      expect(run!.items[0]!.after).toEqual(comp('a', 8));
    });

    it('drops the run when it comes back to where it started', () => {
      const history = new History();
      const run = history.commitOnto(moveCmd('a', 0, 8), null);
      expect(history.commitOnto(moveCmd('a', 8, 0), run)).toBeNull();
      expect(history.canUndo).toBe(false);
    });

    it('clears redo like a commit', () => {
      const history = new History();
      history.commit(moveCmd('x', 0, 8));
      history.undo(() => {});
      history.commitOnto(moveCmd('a', 0, 8), null);
      expect(history.canRedo).toBe(false);
    });
  });

  it('a cancel drops the undone edit from redo and gives back the steps its commit dropped', () => {
    const history = new History();
    const add = (id: string) =>
      history.commit({
        label: id,
        items: [{ kind: 'component', id, before: null, after: comp(id) }],
      });
    add('x');
    history.undo(() => {});
    add('y');
    expect(history.canRedo).toBe(false);
    history.undo(() => {});
    history.restoreRedoAfterCancel();
    const redone: string[] = [];
    history.redo((_kind, id) => redone.push(id));
    expect(redone).toEqual(['x']);
    expect(history.canRedo).toBe(false);
  });
});
