import type { CompiledCircuit, CompiledPrimitive } from '../model/compile';

export type FsmRefusalKind =
  | 'unsupportedPart'
  | 'noFlipFlops'
  | 'multipleClocks'
  | 'clockThroughGate'
  | 'rippleClock'
  | 'constantClock'
  | 'clockFeedsLogic'
  | 'asyncFromState'
  | 'combinationalLoop'
  | 'bidirectional'
  | 'tooManyVariables';

/** An expected reason a board has no state table: shown to the user as written. */
export interface FsmRefusal {
  kind: FsmRefusalKind;
  message: string;
  /** Paths of the primitives the message names. */
  parts: string[];
}

export const refusal = (
  kind: FsmRefusalKind,
  message: string,
  parts: string[] = [],
): FsmRefusal => ({
  kind,
  message,
  parts,
});

export const shownPath = (path: string): string => path.replace(/^main\//, '');

/**
 * What a message calls a primitive: a package section by its pin alias
 * (`U1.1Q`) when its output net carries one, else the package, else its path.
 */
export function partName(circuit: CompiledCircuit, prim: CompiledPrimitive): string {
  const pkg = prim.packageInstance;
  if (!pkg) return shownPath(prim.path);
  for (const out of prim.outputs) {
    const pinAlias = visibleNetOf(circuit, out, pkg)
      .map((n) => circuit.nets[n]!.paths.find((p) => p.startsWith(`${pkg}.`)))
      .find((p) => p !== undefined);
    if (pinAlias) return shownPath(pinAlias);
  }
  return shownPath(pkg);
}

/**
 * The nets a primitive output reaches through its package's own output stage
 * (the power-gated three-state buffer every built-in DIP puts on a pin), last
 * one being what the board sees.
 */
export function visibleNetOf(
  circuit: CompiledCircuit,
  net: number,
  pkg: string | undefined,
): number[] {
  const chain = [net];
  let n = net;
  for (;;) {
    const readers = circuit.fanout[n]!;
    if (readers.length !== 1 || pkg === undefined) return chain;
    const stage = circuit.primitives[readers[0]!]!;
    if (stage.kind !== 'tristate' || stage.packageInstance !== pkg || stage.inputs[0] !== n)
      return chain;
    n = stage.outputs[0]!;
    chain.push(n);
  }
}
