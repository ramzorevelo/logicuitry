const SIGNAL = /^[A-Za-z][A-Za-z0-9]*$/;
const OPERATOR_WORDS = new Set(['AND', 'OR', 'XOR', 'XNOR', 'NOT']);
const GENERATED = /^[QD]\d+$/i;
const RESERVED = new Set(['CLK', 'RESET']);

/** Case-blind, because the same names become board labels and a reader sees `Clk` as CLK. */
export function reservedNameError(name: string): string | null {
  const upper = name.toUpperCase();
  if (OPERATOR_WORDS.has(upper)) return `${name} is an operator word`;
  if (GENERATED.test(name) || RESERVED.has(upper)) return `${name} is reserved`;
  return null;
}

/** Every name a machine's signals put on a board: inputs, outputs, and a wide output's bits. */
export function signalSetError(
  inputs: readonly string[],
  outputs: readonly { name: string; width: number }[],
): string | null {
  const seen = new Set<string>();
  const names = [
    ...inputs,
    ...outputs.flatMap((o) =>
      o.width > 1
        ? [o.name, ...Array.from({ length: o.width }, (_, b) => `${o.name}${b}`)]
        : [o.name],
    ),
  ];
  for (const n of names) {
    if (seen.has(n)) return `${n} is already used`;
    seen.add(n);
  }
  return null;
}

export const MAX_STATE_NAME = 16;

/** Input and output names become expression variables and board labels. */
export function signalNameError(name: string, taken: readonly string[]): string | null {
  if (name === '') return 'Enter a name';
  if (!SIGNAL.test(name)) return 'Use letters and digits, starting with a letter';
  const reserved = reservedNameError(name);
  if (reserved) return reserved;
  if (taken.includes(name)) return `${name} is already used`;
  return null;
}

export function stateNameError(name: string, taken: readonly string[]): string | null {
  if (/[\r\n]/.test(name)) return 'A state name is one line';
  const trimmed = name.trim();
  if (trimmed === '') return 'Enter a name';
  if (trimmed.length > MAX_STATE_NAME) return `At most ${MAX_STATE_NAME} characters`;
  if (taken.includes(trimmed)) return `${trimmed} is already used`;
  return null;
}

export function nextStateName(existing: readonly string[]): string {
  const used = new Set(existing);
  let n = 0;
  while (used.has(`S${n}`)) n++;
  return `S${n}`;
}

/** Largest suffix plus one, not first-free: a deleted id is never handed out again. */
export function nextId(prefix: string, ids: readonly string[]): string {
  let largest = -1;
  for (const id of ids) {
    if (!id.startsWith(prefix)) continue;
    const rest = id.slice(prefix.length);
    if (/^\d+$/.test(rest)) largest = Math.max(largest, Number(rest));
  }
  return `${prefix}${largest + 1}`;
}
