// A machine as a sequential netlist: switches, next-state logic, D flip-flops, output logic and
// LEDs, at gate level or packed into 74LS DIPs. Geometry is the caller's: this only names parts
// by role, so a regeneration of the same machine gives the same names.

import type { Expr } from '../boolean/expr';
import { packGates } from '../breadboard/packing';
import { getPackage } from '../parts/packages';
import { MAX_GATE_INPUTS } from '../sim/primitives/gates';
import type { FsmGenOptions } from '../model/types';
import { encodeStates } from './encode';
import { machineEquations, type Equation } from './equations';
import { outputBitNames } from './machine';
import type { Machine } from './types';

/** Left to right on the generated board. */
export type FsmColumn = 'inputs' | 'next' | 'flops' | 'out' | 'leds';

export interface FsmPart {
  /** The part's role: stable across regenerations of a machine whose structure kept it. */
  id: string;
  kind: string;
  column: FsmColumn;
  label?: string;
  defId?: string;
  params?: Record<string, string | number | boolean>;
}

/** Both ends are `partId.pin`; `from` drives. */
export type FsmLinkEnd = string;

export interface FsmNetlist {
  parts: FsmPart[];
  links: [from: FsmLinkEnd, to: FsmLinkEnd][];
  /** The Q pin holding each state bit, MSB first, in the encoding's bit order. */
  stateBits: FsmLinkEnd[];
}

export type FsmSynthResult = { ok: true; net: FsmNetlist } | { ok: false; reason: string };

// SPEC: 400 ns, as the bundled 74LS sequential examples; the slowest generated datasheet path fits.
export const GENERATED_CLOCK_PS = 400_000;

export const CLOCK_ROLE = 'clk';
export const RESET_ROLE = 'rst';
export const inputRole = (i: number): string => `in${i}`;
export const ledRole = (output: number, bit: number): string => `led${output}b${bit}`;
export const flopRole = (bit: string): string => `ff${bit}`;

/** Roles whose outside wires survive an update: the parts a person wires the machine up by. An
 *  update that had to move one off its index id adds a `_<n>` suffix. */
export function isTerminalRole(role: string): boolean {
  return (
    role === CLOCK_ROLE ||
    role === RESET_ROLE ||
    /^in\d+(_\d+)?$/.test(role) ||
    /^led\d+b\d+(_\d+)?$/.test(role)
  );
}

const DIP_OF: Record<string, string> = {
  and: '74LS08',
  or: '74LS32',
  not: '74LS04',
  nand: '74LS00',
  nor: '74LS02',
};

const pinOf = (ref: string): [string, string] => {
  const cut = ref.lastIndexOf('.');
  return [ref.slice(0, cut), ref.slice(cut + 1)];
};

type Literal = { name: string; positive: boolean };

/** An SOP equation as its products, each a list of literals; a constant has none. */
function productsOf(e: Expr): Literal[][] | 0 | 1 {
  const literal = (x: Expr): Literal | null => {
    if (x.kind === 'var') return { name: x.name, positive: true };
    if (x.kind === 'not' && x.a.kind === 'var') return { name: x.a.name, positive: false };
    return null;
  };
  const product = (x: Expr): Literal[] | 1 => {
    if (x.kind === 'const') return 1;
    const one = literal(x);
    if (one) return [one];
    if (x.kind !== 'and') throw new Error('not a sum of products');
    return x.args.map((a) => {
      const l = literal(a);
      if (!l) throw new Error('not a sum of products');
      return l;
    });
  };
  if (e.kind === 'const') return e.value;
  const terms = e.kind === 'or' ? e.args : [e];
  const out: Literal[][] = [];
  for (const t of terms) {
    const p = product(t);
    if (p === 1) return 1;
    out.push(p);
  }
  return out;
}

class Netlist {
  readonly parts: FsmPart[] = [];
  readonly links: [string, string][] = [];
  private memo = new Map<string, string>();
  private counts = new Map<string, number>();
  /** Output ref -> its complement where one is free or already built. */
  private complement = new Map<string, string>();

  private readonly maxInputs: number;

  constructor(
    private readonly logic: FsmGenOptions['logic'],
    twoInput: boolean,
  ) {
    this.maxInputs = twoInput ? 2 : MAX_GATE_INPUTS;
  }

  add(part: FsmPart): string {
    this.parts.push(part);
    return part.id;
  }

  link(from: string, to: string): void {
    this.links.push([from, to]);
  }

  pairComplements(a: string, b: string): void {
    this.complement.set(a, b);
    this.complement.set(b, a);
  }

  /** One gate per distinct (kind, inputs), named by the equation that first needs it. */
  private gate(kind: string, sources: readonly string[], owner: string, column: FsmColumn): string {
    const key = `${kind}(${[...sources].sort().join(',')})`;
    const seen = this.memo.get(key);
    if (seen) return seen;
    const n = (this.counts.get(`${owner}.${kind}`) ?? 0) + 1;
    this.counts.set(`${owner}.${kind}`, n);
    const id = `${owner}_${kind}${n}`;
    this.add({
      id,
      kind,
      column,
      ...(sources.length > 2 ? { params: { inputs: sources.length } } : {}),
    });
    const pins = kind === 'not' ? ['a'] : sources.map((_, i) => String.fromCharCode(97 + i));
    pins.forEach((pin, i) => this.link(sources[i]!, `${id}.${pin}`));
    const out = `${id}.y`;
    this.memo.set(key, out);
    return out;
  }

  /** In a NAND- or NOR-only build the inverter is that gate with its inputs tied. */
  not(source: string, owner: string, column: FsmColumn): string {
    const free = this.complement.get(source);
    if (free) return free;
    const out =
      this.logic === 'sop'
        ? this.gate('not', [source], owner, column)
        : this.gate(this.logic, [source, source], owner, column);
    this.pairComplements(source, out);
    return out;
  }

  /** An associative gate over any number of sources; split into a balanced tree when wider than
   *  the gate allows (two when packing), so the depth grows with the log of the width. */
  wide(kind: 'and' | 'or', sources: readonly string[], owner: string, column: FsmColumn): string {
    if (sources.length === 1) return sources[0]!;
    if (sources.length <= this.maxInputs) return this.gate(kind, sources, owner, column);
    const half = Math.ceil(sources.length / 2);
    return this.gate(
      kind,
      [
        this.wide(kind, sources.slice(0, half), owner, column),
        this.wide(kind, sources.slice(half), owner, column),
      ],
      owner,
      column,
    );
  }

  /** NAND or NOR of many: not associative, so each half is first made the plain AND or OR. */
  negated(
    kind: 'nand' | 'nor',
    sources: readonly string[],
    owner: string,
    column: FsmColumn,
  ): string {
    if (sources.length === 1) return this.not(sources[0]!, owner, column);
    if (sources.length <= this.maxInputs) return this.gate(kind, sources, owner, column);
    const half = Math.ceil(sources.length / 2);
    const plain = (part: readonly string[]) =>
      part.length === 1
        ? part[0]!
        : this.not(this.negated(kind, part, owner, column), owner, column);
    return this.gate(
      kind,
      [plain(sources.slice(0, half)), plain(sources.slice(half))],
      owner,
      column,
    );
  }
}

/** Realizes one SOP equation in the chosen logic and returns the ref that carries it. */
function realize(
  b: Netlist,
  eq: Equation,
  owner: string,
  column: FsmColumn,
  signal: (l: Literal) => string,
  rails: { one: () => string; zero: () => string },
  logic: FsmGenOptions['logic'],
): string {
  const products = productsOf(eq.expr);
  if (products === 1) return rails.one();
  if (products === 0 || products.length === 0) return rails.zero();
  const lits = products.map((p) => p.map(signal));
  if (logic === 'sop') {
    const terms = lits.map((p) => b.wide('and', p, owner, column));
    return b.wide('or', terms, owner, column);
  }
  if (logic === 'nand') {
    // NAND-NAND: each product is a NAND, the sum the NAND of those.
    if (lits.length === 1) {
      const p = lits[0]!;
      return p.length === 1 ? p[0]! : b.not(b.negated('nand', p, owner, column), owner, column);
    }
    const nands = lits.map((p) => b.negated('nand', p, owner, column));
    return b.negated('nand', nands, owner, column);
  }
  // NOR from SOP, by De Morgan: ab = (a' + b')', and the sum is the inverted NOR of the products.
  const products_ = lits.map((p) =>
    p.length === 1
      ? p[0]!
      : b.negated(
          'nor',
          p.map((s) => b.not(s, owner, column)),
          owner,
          column,
        ),
  );
  if (products_.length === 1) return products_[0]!;
  return b.not(b.negated('nor', products_, owner, column), owner, column);
}

/**
 * The machine's board as a netlist. Refused when the machine cannot have equations (an undefined
 * next state, invalid codes, too many variables), with the reason the Equations tab shows.
 */
export function synthesizeMachine(m: Machine, opts: FsmGenOptions): FsmSynthResult {
  const eqs = machineEquations(m);
  if (!eqs.ok) return { ok: false, reason: eqs.reason };
  const enc = encodeStates(m);
  if (!enc.ok) return { ok: false, reason: enc.errors[0]! };
  const resetCode = enc.codes.get(m.reset)!;
  const dip = opts.build === 'dip';
  const b = new Netlist(opts.logic, dip);

  const inputRef = new Map<string, string>();
  m.inputs.forEach((name, i) => {
    const id = b.add({ id: inputRole(i), kind: 'toggle', column: 'inputs', label: name });
    inputRef.set(name, `${id}.y`);
  });
  const clock =
    opts.clock === 'source'
      ? b.add({
          id: CLOCK_ROLE,
          kind: 'clock',
          column: 'inputs',
          label: 'CLK',
          params: { periodPs: GENERATED_CLOCK_PS },
        })
      : b.add({
          id: CLOCK_ROLE,
          kind: 'button',
          column: 'inputs',
          label: 'CLK',
          params: { bounce: false },
        });
  const reset = b.add({
    id: RESET_ROLE,
    kind: 'button',
    column: 'inputs',
    label: 'RESET',
    params: { bounce: false },
  });
  // The async pins are active low and the button drives high while pressed.
  const resetLow = b.not(`${reset}.y`, 'RESET', 'inputs');

  const flopRef = new Map<string, string>();
  enc.bits.forEach((bit, j) => {
    const presets = resetCode[j] === '1';
    const id = b.add({
      id: flopRole(bit),
      kind: 'dff',
      column: 'flops',
      label: bit,
      params: presets ? { asyncSet: true } : { asyncClear: true },
    });
    flopRef.set(bit, id);
    b.pairComplements(`${id}.q`, `${id}.qn`);
    b.link(`${clock}.y`, `${id}.clk`);
    b.link(resetLow, `${id}.${presets ? 'pre' : 'clr'}`);
  });

  let rail = 0;
  const railPart = (kind: 'vcc' | 'gnd', owner: string, column: FsmColumn) => () =>
    `${b.add({ id: `${owner}_${kind}${++rail}`, kind, column })}.p`;
  const signalFor = (owner: string, column: FsmColumn) => (l: Literal) => {
    const flop = flopRef.get(l.name);
    if (flop) return `${flop}.${l.positive ? 'q' : 'qn'}`;
    const ref = inputRef.get(l.name);
    if (!ref) throw new Error(`no signal for ${l.name}`);
    return l.positive ? ref : b.not(ref, owner, column);
  };
  const build = (eq: Equation, column: FsmColumn) =>
    realize(
      b,
      eq,
      eq.lhs,
      column,
      signalFor(eq.lhs, column),
      { one: railPart('vcc', eq.lhs, column), zero: railPart('gnd', eq.lhs, column) },
      opts.logic,
    );

  eqs.next.forEach((eq) => {
    const bit = `Q${eq.lhs.slice(1)}`;
    b.link(build(eq, 'next'), `${flopRef.get(bit)!}.d`);
  });
  const outBits = outputBitNames(m);
  eqs.outputs.forEach((eq, j) => {
    const ob = outBits[j]!;
    const index = m.outputs.findIndex((o) => o.name === ob.output);
    const led = b.add({ id: ledRole(index, ob.bit), kind: 'led', column: 'leds', label: ob.name });
    b.link(build(eq, 'out'), `${led}.a`);
  });

  const stateBits = enc.bits.map((bit) => `${flopRef.get(bit)!}.q`);
  const net: FsmNetlist = { parts: b.parts, links: b.links, stateBits };
  return { ok: true, net: dip ? packIntoDips(net) : net };
}

interface Section {
  dip: string;
  part: string;
  section: number;
}

/** Gate-level parts into 74LS74s and gate DIPs, every pin a package pin. Designators number the
 *  flip-flop packages first, then the gate packages by part number. */
function packIntoDips(net: FsmNetlist): FsmNetlist {
  const flops = net.parts.filter((p) => p.kind === 'dff');
  const gates = net.parts.filter((p) => DIP_OF[p.kind]);
  const at = new Map<string, Section>();
  let designator = 0;
  const dips: { id: string; part: string; column: FsmColumn; used: Set<number> }[] = [];
  for (let i = 0; i < flops.length; i += 2) {
    const id = `U${++designator}`;
    const dip = { id, part: '74LS74', column: 'flops' as FsmColumn, used: new Set<number>() };
    dips.push(dip);
    flops.slice(i, i + 2).forEach((f, k) => {
      at.set(f.id, { dip: id, part: '74LS74', section: k + 1 });
      dip.used.add(k + 1);
    });
  }
  const packing = packGates(gates.map((g) => ({ path: g.id, part: DIP_OF[g.kind]! })));
  const order = [...packing.dips].sort((a, b) => (a.part < b.part ? -1 : a.part > b.part ? 1 : 0));
  const named = new Map<string, string>();
  for (const d of order) {
    const id = `U${++designator}`;
    named.set(d.id, id);
    const members = d.sections.flatMap((s) => (s ? [net.parts.find((p) => p.id === s)!] : []));
    const column: FsmColumn = members.some((p) => p.column === 'inputs')
      ? 'inputs'
      : members.some((p) => p.column === 'next')
        ? 'next'
        : 'out';
    dips.push({ id, part: d.part, column, used: new Set() });
  }
  for (const g of packing.gates)
    at.set(g.path, {
      dip: named.get(g.dip)!,
      part: DIP_OF[net.parts.find((p) => p.id === g.path)!.kind]!,
      section: g.section,
    });

  const pinName = (s: Section, fn: string): string => {
    const pin = getPackage(s.part)!.pins.find((p) => p.fn === fn && p.gate === s.section);
    if (!pin) throw new Error(`${s.part} has no ${fn} on section ${s.section}`);
    return pin.name;
  };
  const chipPin = (part: string, fn: string): string =>
    getPackage(part)!.pins.find((p) => p.fn === fn)!.name;
  const mapRef = (ref: string): string => {
    const [id, pin] = pinOf(ref);
    const s = at.get(id);
    return s ? `${s.dip}.${pinName(s, pin)}` : ref;
  };

  const parts: FsmPart[] = net.parts.filter((p) => !at.has(p.id));
  const links = net.links.map(([a, b]): [string, string] => [mapRef(a), mapRef(b)]);
  for (const d of dips) {
    parts.push({ id: d.id, kind: 'chip', defId: d.part, column: d.column, label: d.id });
    parts.push({ id: `${d.id}_vcc`, kind: 'vcc', column: d.column });
    parts.push({ id: `${d.id}_gnd`, kind: 'gnd', column: d.column });
    links.push([`${d.id}_vcc.p`, `${d.id}.${chipPin(d.part, 'vcc')}`]);
    links.push([`${d.id}_gnd.p`, `${d.id}.${chipPin(d.part, 'gnd')}`]);
    if (d.part !== '74LS74') continue;
    for (const section of [1, 2]) {
      const s = { dip: d.id, part: d.part, section };
      if (!d.used.has(section)) {
        // A spare half is held still: preset and clear released, data and clock grounded.
        for (const fn of ['pre', 'clr']) links.push([`${d.id}_vcc.p`, `${d.id}.${pinName(s, fn)}`]);
        for (const fn of ['d', 'clk']) links.push([`${d.id}_gnd.p`, `${d.id}.${pinName(s, fn)}`]);
        continue;
      }
      const flop = flops.find(
        (f) => at.get(f.id)?.dip === d.id && at.get(f.id)?.section === section,
      )!;
      // The reset drives one async pin; the other is released, never both on one net.
      const unused = flop.params?.['asyncSet'] ? 'clr' : 'pre';
      links.push([`${d.id}_vcc.p`, `${d.id}.${pinName(s, unused)}`]);
    }
  }
  return { parts, links, stateBits: net.stateBits.map(mapRef) };
}
