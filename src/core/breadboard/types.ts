// Breadboard document: a second drawing of one schematic, kept in its own file.

import type { Point, TimingSetting } from '../model/types';

/** Terminal rows. a-e and f-j are the two halves, the channel between e and f. */
export type RowLetter = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g' | 'h' | 'i' | 'j';
/** Rails: top pair outer negative and inner positive, bottom pair inner positive and outer negative. */
export type RailId = 'T-' | 'T+' | 'B+' | 'B-';
export type HoleRow = RowLetter | RailId;

export interface Hole {
  board: string;
  col: number;
  row: HoleRow;
}

export type BoardSize = 'half' | 'full';

export interface BbBoard {
  id: string;
  size: BoardSize;
  /** Top-left corner in world pitch units (0.1 in); boards share one grid. */
  at: Point;
  /** Full board only: rails split at the middle. In the file, not a pref, so one file simulates one way everywhere. */
  railGap?: boolean;
}

export type JumperColor = 'red' | 'black' | 'blue' | 'green' | 'yellow' | 'orange' | 'white';

export interface Jumper {
  id: string;
  a: Hole;
  b: Hole;
  /** World pitch units on the half-pitch grid; connect nothing. */
  bends: Point[];
  color: JumperColor;
}

/** Pin 1 side is the low column at rot 0; rot 180 is the chip reversed. */
export interface DipSeat {
  board: string;
  col: number;
  /** [row of the high pin numbers, row of pins 1..n/2] before rotation, the package width apart. */
  rows: [RowLetter, RowLetter];
  rot: 0 | 180;
}

/** Three legs in one row from `col`; rot 180 swaps the throws. */
export interface SwitchSeat {
  board: string;
  col: number;
  row: HoleRow;
  rot: 0 | 180;
}

interface PartBase {
  /** Reference designator: U1, S1, D1, R1, SW1. */
  id: string;
}

export interface DipPart extends PartBase {
  kind: 'dip';
  /** Package part id, e.g. `74LS08`; its pinout comes from the packages table. */
  part: string;
  seat?: DipSeat;
}

/** A schematic toggle, built as a slide switch: legs 1 and 3 are the throws, 2 the common. */
export interface SwitchPart extends PartBase {
  kind: 'switch';
  seat?: SwitchSeat;
}

/** Legs [anode, cathode]. */
export interface LedPart extends PartBase {
  kind: 'led';
  color: string;
  legs?: [Hole, Hole];
}

/** A schematic push button: two legs joined while pressed. */
export interface ButtonPart extends PartBase {
  kind: 'button';
  legs?: [Hole, Hole];
}

/** Breadboard-only. */
export interface ResistorPart extends PartBase {
  kind: 'resistor';
  ohms: number;
  legs?: [Hole, Hole];
}

/** A part with no seat or legs is in the tray. */
export type BbPart = DipPart | SwitchPart | LedPart | ButtonPart | ResistorPart;
export type BbPartKind = BbPart['kind'];

/** A physical lead: `1`..`n` on a DIP or switch, `A`/`K` on an LED, `1`/`2` on a button or resistor. */
export interface BbEndpoint {
  part: string;
  pin: string;
}

export interface SnapshotNet {
  /** The schematic's net label when it has one, else a name from a pin on it. */
  name: string;
  endpoints: BbEndpoint[];
  /** Nets that must reach a supply rail. */
  rail?: 'VCC' | 'GND';
}

/** A schematic part that became a breadboard part. */
export interface SnapshotPart {
  id: string;
  kind: Exclude<BbPartKind, 'resistor'>;
  part?: string;
  color?: string;
  /** Schematic component paths it came from (`main/g3`, `main/adder/u1`). */
  from: string[];
}

/** One loose schematic gate placed in a package section. */
export interface PackedGate {
  path: string;
  /** Designator of the DIP holding the gate. */
  dip: string;
  /** 1-based package section. */
  section: number;
}

/** A schematic component left off the breadboard, with the reason shown in the update report. */
export interface SkippedComponent {
  path: string;
  reason: string;
}

export interface Snapshot {
  parts: SnapshotPart[];
  nets: SnapshotNet[];
  packing: PackedGate[];
  skipped: SkippedComponent[];
}

export interface Breadboard {
  format: 'lcir.breadboard';
  formatVersion: 1;
  id: string;
  name: string;
  /** The schematic this was built from, by file name and board id. */
  source: { file: string; boardId: string };
  snapshot: Snapshot;
  /** Copied from the schematic on each update; the breadboard sim runs on it. */
  timing: TimingSetting;
  boards: BbBoard[];
  parts: BbPart[];
  jumpers: Jumper[];
  /** Check keys the user hid, as on a schematic. */
  hiddenChecks?: string[];
  view: { x: number; y: number; zoom: number };
}
