import type { CompiledCircuit } from '../model/compile';
import { buildTruthTable, MAX_TABLE_INPUTS } from '../boolean/truthTable';
import { assertedLevel, type Level } from '../sim/primitives/sequential';
import type { BusValue } from '../value/busValue';
import type { StateBit } from './bitOrder';
import type { FlipFlop } from './cut';
import { refusal, shownPath, type FsmRefusal } from './refusal';

export type ResetState = { code: number } | { code: null; reason: string };

/** Column paths of a flip-flop's async pins, PRE then CLR, each when present. */
export function asyncColumns(ff: FlipFlop): string[] {
  return [...(ff.hasPre ? [`${ff.path}.pre`] : []), ...(ff.hasClr ? [`${ff.path}.clr`] : [])];
}

/** PRE and CLR read as asserted levels; an absent pin is never asserted. */
export function asyncLevels(ff: FlipFlop, values: readonly BusValue[]): { pre: Level; clr: Level } {
  let i = 0;
  const pre = ff.hasPre ? assertedLevel(values[i++], true) : 0;
  const clr = ff.hasClr ? assertedLevel(values[i++], true) : 0;
  return { pre, clr };
}

export interface ResetAnalysis {
  reset: ResetState;
  /** Level each reset-only input holds while the machine runs. */
  released: { path: string; value: 0 | 1 }[];
}

type BitReset = 0 | 1 | 'none' | 'both' | 'unknown';

function bitReset(pre: Level, clr: Level): BitReset {
  if (pre === null || clr === null) return 'unknown';
  if (pre && clr) return 'both';
  if (pre) return 1;
  if (clr) return 0;
  return 'none';
}

function noResetReason(bit: StateBit, what: BitReset | 'varies'): string {
  const ff = bit.flipFlop;
  if (what === 'none' && !ff.hasPre && !ff.hasClr)
    return `${bit.name} has no PRE or CLR input, so there is no reset state`;
  if (what === 'none')
    return `No reset input reaches PRE or CLR of ${bit.name}, so there is no reset state`;
  if (what === 'both')
    return `Reset asserts PRE and CLR together on ${bit.name}, so Q and /Q are both 1 and there is no reset state`;
  if (what === 'unknown')
    return `PRE or CLR of ${bit.name} is unknown during reset, so there is no reset state`;
  return `${bit.name} resets differently depending on the inputs, so there is no reset state`;
}

/**
 * The reset state and the released level of each reset-only input.
 * SPEC: the released levels are the combination asserting the fewest PRE/CLR
 * pins over every input row; reset is its complement (every reset line flipped).
 * A tie means the logic in front of PRE/CLR hides the active level, so there is
 * no reset state. A bit that takes no async level, both, an unknown one, or one
 * that depends on a table input leaves no reset state either; never code 0.
 */
export function analyzeReset(
  circuit: CompiledCircuit,
  flops: readonly FlipFlop[],
  bits: readonly StateBit[],
  resetOnly: readonly string[],
  supportInputs: readonly string[],
): ResetAnalysis | FsmRefusal {
  if (!flops.some((ff) => ff.hasPre || ff.hasClr))
    return {
      reset: {
        code: null,
        reason: 'No flip-flop has a PRE or CLR input, so there is no reset state',
      },
      released: [],
    };
  if (resetOnly.length === 0)
    return {
      reset: {
        code: null,
        reason: 'No input drives only PRE and CLR, so there is no reset state',
      },
      released: [],
    };
  const vars = [...resetOnly, ...supportInputs];
  if (vars.length > MAX_TABLE_INPUTS)
    return refusal(
      'tooManyVariables',
      `Reset and the inputs feeding PRE and CLR make ${vars.length} variables: the analysis handles up to ${MAX_TABLE_INPUTS}`,
    );
  const withAsync = flops.filter((ff) => ff.hasPre || ff.hasClr);
  // Cut here too, or feedback through D reads as a loop; PRE/CLR never read Q.
  const table = buildTruthTable(circuit, vars, withAsync.flatMap(asyncColumns), {
    held: bits.map((b) => ({ path: b.path, value: 0 })),
    complements: new Map(flops.map((ff) => [ff.qn, ff.q])),
  });
  const supportRows = 2 ** supportInputs.length;
  const levelsAt = (combo: number, row: number) => {
    const values = table.rows[combo * supportRows + row]!;
    let col = 0;
    return new Map(
      withAsync.map((ff) => {
        const width = asyncColumns(ff).length;
        const levels = asyncLevels(ff, values.slice(col, col + width));
        col += width;
        return [ff.prim, levels] as const;
      }),
    );
  };

  const combos = 2 ** resetOnly.length;
  const scores = Array.from({ length: combos }, (_, combo) => {
    let held = 0;
    for (let row = 0; row < supportRows; row++)
      for (const { pre, clr } of levelsAt(combo, row).values())
        held += (pre !== 0 ? 1 : 0) + (clr !== 0 ? 1 : 0);
    return held;
  });
  const best = Math.min(...scores);
  const releasedCombo = scores.indexOf(best);
  const released = resetOnly.map((path, i) => ({
    path,
    value: ((releasedCombo >> (resetOnly.length - 1 - i)) & 1) as 0 | 1,
  }));
  if (scores.filter((s) => s === best).length > 1)
    return {
      reset: {
        code: null,
        reason: `The active level of ${resetOnly.map(shownPath).join(', ')} cannot be told from the logic in front of PRE and CLR, so there is no reset state`,
      },
      released,
    };

  const asserted = ~releasedCombo & (combos - 1);
  let code = 0;
  for (const bit of bits) {
    const outcomes = new Set<BitReset>();
    for (let row = 0; row < supportRows; row++) {
      const levels = levelsAt(asserted, row).get(bit.flipFlop.prim);
      outcomes.add(levels ? bitReset(levels.pre, levels.clr) : 'none');
    }
    const [only] = outcomes;
    const what: BitReset | 'varies' = outcomes.size > 1 ? 'varies' : only!;
    if (what !== 0 && what !== 1)
      return { reset: { code: null, reason: noResetReason(bit, what) }, released };
    code = (code << 1) | what;
  }
  return { reset: { code }, released };
}
