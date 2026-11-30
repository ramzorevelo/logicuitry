import { componentPaths } from './compile';
import type { Circuit, Group, StateMachine } from './types';

export const MAX_STATE_BITS = 8;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** First reason a state machine record cannot be used, or undefined. Tolerant of any JSON. */
export function stateMachineProblem(raw: unknown): string | undefined {
  if (!isRecord(raw)) return 'not an object';
  const { id, name, bits, states } = raw;
  if (typeof id !== 'string' || !id) return 'missing id';
  if (typeof name !== 'string') return 'missing name';
  if (!Array.isArray(bits) || bits.length < 1 || bits.length > MAX_STATE_BITS)
    return `needs 1 to ${MAX_STATE_BITS} bits`;
  if (!bits.every((b) => typeof b === 'string' && b)) return 'a bit path is not text';
  if (!Array.isArray(states)) return 'missing states';
  const names = new Set<string>();
  const codes = new Set<number>();
  for (const s of states) {
    if (!isRecord(s) || typeof s['name'] !== 'string' || !s['name']) return 'a state has no name';
    const code = s['code'];
    if (typeof code !== 'number' || !Number.isInteger(code) || code < 0)
      return `state ${s['name']} has a bad code`;
    if (code >= 2 ** bits.length) return `state ${s['name']} code does not fit ${bits.length} bits`;
    if (names.has(s['name'])) return `duplicate state name ${s['name']}`;
    if (codes.has(code)) return `duplicate state code ${code}`;
    names.add(s['name']);
    codes.add(code);
  }
  return undefined;
}

/**
 * Keeps the usable machines of a loaded board. A bad machine is dropped, and a bad `reset`
 * alone is removed, so a hand-edited record never makes the board unloadable.
 */
export function sanitizeStateMachines(raw: unknown): StateMachine[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const kept: StateMachine[] = [];
  for (const m of raw) {
    if (stateMachineProblem(m) !== undefined) continue;
    const machine = m as StateMachine;
    if (seen.has(machine.id)) continue;
    seen.add(machine.id);
    // Rebuilt field by field: an unknown key would fail the strict schema.
    const clean: StateMachine = {
      id: machine.id,
      name: machine.name,
      bits: [...machine.bits],
      states: machine.states.map((s) => ({ name: s.name, code: s.code })),
    };
    if (typeof machine.reset === 'string' && clean.states.some((s) => s.name === machine.reset))
      clean.reset = machine.reset;
    kept.push(clean);
  }
  return kept.length ? kept : undefined;
}

function groupsWithParts(c: Circuit): Group[] {
  const used = new Set(c.components.map((x) => x.group));
  return (c.groups ?? []).filter((g) => used.has(g.id));
}

/**
 * Keeps records in step with a board edit. A bit follows its part when the part's path changes
 * (a group rename, a relabel, a move into or out of a group); a generated group that is emptied
 * or removed takes its own record; a group rename renames the group's own record.
 */
export function reconcileStateMachines(
  records: readonly StateMachine[] | undefined,
  before: Circuit,
  after: Circuit,
): StateMachine[] | undefined {
  if (!records?.length) return records ? [...records] : undefined;
  const oldPaths = componentPaths(before, 'main/');
  const newPaths = componentPaths(after, 'main/');
  const moved = new Map<string, string>();
  for (const [id, from] of oldPaths) {
    const to = newPaths.get(id);
    if (to !== undefined && to !== from) moved.set(from, to);
  }
  const was = groupsWithParts(before);
  const now = new Map(groupsWithParts(after).map((g) => [g.id, g]));
  const gone = new Set(was.filter((g) => g.fsm && !now.has(g.id)).map((g) => g.id));
  const renamed = new Map(
    was.flatMap((g) => {
      const next = now.get(g.id);
      return next && next.name !== g.name ? [[g.id, { from: g.name, to: next.name }] as const] : [];
    }),
  );
  if (moved.size === 0 && gone.size === 0 && renamed.size === 0) return [...records];

  // `part`, `part.pin`, either with a `[lane]`: the part's own path is what moves.
  const follow = (bit: string): string => {
    const lane = /\[\d+\]$/.exec(bit)?.[0] ?? '';
    const base = bit.slice(0, bit.length - lane.length);
    const whole = moved.get(base);
    if (whole !== undefined) return whole + lane;
    const dot = base.lastIndexOf('.');
    const part = dot > base.lastIndexOf('/') ? moved.get(base.slice(0, dot)) : undefined;
    return part === undefined ? bit : part + base.slice(dot) + lane;
  };
  const kept = records
    .filter((r) => !gone.has(r.id))
    .map((r) => {
      const bits = r.bits.map(follow);
      const own = renamed.get(r.id);
      const name = own && r.name === own.from ? own.to : r.name;
      const changed = name !== r.name || bits.some((b, i) => b !== r.bits[i]);
      return changed ? { ...r, name, bits } : r;
    });
  return kept.length ? kept : undefined;
}
