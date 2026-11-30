import { describe, expect, it } from 'vitest';
import { printExpr } from '../boolean/expr';
import {
  appendBitColumn,
  conditionInputs,
  dropBitColumn,
  isBitString,
  parseArrowLabel,
  parseCondition,
  printCondition,
  renameInputInCondition,
} from './condition';

const INPUTS = ['TA', 'TB'];

function printed(src: string, inputs: readonly string[] = INPUTS): string {
  const r = parseCondition(src, inputs);
  if (!r.ok) throw new Error(r.error);
  return printExpr(r.expr);
}

describe('parseCondition', () => {
  it('reads multi-letter inputs as the textbook writes them', () => {
    expect(printed("TA'")).toBe("[TA]'");
    expect(printed('TA TB')).toBe('[TA][TB]');
    expect(printed('TATB')).toBe('[TA][TB]');
    expect(printed("TA·TB'")).toBe("[TA][TB]'");
    expect(printed("(TA+TB)'")).toBe("([TA] + [TB])'");
    expect(printed('[TA] + TB')).toBe('[TA] + [TB]');
  });

  it('treats empty text as always', () => {
    expect(parseCondition('  ', INPUTS)).toEqual({ ok: true, expr: { kind: 'const', value: 1 } });
  });

  it('names an unknown input and points at it', () => {
    const r = parseCondition("TA + TAX'", INPUTS);
    expect(r).toMatchObject({ ok: false, error: 'TAX is not an input', offset: 5 });
  });

  it('refuses a run of letters that splits two ways', () => {
    const r = parseCondition('ABC', ['A', 'AB', 'BC', 'C']);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/more than one way/);
  });

  it('keeps operator words as operators', () => {
    expect(printed('TA AND NOT TB')).toBe("[TA][TB]'");
  });

  it('reports a syntax error at the typed offset', () => {
    const r = parseCondition('TA +', INPUTS);
    expect(r.ok).toBe(false);
  });
});

describe('renameInputInCondition', () => {
  it('rewrites token by token, keeping the rest of the spelling', () => {
    expect(renameInputInCondition("TA'·TB", 'TA', 'TC', INPUTS)).toBe("TC'·TB");
    expect(renameInputInCondition('TATB', 'TA', 'TC', INPUTS)).toBe('TC TB');
    expect(renameInputInCondition('A1 + A', 'A', 'B', ['A', 'A1'])).toBe('A1 + B');
  });

  it('renames inside a condition with a syntax error, but not one with an unknown name', () => {
    expect(renameInputInCondition('TA + ?', 'TA', 'TC', INPUTS)).toBe('TC + ?');
    expect(renameInputInCondition('TA + TX', 'TA', 'TC', INPUTS)).toBe('TA + TX');
  });
});

describe('conditionInputs', () => {
  it('lists the inputs used', () => {
    expect(conditionInputs("TA'", INPUTS)).toEqual(new Set(['TA']));
    expect(conditionInputs('', INPUTS)).toEqual(new Set());
    expect(conditionInputs('X', INPUTS)).toBeNull();
  });
});

describe('printCondition', () => {
  it('juxtaposes like the course, spacing two bare long names', () => {
    const p = (src: string, inputs = ['Q1', 'Q0', 'TA', 'TB']) => {
      const r = parseCondition(src, inputs);
      if (!r.ok) throw new Error(r.error);
      return printCondition(r.expr, inputs);
    };
    expect(p("Q1'Q0'TA' + Q1Q0'TB'")).toBe("Q1'Q0'TA' + Q1Q0'TB'");
    expect(p('TA TB')).toBe('TA TB');
    expect(p('Q0TB')).toBe('Q0TB');
  });

  it('parts two names whose glued word reads as another input', () => {
    const r = parseCondition('A B', ['A', 'B', 'AB']);
    if (!r.ok) throw new Error(r.error);
    expect(printCondition(r.expr, ['A', 'B', 'AB'])).toBe('A B');
    expect(printCondition(r.expr, ['A', 'B'])).toBe('AB');
  });
});

function exprOf(src: string, inputs: readonly string[]) {
  const r = parseCondition(src, inputs);
  if (!r.ok) throw new Error(`${src}: ${r.error}`);
  return r.expr;
}

const AB = ['A', 'B'];

describe('parseCondition, other spellings', () => {
  it.each([
    ['A=1 B=0', "A B'"],
    ['A=1, B=0', "A B'"],
    ['A=1 + B=0', "A + B'"],
    ['A = 0', "A'"],
    ['[A]=1', 'A'],
    ['A, B', 'A B'],
    ['10', "A B'"],
    ['01', "A' B"],
    ['1-', 'A'],
    ['x0', "B'"],
    ['X0', "B'"],
    ['--', ''],
  ])('reads %s over A, B as %s', (typed, course) => {
    expect(exprOf(typed, AB)).toEqual(exprOf(course, AB));
  });

  it('reads a bare 1 or 0 on one input as that input, and as a constant on two', () => {
    expect(exprOf('1', ['A'])).toEqual(exprOf('A', ['A']));
    expect(exprOf(' 0 ', ['A'])).toEqual(exprOf("A'", ['A']));
    expect(exprOf('-', ['A'])).toEqual(exprOf('', ['A']));
    expect(exprOf('1', AB)).toEqual({ kind: 'const', value: 1 });
    expect(exprOf('0', AB)).toEqual({ kind: 'const', value: 0 });
  });

  it('lets an input named X win over the dont-care reading', () => {
    expect(exprOf('X', ['X'])).toEqual({ kind: 'var', name: 'X' });
    expect(exprOf('X', ['A', 'X'])).toEqual({ kind: 'var', name: 'X' });
    expect(exprOf('1X', ['A', 'X'])).toEqual({ kind: 'var', name: 'A' });
  });

  it('names the bit count and the inputs for a bit string of the wrong length', () => {
    expect(parseCondition('101', AB)).toEqual({
      ok: false,
      error: '101 has 3 bits; inputs are A, B',
      offset: 0,
    });
    expect(parseCondition('  11', ['A', 'B', 'C'])).toMatchObject({
      error: '11 has 2 bits; inputs are A, B, C',
      offset: 2,
    });
    expect(parseCondition('-', AB)).toMatchObject({ error: '- has 1 bit; inputs are A, B' });
    expect(parseCondition('11', ['A'])).toMatchObject({ error: '11 has 2 bits; inputs are A' });
  });

  it('points at the fault in an A=1 form', () => {
    expect(parseCondition('A=1 + C', AB)).toMatchObject({ error: 'C is not an input', offset: 6 });
    expect(parseCondition('A=2', AB)).toMatchObject({ error: 'A= takes 0 or 1', offset: 2 });
    expect(parseCondition('A=10', AB)).toMatchObject({ error: 'A= takes 0 or 1', offset: 2 });
    expect(parseCondition('AB=1', AB)).toMatchObject({ ok: false, offset: 0 });
    expect(parseCondition('=1', AB).ok).toBe(false);
  });
});

describe('parseArrowLabel', () => {
  const snail = { type: 'mealy' as const, inputs: ['A'], outputs: [{ name: 'Y', width: 1 }] };
  const wide = {
    type: 'mealy' as const,
    inputs: ['TA', 'TB'],
    outputs: [
      { name: 'LA', width: 2 },
      { name: 'LB', width: 2 },
    ],
  };

  it('splits the condition from the output bits', () => {
    expect(parseArrowLabel('1/0', snail)).toEqual({
      ok: true,
      cond: '1',
      outputs: { Y: '0' },
      bitsLabel: true,
    });
    expect(parseArrowLabel(" A' / 1 ", snail)).toMatchObject({ cond: "A'", outputs: { Y: '1' } });
    expect(parseArrowLabel('/1', snail)).toMatchObject({ ok: true, cond: '', bitsLabel: true });
  });

  it('maps bits to outputs in order, MSB first', () => {
    expect(parseArrowLabel("TA'/1001", wide)).toMatchObject({
      outputs: { LA: '10', LB: '01' },
    });
  });

  it('keeps a label without a slash as a condition only', () => {
    expect(parseArrowLabel('  1 ', snail)).toEqual({ ok: true, cond: '1', bitsLabel: false });
    expect(parseArrowLabel('', snail)).toEqual({ ok: true, cond: '', bitsLabel: false });
  });

  it('refuses a second slash, a slash on Moore and the wrong output bits', () => {
    expect(parseArrowLabel('1/0/1', snail)).toEqual({
      ok: false,
      error: 'A label takes one /',
      offset: 3,
    });
    expect(parseArrowLabel('1/0', { ...snail, type: 'moore' })).toEqual({
      ok: false,
      error: 'Moore arrows carry no outputs; put them in the state',
      offset: 1,
    });
    expect(parseArrowLabel('1/01', snail)).toMatchObject({
      error: '01 has 2 bits; outputs are Y',
      offset: 2,
    });
    expect(parseArrowLabel('1/', snail)).toMatchObject({ error: 'No bits after /; outputs are Y' });
    expect(parseArrowLabel('TA/101', wide)).toMatchObject({
      error: '101 has 3 bits; outputs are LA[1:0], LB[1:0]',
    });
    expect(parseArrowLabel('1/ 2', snail)).toMatchObject({
      error: 'Output bits are 0 or 1',
      offset: 3,
    });
  });

  it('refuses a condition part that does not parse', () => {
    expect(parseArrowLabel('Q/1', snail)).toMatchObject({ error: 'Q is not an input', offset: 0 });
    expect(parseArrowLabel('11/0', snail)).toMatchObject({ error: '11 has 2 bits; inputs are A' });
  });
});

describe('bit strings under input edits', () => {
  it('renames names and A=1 forms, never a bit string', () => {
    expect(renameInputInCondition('10', 'A', 'C', AB)).toBe('10');
    expect(renameInputInCondition('1X', 'X', 'Z', ['A', 'X'])).toBe('1X');
    expect(renameInputInCondition('A=1, B=0', 'A', 'C', AB)).toBe('C=1, B=0');
  });

  it('counts a bit string as using every input', () => {
    expect(conditionInputs('1-', AB)).toEqual(new Set(AB));
    expect(conditionInputs('101', AB)).toBeNull();
    expect(conditionInputs('A=1', AB)).toEqual(new Set(['A']));
  });

  it('detects, pads and drops columns', () => {
    expect(isBitString('1', 1)).toBe(true);
    expect(isBitString('1', 2)).toBe(false);
    expect(isBitString(' 1- ', 2)).toBe(true);
    expect(isBitString('X', 1)).toBe(false);
    expect(appendBitColumn('1 ')).toBe('1-');
    expect(dropBitColumn('1-0', 1)).toBe('10');
  });
});
