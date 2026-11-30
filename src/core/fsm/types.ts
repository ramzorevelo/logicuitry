// A finite-state machine as the States workbench draws it.

export type MachineType = 'moore' | 'mealy';

export type EncodingKind = 'binary' | 'gray' | 'onehot' | 'custom';

export interface MachineOutput {
  name: string;
  width: number;
}

/** Output values by output name, each a string of 0/1, MSB first, of the output's width.
 *  A missing key reads as all zeros. */
export type OutputBits = Record<string, string>;

export interface MachineState {
  id: string;
  name: string;
  x: number;
  y: number;
  /** Moore only. */
  outputs?: OutputBits;
}

export interface MachineArrow {
  id: string;
  from: string;
  to: string;
  /** Condition as typed; empty means always. */
  cond: string;
  /** Mealy only. */
  outputs?: OutputBits;
  /** Mealy only: the label was typed as `cond/bits`, so it draws its outputs as bits whatever the
   *  machine's style. Display only. */
  bitsLabel?: boolean;
  /** Perpendicular offset of the arrow's midpoint, in canvas units. */
  bend?: number;
  /** Self-loops only: degrees, 0 = right, clockwise on screen. Per arrow, since a state may
   *  carry several loops. */
  loopAngle?: number;
}

export interface MachineEncoding {
  kind: EncodingKind;
  /** Custom only: code per state id. */
  codes?: Record<string, string>;
}

/** How Mealy arrows draw their outputs: `1/0` as H&H does, or `/ Y=0`. */
export type ArrowOutputStyle = 'bits' | 'names';

export interface Machine {
  format: 'lcir.fsm';
  formatVersion: 2;
  id: string;
  name: string;
  type: MachineType;
  inputs: string[];
  outputs: MachineOutput[];
  /** Array order is the binary and Gray code order. */
  states: MachineState[];
  arrows: MachineArrow[];
  reset: string;
  encoding: MachineEncoding;
  /** Mealy only; absent reads as `bits`. Display only. */
  arrowOutputs?: ArrowOutputStyle;
}

/** Canvas units; core needs it to tell whether a state sits above another. */
export const STATE_RADIUS = 48;

export const MAX_STATES = 16;
export const MAX_INPUTS = 6;
export const MAX_OUTPUTS = 8;
export const MAX_OUTPUT_WIDTH = 8;
/** State bits plus inputs a table-based encoding may minimize over. */
export const MAX_EQUATION_VARS = 8;
