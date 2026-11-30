// Names resolve against the machine's inputs so `TA'` reads as the textbook writes it; the
// text is rewritten into the bracketed form `parseExpr` takes, keeping offsets for carets.

import { ExprError, parseExpr, type Expr } from '../boolean/expr';
import type { Machine, OutputBits } from './types';

export type ConditionResult =
  | { ok: true; expr: Expr }
  | { ok: false; error: string; offset: number };

export type ArrowLabelResult =
  | { ok: true; cond: string; outputs?: OutputBits; bitsLabel: boolean }
  | { ok: false; error: string; offset: number };

const ALWAYS: Expr = { kind: 'const', value: 1 };
const OPERATOR_WORDS = new Set(['AND', 'OR', 'XOR', 'XNOR', 'NOT']);
const BIT_STRING = /^[01xX-]*[01-][01xX-]*$/;
const DONT_CARES = new Set(['x', 'X', '-']);

const leadingSpace = (src: string): number => src.length - src.trimStart().length;
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The trimmed text when it reads as a bit string, whatever its length. A lone 0 or 1 is the
 *  constant unless the machine has exactly one input. */
function bitStringText(src: string, inputCount: number): string | null {
  const text = src.trim();
  if (!BIT_STRING.test(text)) return null;
  if (inputCount !== 1 && (text === '0' || text === '1')) return null;
  return text;
}

/** True when `src` is a bit string with one column per input. */
export function isBitString(src: string, inputCount: number): boolean {
  return bitStringText(src, inputCount)?.length === inputCount;
}

/** True when column `index` of a bit string is a don't-care. */
export const bitColumnIsDontCare = (src: string, index: number): boolean =>
  DONT_CARES.has(src.trim()[index] ?? '');

/** A bit string with a don't-care column for a newly added last input. */
export const appendBitColumn = (src: string): string => `${src.trim()}-`;

export function dropBitColumn(src: string, index: number): string {
  const text = src.trim();
  return text.slice(0, index) + text.slice(index + 1);
}

/** The spelling of a constant condition over `inputs`: on one input a bare `0` would read as
 *  that input's complement, so never is written as a contradiction there. */
export function constantCondition(value: 0 | 1, inputs: readonly string[]): string {
  if (value === 1) return '';
  const only = inputs.length === 1 ? inputs[0]! : null;
  return only ? `${only} ${only}'` : '0';
}

function bitStringExpr(bits: string, inputs: readonly string[]): Expr {
  const literals: Expr[] = [];
  [...bits].forEach((c, i) => {
    if (DONT_CARES.has(c)) return;
    const v: Expr = { kind: 'var', name: inputs[i]! };
    literals.push(c === '1' ? v : { kind: 'not', a: v });
  });
  if (literals.length === 0) return ALWAYS;
  return literals.length === 1 ? literals[0]! : { kind: 'and', args: literals };
}

function bitCountError(bits: string, inputs: readonly string[]): string {
  const declared = inputs.length ? `inputs are ${inputs.join(', ')}` : 'there are no inputs';
  return `${bits} has ${plural(bits.length, 'bit')}; ${declared}`;
}

interface NameSpan {
  name: string;
  start: number;
  end: number;
}

type Piece = { kind: 'text'; text: string; start: number } | { kind: 'names'; spans: NameSpan[] };

/** Every way to cut `word` into declared names, at most two (two already means ambiguous). */
function splits(word: string, inputs: readonly string[]): string[][] {
  const found: string[][] = [];
  const walk = (at: number, acc: string[]): void => {
    if (found.length > 1) return;
    if (at === word.length) {
      found.push(acc);
      return;
    }
    for (const name of inputs)
      if (word.startsWith(name, at)) walk(at + name.length, [...acc, name]);
  };
  walk(0, []);
  return found;
}

/** Reads an `=0` / `=1` after a name ending at `end`: the text it stands for (`'` or nothing)
 *  and where scanning resumes, or null when no `=` follows. */
function valueSuffix(
  src: string,
  end: number,
  spans: readonly NameSpan[],
): { piece: Piece; next: number } | null {
  let eq = end;
  while (src[eq] === ' ') eq++;
  if (src[eq] !== '=') return null;
  if (spans.length !== 1) throw new ExprError('put = after one input name', spans[0]!.start);
  let at = eq + 1;
  while (src[at] === ' ') at++;
  const value = src[at];
  if ((value !== '0' && value !== '1') || /[0-9]/.test(src[at + 1] ?? ''))
    throw new ExprError(`${spans[0]!.name}= takes 0 or 1`, at);
  return { piece: { kind: 'text', text: value === '0' ? "'" : '', start: eq }, next: at + 1 };
}

function scan(src: string, inputs: readonly string[]): Piece[] {
  const pieces: Piece[] = [];
  let i = 0;
  const pushNames = (spans: NameSpan[], end: number): void => {
    pieces.push({ kind: 'names', spans });
    const suffix = valueSuffix(src, end, spans);
    if (suffix) pieces.push(suffix.piece);
    i = suffix ? suffix.next : end;
  };
  while (i < src.length) {
    const c = src[i]!;
    if (c === '[') {
      const close = src.indexOf(']', i);
      const name = close < 0 ? '' : src.slice(i + 1, close);
      if (!inputs.includes(name))
        throw new ExprError(
          close < 0 ? 'a [name] needs a closing ]' : `${name} is not an input`,
          i,
        );
      pushNames([{ name, start: i, end: close + 1 }], close + 1);
      continue;
    }
    if (/[A-Za-z]/.test(c)) {
      const word = /^[A-Za-z][A-Za-z0-9]*/.exec(src.slice(i))![0];
      if (OPERATOR_WORDS.has(word.toUpperCase())) {
        pieces.push({ kind: 'text', text: word, start: i });
      } else {
        const cuts = splits(word, inputs);
        if (cuts.length === 0) throw new ExprError(`${word} is not an input`, i);
        if (cuts.length > 1)
          throw new ExprError(
            `${word} can be read more than one way: put a space between names`,
            i,
          );
        let at = i;
        pushNames(
          cuts[0]!.map((name) => {
            const span = { name, start: at, end: at + name.length };
            at += name.length;
            return span;
          }),
          i + word.length,
        );
        continue;
      }
      i += word.length;
      continue;
    }
    pieces.push({ kind: 'text', text: c === ',' ? '·' : c, start: i });
    i++;
  }
  return pieces;
}

/** Parses a condition over `inputs`. Empty text is the constant 1 (always). Besides the course
 *  notation it takes `A=1`, `,` as AND, and a bit string in input order (`1-0`). */
export function parseCondition(src: string, inputs: readonly string[]): ConditionResult {
  if (src.trim() === '') return { ok: true, expr: ALWAYS };
  const bits = bitStringText(src, inputs.length);
  if (bits !== null)
    return bits.length === inputs.length
      ? { ok: true, expr: bitStringExpr(bits, inputs) }
      : { ok: false, error: bitCountError(bits, inputs), offset: leadingSpace(src) };
  let rewritten = '';
  const origin: number[] = [];
  const emit = (text: string, at: number): void => {
    rewritten += text;
    for (let k = 0; k < text.length; k++) origin.push(at);
  };
  let pieces: Piece[];
  try {
    pieces = scan(src, inputs);
  } catch (e) {
    if (!(e instanceof ExprError)) throw e;
    return { ok: false, error: e.message, offset: e.offset };
  }
  for (const piece of pieces) {
    if (piece.kind === 'text') emit(piece.text, piece.start);
    else for (const s of piece.spans) emit(` [${s.name}] `, s.start);
  }
  try {
    return { ok: true, expr: parseExpr(rewritten) };
  } catch (e) {
    if (!(e instanceof ExprError)) throw e;
    const offset = origin[e.offset] ?? src.length;
    return { ok: false, error: e.message.replace(/\[([^\]]+)\]/g, '$1'), offset };
  }
}

/** Reads a label typed on the canvas: a condition, and on Mealy optionally `/` and the output
 *  bits in declared order, MSB first within each output. Offsets index `text`. */
export function parseArrowLabel(
  text: string,
  m: Pick<Machine, 'type' | 'inputs' | 'outputs'>,
): ArrowLabelResult {
  const slash = text.indexOf('/');
  const condText = slash < 0 ? text : text.slice(0, slash);
  if (slash >= 0) {
    const second = text.indexOf('/', slash + 1);
    if (second >= 0) return { ok: false, error: 'A label takes one /', offset: second };
    if (m.type === 'moore')
      return {
        ok: false,
        error: 'Moore arrows carry no outputs; put them in the state',
        offset: slash,
      };
  }
  const parsed = parseCondition(condText, m.inputs);
  if (!parsed.ok) return parsed;
  const cond = condText.trim();
  if (slash < 0) return { ok: true, cond, bitsLabel: false };

  const tail = text.slice(slash + 1);
  const bits = tail.trim();
  const at = slash + 1 + leadingSpace(tail);
  const bad = bits.search(/[^01]/);
  if (bad >= 0) return { ok: false, error: 'Output bits are 0 or 1', offset: at + bad };
  const width = m.outputs.reduce((n, o) => n + o.width, 0);
  if (bits.length !== width) {
    const names = m.outputs.map((o) => (o.width > 1 ? `${o.name}[${o.width - 1}:0]` : o.name));
    const said = bits ? `${bits} has ${plural(bits.length, 'bit')}` : 'No bits after /';
    return { ok: false, error: `${said}; outputs are ${names.join(', ')}`, offset: at };
  }
  const outputs: OutputBits = {};
  let next = 0;
  for (const o of m.outputs) {
    outputs[o.name] = bits.slice(next, next + o.width);
    next += o.width;
  }
  return { ok: true, cond, outputs, bitsLabel: true };
}

/** The input names `src` mentions, or null when it does not scan. A bit string uses every
 *  input, don't-cares included. */
export function conditionInputs(src: string, inputs: readonly string[]): Set<string> | null {
  const bits = bitStringText(src, inputs.length);
  if (bits !== null) return bits.length === inputs.length ? new Set(inputs) : null;
  try {
    const used = new Set<string>();
    for (const p of scan(src, inputs))
      if (p.kind === 'names') p.spans.forEach((s) => used.add(s.name));
    return used;
  } catch {
    return null;
  }
}

/** `src` with input `from` spelled `to`, token by token; unchanged when a name in it does not
 *  resolve. A
 *  renamed name glued to a neighbour gets a space so it cannot fuse into a different reading. */
export function renameInputInCondition(
  src: string,
  from: string,
  to: string,
  inputs: readonly string[],
): string {
  if (bitStringText(src, inputs.length) !== null) return src;
  let pieces: Piece[];
  try {
    pieces = scan(src, inputs);
  } catch {
    return src;
  }
  const hits = pieces
    .flatMap((p) => (p.kind === 'names' ? p.spans : []))
    .filter((s) => s.name === from);
  let out = src;
  for (const s of hits.reverse()) {
    const before = s.start > 0 && /[A-Za-z0-9]/.test(src[s.start - 1]!) ? ' ' : '';
    const after = s.end < src.length && /[A-Za-z0-9[]/.test(src[s.end]!) ? ' ' : '';
    out = out.slice(0, s.start) + before + to + after + out.slice(s.end);
  }
  return out;
}

const PRECEDENCE: Record<Expr['kind'], number> = {
  const: 4,
  var: 4,
  not: 3,
  and: 2,
  xor: 1,
  or: 0,
};

const isWord = (name: string): boolean => /^[A-Za-z]{2,}/.test(name);

/** The course spelling with plain names: `Q1'Q0'TA'`, `TA TB`. Two bare names touch only when
 *  the glued word reads back as exactly those two of `names` and one is a single letter. */
export function printCondition(e: Expr, names: readonly string[] = []): string {
  const glues = (a: string, b: string): boolean => {
    const cuts = splits(a + b, names);
    return cuts.length === 1 && cuts[0]!.length === 2 && cuts[0]![0] === a;
  };
  const wrap = (child: Expr, minimum: number): string => {
    const text = printCondition(child, names);
    return PRECEDENCE[child.kind] < minimum ? `(${text})` : text;
  };
  switch (e.kind) {
    case 'const':
      return String(e.value);
    case 'var':
      return e.name;
    case 'not':
      return `${wrap(e.a, PRECEDENCE.not)}'`;
    case 'and':
      return e.args
        .map((a, i) => {
          const text = wrap(a, PRECEDENCE.and);
          const prev = e.args[i - 1];
          if (!prev) return text;
          if (a.kind === 'const') return `·${text}`;
          const apart =
            prev.kind === 'var' &&
            a.kind === 'var' &&
            (!glues(prev.name, a.name) || (isWord(prev.name) && isWord(a.name)));
          return apart ? ` ${text}` : text;
        })
        .join('');
    case 'xor':
      return e.args.map((a) => wrap(a, PRECEDENCE.xor)).join(' ⊕ ');
    case 'or':
      return e.args.map((a) => wrap(a, PRECEDENCE.or)).join(' + ');
  }
}
