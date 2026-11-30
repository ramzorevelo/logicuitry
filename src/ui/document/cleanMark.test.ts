import { beforeEach, describe, expect, it } from 'vitest';
import { starterBoard, useCircuitStore } from '../workbench-circuit/circuitStore';
import { isDirtyAgainst, restoredCleanMark } from './cleanMark';

const board = () => useCircuitStore.getState().board;

describe('restoredCleanMark', () => {
  beforeEach(() => useCircuitStore.getState().loadBoard(starterBoard()));

  it('keeps a restored dirty board dirty after the load', () => {
    useCircuitStore.getState().loadBoard(starterBoard());
    const clean = restoredCleanMark(true, board());
    expect(isDirtyAgainst(board(), clean)).toBe(true);
    useCircuitStore.getState().undo();
    expect(isDirtyAgainst(board(), clean)).toBe(true);
  });

  it('marks a restored clean board clean until the next edit', () => {
    useCircuitStore.getState().loadBoard(starterBoard());
    const clean = restoredCleanMark(false, board());
    expect(isDirtyAgainst(board(), clean)).toBe(false);
    useCircuitStore.getState().place('and', { x: 400, y: 200 }, 8);
    expect(isDirtyAgainst(board(), clean)).toBe(true);
  });
});

describe('dirty against the saved board', () => {
  beforeEach(() => useCircuitStore.getState().loadBoard(starterBoard()));

  it('stays clean through powering and running, which only bump rev', () => {
    const clean = board();
    const s = useCircuitStore.getState();
    s.power();
    s.toggleRun();
    s.pump(100_000);
    s.toggleRun();
    s.power();
    expect(useCircuitStore.getState().rev).toBeGreaterThan(0);
    expect(isDirtyAgainst(board(), clean)).toBe(false);
  });

  it('counts edits in an open chip tab, which replacing the board would close', () => {
    const s = useCircuitStore.getState();
    expect(s.hasTabEdits()).toBe(false);
    const def = {
      format: 'lcir.chip' as const,
      formatVersion: 8 as const,
      id: 'mine',
      name: 'mine',
      version: 1,
      pins: [],
      components: [],
      wires: [],
      junctions: [],
    };
    s.commitNewChip(def);
    s.openDefTab('mine', 'mine/', 'mine');
    useCircuitStore.getState().place('not', { x: 200, y: 200 }, 8);
    expect(useCircuitStore.getState().hasTabEdits()).toBe(true);
  });

  it('is clean again when undo returns to the saved board', () => {
    const clean = board();
    const s = useCircuitStore.getState();
    s.setSelection(new Set(['sw1']));
    s.nudgeSelection(8, 0);
    expect(isDirtyAgainst(board(), clean)).toBe(true);
    s.undo();
    expect(isDirtyAgainst(board(), clean)).toBe(false);
    s.redo();
    expect(isDirtyAgainst(board(), clean)).toBe(true);
    s.undo();
    expect(isDirtyAgainst(board(), clean)).toBe(false);
  });

  it('is clean again after undoing a delete, which puts the part back where it was', () => {
    const clean = board();
    const order = clean.components.map((c) => c.id);
    useCircuitStore.getState().deleteSelection(new Set([order[0]!]));
    useCircuitStore.getState().undo();
    expect(board().components.map((c) => c.id)).toEqual(order);
    expect(isDirtyAgainst(board(), clean)).toBe(false);
  });

  it('is clean again after undoing the first group of a board that had none', () => {
    const clean = board();
    expect(clean.groups).toBeUndefined();
    const s = useCircuitStore.getState();
    s.setSelection(new Set(['sw1', 'sw2']));
    expect(s.groupSelection()).not.toBeNull();
    s.undo();
    expect(isDirtyAgainst(board(), clean)).toBe(false);
  });

  it('is dirty when undo leaves a board saved after an edit', () => {
    const s = useCircuitStore.getState();
    s.setSelection(new Set(['sw1']));
    s.nudgeSelection(8, 0);
    const saved = board();
    s.undo();
    expect(isDirtyAgainst(board(), saved)).toBe(true);
    s.redo();
    expect(isDirtyAgainst(board(), saved)).toBe(false);
  });

  it('turns dirty on a timing switch, which the file saves', () => {
    const clean = board();
    useCircuitStore.getState().setTiming({ mode: 'datasheet' });
    expect(isDirtyAgainst(board(), clean)).toBe(true);
  });

  it('turns dirty on a run speed change, which the file saves', () => {
    const clean = board();
    useCircuitStore.getState().setRunSpeed(100_000_000);
    expect(isDirtyAgainst(board(), clean)).toBe(true);
  });
});
