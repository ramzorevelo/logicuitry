import type { CompiledCircuit } from '../model/compile';
import type { FlipFlop } from './cut';
import { refusal, type FsmRefusal } from './refusal';

const D_SLOT = 0;
const CLK_SLOT = 1;

/** The async pin nets of a flip-flop: PRE then CLR, each only when it has the pin. */
export function asyncNets(circuit: CompiledCircuit, ff: FlipFlop): number[] {
  return circuit.primitives[ff.prim]!.inputs.slice(2);
}

/**
 * Which of the flip-flops' pins a net reaches through combinational logic.
 * SPEC: pure sinks (LEDs, probes) are ignored: watching a reset line is not using it.
 */
function reachedPins(
  circuit: CompiledCircuit,
  start: number,
  stateFlops: ReadonlySet<number>,
): { async: boolean; data: boolean } {
  const seen = new Set([start]);
  const queue = [start];
  let async = false;
  let data = false;
  while (queue.length > 0) {
    const net = queue.pop()!;
    for (const i of circuit.fanout[net]!) {
      const prim = circuit.primitives[i]!;
      if (prim.kind === 'dff') {
        if (!stateFlops.has(i)) continue;
        prim.inputs.forEach((n, slot) => {
          if (n !== net) return;
          if (slot === D_SLOT || slot === CLK_SLOT) data = true;
          else async = true;
        });
        continue;
      }
      for (const out of prim.outputs) {
        if (seen.has(out)) continue;
        seen.add(out);
        queue.push(out);
      }
    }
  }
  return { async, data };
}

export interface InputRoles {
  /** Table variables, in the caller's order. */
  variables: string[];
  /** Inputs reaching only PRE/CLR: held released in the table, asserted for the reset state. */
  resetOnly: string[];
}

/** Splits the board inputs left once the clock is taken out. */
export function inputRoles(
  circuit: CompiledCircuit,
  inputs: readonly { path: string; net: number }[],
  flops: readonly FlipFlop[],
): InputRoles {
  const stateFlops = new Set(flops.map((ff) => ff.prim));
  const variables: string[] = [];
  const resetOnly: string[] = [];
  for (const input of inputs) {
    const reach = reachedPins(circuit, input.net, stateFlops);
    (reach.async && !reach.data ? resetOnly : variables).push(input.path);
  }
  return { variables, resetOnly };
}

/**
 * Nets feeding any PRE/CLR, walking back to the board's sources; refuses
 * an async line driven from a flip-flop, which makes a glitch, not a state.
 */
export function asyncSupport(
  circuit: CompiledCircuit,
  flops: readonly FlipFlop[],
): Set<number> | FsmRefusal {
  const seen = new Set<number>();
  for (const ff of flops) {
    const queue = asyncNets(circuit, ff).filter((n) => !seen.has(n));
    queue.forEach((n) => seen.add(n));
    while (queue.length > 0) {
      const net = queue.pop()!;
      for (const { prim: i } of circuit.drivers[net]!) {
        const prim = circuit.primitives[i]!;
        if (prim.kind === 'dff')
          return refusal(
            'asyncFromState',
            `PRE or CLR of ${ff.name} is driven from a flip-flop output: the analysis needs PRE and CLR driven from inputs`,
            [ff.path, prim.path],
          );
        for (const n of prim.inputs) {
          if (seen.has(n)) continue;
          seen.add(n);
          queue.push(n);
        }
      }
    }
  }
  return seen;
}
