// Snapshot-diff undo model: every editor action diffs a working copy of the
// board slice it touched into one Command of before/after entity snapshots, and
// undo/redo replay those snapshots through a generic apply callback. No
// per-action inverse logic -- Component/Wire/Junction are flat id-keyed records,
// so a picked item is just {kind, id, before, after}.

import type {
  BoardSequence,
  Challenge,
  Circuit,
  Component,
  Junction,
  StateMachine,
  Wire,
  Group,
} from '../../core/model/types';

export type EntityKind =
  | 'component'
  | 'wire'
  | 'junction'
  | 'group'
  | 'checks'
  | 'sequence'
  | 'challenge'
  | 'stateMachines';

/** The circuit's silenced checks, as one entity so a hide is one undo step. */
export interface HiddenChecksEntity {
  id: typeof HIDDEN_CHECKS_ID;
  keys: string[];
}

export const HIDDEN_CHECKS_ID = 'hiddenChecks';

/** A board's input sequence, as one entity so a cell edit is one undo step. */
export interface SequenceEntity {
  id: typeof SEQUENCE_ID;
  sequence: BoardSequence;
}

export const SEQUENCE_ID = 'sequence';

/** Only a board carries a sequence; a chip's circuit never has one. */
export type SequenceHolder = Circuit & { sequence?: BoardSequence | undefined };

/** A board's challenge, as one entity so Set, Edit and Remove are one undo step each. */
export interface ChallengeEntity {
  id: typeof CHALLENGE_ID;
  challenge: Challenge;
}

export const CHALLENGE_ID = 'challenge';

export type ChallengeHolder = Circuit & { challenge?: Challenge | undefined };

/** A board's state machine records, as one entity: Generate, Update and a rename move them together. */
export interface StateMachinesEntity {
  id: typeof STATE_MACHINES_ID;
  stateMachines: StateMachine[];
}

export const STATE_MACHINES_ID = 'stateMachines';

export type StateMachinesHolder = Circuit & { stateMachines?: StateMachine[] | undefined };

export type Entity =
  | Component
  | Wire
  | Junction
  | Group
  | HiddenChecksEntity
  | SequenceEntity
  | ChallengeEntity
  | StateMachinesEntity;

export interface PickedItem {
  kind: EntityKind;
  id: string;
  before: Entity | null; // null = did not exist (an add)
  after: Entity | null; // null = no longer exists (a delete)
  /** List positions on each side, so an undone delete returns to its place in the draw order. */
  beforeIndex?: number;
  afterIndex?: number;
}

export interface Command {
  label: string;
  items: PickedItem[];
}

/** value === null deletes the entity by id; otherwise upserts it, a new one at `at` when given. */
export type ApplyFn = (kind: EntityKind, id: string, value: Entity | null, at?: number) => void;

function indexById<T extends { id: string }>(list: readonly T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of list) map.set(item.id, item);
  return map;
}

function diffKind(
  kind: EntityKind,
  before: readonly Entity[],
  after: readonly Entity[],
): PickedItem[] {
  const beforeMap = indexById(before);
  const afterMap = indexById(after);
  const beforeAt = new Map(before.map((e, i) => [e.id, i]));
  const afterAt = new Map(after.map((e, i) => [e.id, i]));
  const ids = new Set<string>([...beforeMap.keys(), ...afterMap.keys()]);
  const items: PickedItem[] = [];
  for (const id of ids) {
    const b = beforeMap.get(id) ?? null;
    const a = afterMap.get(id) ?? null;
    // Unchanged entities contribute nothing to the command.
    if (b && a && JSON.stringify(b) === JSON.stringify(a)) continue;
    items.push({
      kind,
      id,
      before: b,
      after: a,
      ...(b ? { beforeIndex: beforeAt.get(id)! } : {}),
      ...(a ? { afterIndex: afterAt.get(id)! } : {}),
    });
  }
  return items;
}

const hiddenChecksOf = (c: Circuit): HiddenChecksEntity[] =>
  c.hiddenChecks?.length ? [{ id: HIDDEN_CHECKS_ID, keys: c.hiddenChecks }] : [];

const sequenceOf = (c: SequenceHolder): SequenceEntity[] =>
  c.sequence ? [{ id: SEQUENCE_ID, sequence: c.sequence }] : [];

const challengeOf = (c: ChallengeHolder): ChallengeEntity[] =>
  c.challenge ? [{ id: CHALLENGE_ID, challenge: c.challenge }] : [];

const stateMachinesOf = (c: StateMachinesHolder): StateMachinesEntity[] =>
  c.stateMachines?.length ? [{ id: STATE_MACHINES_ID, stateMachines: c.stateMachines }] : [];

/** Diff two circuit snapshots into one command's picked-item list. */
export function diffCircuits(before: Circuit, after: Circuit, label: string): Command {
  return {
    label,
    items: [
      ...diffKind('component', before.components, after.components),
      ...diffKind('wire', before.wires, after.wires),
      ...diffKind('junction', before.junctions, after.junctions),
      ...diffKind('group', before.groups ?? [], after.groups ?? []),
      ...diffKind('checks', hiddenChecksOf(before), hiddenChecksOf(after)),
      ...diffKind('sequence', sequenceOf(before), sequenceOf(after)),
      ...diffKind('challenge', challengeOf(before), challengeOf(after)),
      ...diffKind('stateMachines', stateMachinesOf(before), stateMachinesOf(after)),
    ],
  };
}

export class History {
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  /** The redo steps the newest commit dropped, until a cancel of that commit gives them back. */
  private droppedRedo: Command[] = [];

  commit(cmd: Command): void {
    if (cmd.items.length === 0) return; // no-op actions push nothing
    this.undoStack.push(cmd);
    this.dropRedo();
  }

  private dropRedo(): void {
    this.droppedRedo = this.redoStack;
    this.redoStack = [];
  }

  /** Folds `cmd` into `run` when `run` is still the newest step, so a run of
   *  arrow nudges undoes as one; otherwise commits it as a step of its own.
   *  Returns the step now holding the change, or null when nothing is held
   *  (a no-op, or a run that came back to where it started). */
  commitOnto(cmd: Command, run: Command | null): Command | null {
    const top = this.newest;
    if (!run || top !== run) {
      this.commit(cmd);
      return cmd.items.length > 0 ? cmd : null;
    }
    const key = (item: PickedItem) => `${item.kind}:${item.id}`;
    const merged = new Map(top.items.map((item) => [key(item), { ...item }]));
    for (const item of cmd.items) {
      const held = merged.get(key(item));
      if (held) held.after = item.after;
      else merged.set(key(item), { ...item });
    }
    top.items = [...merged.values()].filter(
      (item) => JSON.stringify(item.before) !== JSON.stringify(item.after),
    );
    this.dropRedo();
    if (top.items.length > 0) return top;
    this.undoStack.pop();
    return null;
  }

  get newest(): Command | undefined {
    return this.undoStack[this.undoStack.length - 1];
  }

  /** Undo and redo depths, for the bug report trail. */
  get depths(): string {
    return `${this.undoStack.length}/${this.redoStack.length}`;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(apply: ApplyFn): Command | null {
    const cmd = this.undoStack.pop();
    if (!cmd) return null;
    for (const item of [...cmd.items].reverse())
      apply(item.kind, item.id, item.before, item.beforeIndex);
    this.redoStack.push(cmd);
    return cmd;
  }

  redo(apply: ApplyFn): Command | null {
    const cmd = this.redoStack.pop();
    if (!cmd) return null;
    for (const item of cmd.items) apply(item.kind, item.id, item.after, item.afterIndex);
    this.undoStack.push(cmd);
    return cmd;
  }

  /** After undoing a cancelled edit: that edit is not redoable, and the redo steps its commit
   *  dropped come back, so cancelling a dialog costs no history. */
  restoreRedoAfterCancel(): void {
    this.redoStack = this.droppedRedo;
    this.droppedRedo = [];
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.droppedRedo = [];
  }
}

/** Upsert/delete one picked value into a mutable circuit; the store's apply. */
export function applyToCircuit(
  circuit: Circuit,
  kind: EntityKind,
  id: string,
  value: Entity | null,
  at?: number,
): void {
  if (kind === 'checks') {
    const keys = (value as HiddenChecksEntity | null)?.keys;
    circuit.hiddenChecks = keys?.length ? [...keys] : undefined;
    return;
  }
  if (kind === 'sequence') {
    (circuit as SequenceHolder).sequence = (value as SequenceEntity | null)?.sequence;
    return;
  }
  if (kind === 'challenge') {
    (circuit as ChallengeHolder).challenge = (value as ChallengeEntity | null)?.challenge;
    return;
  }
  if (kind === 'stateMachines') {
    (circuit as StateMachinesHolder).stateMachines = (
      value as StateMachinesEntity | null
    )?.stateMachines;
    return;
  }
  const key: keyof Circuit =
    kind === 'component'
      ? 'components'
      : kind === 'wire'
        ? 'wires'
        : kind === 'junction'
          ? 'junctions'
          : 'groups';
  // `groups` is optional -- absent on every board written before groups
  // existed -- so undoing back past the first group has to materialise it.
  if (key === 'groups' && !circuit.groups) circuit.groups = [];
  const list = circuit[key] as Entity[];
  const idx = list.findIndex((e) => e.id === id);
  if (value === null) {
    if (idx >= 0) list.splice(idx, 1);
    // Undoing the first group must give back a board without the key, as it was saved.
    if (key === 'groups' && list.length === 0)
      (circuit as { groups?: Group[] | undefined }).groups = undefined;
  } else if (idx >= 0) {
    list[idx] = value;
  } else {
    list.splice(Math.min(at ?? list.length, list.length), 0, value);
  }
}
