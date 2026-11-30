// State codes per encoding. Binary and Gray follow state order; one-hot gives state i bit i.

import type { Machine } from './types';

export type Encoded =
  | { ok: true; bits: string[]; codes: Map<string, string> }
  | { ok: false; errors: string[] };

/** Flip-flops a dense encoding needs; a lone state still gets one, so a board has a register. */
export function denseWidth(states: number): number {
  return Math.max(1, Math.ceil(Math.log2(states)));
}

/** Most bits a custom code may have: one flip-flop per state is already one-hot. */
export const MAX_CODE_WIDTH = 16;

const pad = (n: number, width: number): string => n.toString(2).padStart(width, '0');

/** `Q<k-1>..Q0`, MSB first. */
export function stateBitNames(width: number): string[] {
  return Array.from({ length: width }, (_, i) => `Q${width - 1 - i}`);
}

export function encodeStates(m: Machine): Encoded {
  const n = m.states.length;
  const kind = m.encoding.kind;
  if (kind === 'onehot') {
    const codes = new Map(m.states.map((s, i) => [s.id, pad(1 << i, n)]));
    return { ok: true, bits: stateBitNames(n), codes };
  }
  if (kind === 'binary' || kind === 'gray') {
    const width = denseWidth(n);
    const codes = new Map(
      m.states.map((s, i) => [s.id, pad(kind === 'gray' ? i ^ (i >> 1) : i, width)]),
    );
    return { ok: true, bits: stateBitNames(width), codes };
  }
  return customCodes(m);
}

function customCodes(m: Machine): Encoded {
  const given = m.encoding.codes ?? {};
  const errors: string[] = [];
  const codes = new Map<string, string>();
  for (const s of m.states) {
    const code = given[s.id];
    if (code === undefined || !/^[01]+$/.test(code)) errors.push(`${s.name} has no code`);
    else codes.set(s.id, code);
  }
  const widths = new Set([...codes.values()].map((c) => c.length));
  if (widths.size > 1) errors.push('every code must have the same number of bits');
  const width = [...widths][0] ?? 0;
  if (widths.size === 1 && width < denseWidth(m.states.length))
    errors.push(
      `${m.states.length} states need codes of at least ${denseWidth(m.states.length)} bits`,
    );
  if (width > MAX_CODE_WIDTH) errors.push(`codes may have at most ${MAX_CODE_WIDTH} bits`);
  const seen = new Map<string, string>();
  for (const s of m.states) {
    const code = codes.get(s.id);
    if (code === undefined) continue;
    const other = seen.get(code);
    if (other) errors.push(`${other} and ${s.name} share the code ${code}`);
    else seen.set(code, s.name);
  }
  return errors.length ? { ok: false, errors } : { ok: true, bits: stateBitNames(width), codes };
}

/** Codes to seed Custom with, so switching to it starts from the current encoding. */
export function seedCustomCodes(m: Machine): Record<string, string> {
  const from = m.encoding.kind === 'custom' ? 'binary' : m.encoding.kind;
  const enc = encodeStates({ ...m, encoding: { kind: from } });
  return enc.ok ? Object.fromEntries(enc.codes) : {};
}
