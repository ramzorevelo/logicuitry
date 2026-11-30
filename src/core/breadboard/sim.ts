// The breadboard's own simulation: its tie-point netlist rebuilt as an ordinary
// board of built-in package chips, so a miswire misbehaves as it would on the bench.

import { compile, type CompiledCircuit } from '../model/compile';
import { DEFAULT_RUN_SPEED, type Board, type Component, type Wire } from '../model/types';
import { lowerCircuit, lowerLibrary } from '../gates/lower';
import { builtinChipLibrary, getPackage } from '../parts/packages';
import { partLeads } from './geometry';
import { bbNetlists } from './netlist';
import type { Breadboard, DipPart, Hole } from './types';

export interface BbLedRead {
  anode: string | null;
  cathode: string | null;
}

export interface BbSim {
  board: Board;
  /** Checklist net index to the net path its value is read from; null where no lead or supply is. */
  netPaths: (string | null)[];
  /** Part id to the primitive path of its held source: a toggle (1 joins the common to leg 3) or a button. */
  sources: Map<string, string>;
  /** Read paths per LED; lit is anode 1 and cathode 0, which the view decides. */
  leds: Map<string, BbLedRead>;
}

/** Helper parts carry no delay, so a breadboard times exactly like its chips. */
const STRUCTURAL = { delay: 'none' } as const;

/** The VCC and GND pin numbers of a package, from its pinout. */
export function powerPins(part: string): { vcc: number; gnd: number } | undefined {
  const pins = getPackage(part)?.pins;
  const vcc = pins?.find((p) => p.fn === 'vcc')?.pin;
  const gnd = pins?.find((p) => p.fn === 'gnd')?.pin;
  return vcc !== undefined && gnd !== undefined ? { vcc, gnd } : undefined;
}

/** A seated DIP whose VCC pin is on GND and GND pin on VCC: turned round on the board. */
export function isReversed(doc: Breadboard, part: DipPart): boolean {
  const power = powerPins(part.part);
  if (!power) return false;
  const { checklist } = bbNetlists(doc);
  const supplyAt = (pin: number) => {
    const lead = partLeads(part).find((l) => l.pin === String(pin));
    const net = lead && checklist.netOf(lead.hole);
    return net === undefined ? undefined : checklist.nets[net]!.supply;
  };
  return supplyAt(power.vcc) === 'GND' && supplyAt(power.gnd) === 'VCC';
}

/** The breadboard as a schematic board, with how to read and drive it. */
export function buildSimBoard(doc: Breadboard): BbSim {
  const { checklist } = bbNetlists(doc);
  const lib = builtinChipLibrary();
  const components: Component[] = [];
  const wires: Wire[] = [];
  const pin = (component: string, name: string) => ({ kind: 'pin', component, pin: name }) as const;
  const join = (a: Wire['a'], b: Wire['b']) =>
    wires.push({ id: `bbw${wires.length + 1}`, a, b, points: [] });
  const add = (c: Omit<Component, 'pos'>) => components.push({ ...c, pos: { x: 0, y: 0 } });

  const netPaths: (string | null)[] = checklist.nets.map(() => null);
  const hubOf = (net: number) => {
    const id = `bb_net${net}`;
    if (netPaths[net] === null) {
      add({ id, kind: 'probe', label: id });
      netPaths[net] = `main/${id}`;
    }
    return pin(id, 'a');
  };
  const netAt = (h: Hole) => checklist.netOf(h)!;
  const hubAt = (h: Hole) => hubOf(netAt(h));
  // A bench supply is stiff: whatever reads a rail reads the supply itself, so an output
  // fighting a rail shows X on that strip without browning out every chip on the board.
  const readAt = (h: Hole) => {
    const supply = checklist.nets[netAt(h)]!.supply;
    const end = hubAt(h);
    if (supply !== 'VCC' && supply !== 'GND') return end;
    const id = supply === 'VCC' ? 'bb_supply_vcc' : 'bb_supply_gnd';
    if (!components.some((c) => c.id === id)) add({ id, kind: supply === 'VCC' ? 'vcc' : 'gnd' });
    return pin(id, 'p');
  };

  checklist.nets.forEach((net, i) => {
    if (net.supply === 'VCC' || net.supply === 'short') {
      add({ id: 'bb_vcc', kind: 'vcc' });
      join(pin('bb_vcc', 'p'), hubOf(i));
    }
    if (net.supply === 'GND' || net.supply === 'short') {
      add({ id: 'bb_gnd', kind: 'gnd' });
      join(pin('bb_gnd', 'p'), hubOf(i));
    }
  });

  /** A one-way contact: `from`'s value onto `to` while `enable` is 1. Nothing when both are one net. */
  const contact = (id: string, from: Hole, to: Hole, enable: Wire['a']) => {
    hubAt(from);
    hubAt(to);
    if (netAt(from) === netAt(to)) return;
    add({ id, kind: 'tristate', params: STRUCTURAL });
    join(enable, pin(id, 'en'));
    join(readAt(from), pin(id, 'a'));
    join(pin(id, 'y'), hubAt(to));
  };

  const sources = new Map<string, string>();
  const leds = new Map<string, BbLedRead>();
  for (const part of doc.parts) {
    const leads = partLeads(part).filter((l) => checklist.netOf(l.hole) !== undefined);
    if (leads.length === 0) continue;
    const at = (p: string) => leads.find((l) => l.pin === p)?.hole;
    switch (part.kind) {
      case 'dip': {
        const pkg = getPackage(part.part);
        const def = lib.get(part.part);
        if (!pkg || !def) break;
        add({ id: part.id, kind: 'chip', defId: def.id, label: part.id });
        const names = new Map(pkg.pins.map((p) => [String(p.pin), p.name]));
        const driving = new Set(def.pins.filter((p) => p.dir !== 'in').map((p) => p.name));
        for (const l of leads) {
          const name = names.get(l.pin)!;
          join(driving.has(name) ? hubAt(l.hole) : readAt(l.hole), pin(part.id, name));
        }
        if (!isReversed(doc, part)) break;
        // SPEC: reverse-powered silicon drives nothing defined, so each output reads X.
        const outputs = new Set(def.pins.filter((p) => p.dir === 'out').map((p) => p.name));
        for (const p of pkg.pins) {
          const hole = at(String(p.pin));
          if (!outputs.has(p.name) || !hole) continue;
          const id = `bb_x_${part.id}_${p.pin}`;
          add({ id, kind: 'tristate', params: STRUCTURAL });
          join(pin(id, 'y'), hubAt(hole));
        }
        break;
      }
      case 'switch': {
        const [t1, common, t3] = [at('1'), at('2'), at('3')];
        if (!t1 || !common || !t3) break;
        const sw = `bb_sw_${part.id}`;
        const inv = `bb_swn_${part.id}`;
        add({ id: sw, kind: 'toggle', params: { width: 1 } });
        add({ id: inv, kind: 'not', params: STRUCTURAL });
        join(pin(sw, 'y'), pin(inv, 'a'));
        contact(`bb_swa_${part.id}`, t1, common, pin(inv, 'y'));
        contact(`bb_swb_${part.id}`, t3, common, pin(sw, 'y'));
        sources.set(part.id, `main/${sw}`);
        break;
      }
      case 'button': {
        const [leg1, leg2] = [at('1'), at('2')];
        if (!leg1 || !leg2) break;
        const onRail = (h: Hole) => checklist.nets[netAt(h)]!.supply !== undefined;
        const fromLeg2 = !onRail(leg1) && onRail(leg2);
        const bt = `bb_bt_${part.id}`;
        add({ id: bt, kind: 'button' });
        contact(`bb_btg_${part.id}`, fromLeg2 ? leg2 : leg1, fromLeg2 ? leg1 : leg2, pin(bt, 'y'));
        sources.set(part.id, `main/${bt}`);
        break;
      }
      case 'led': {
        const a = at('A');
        const k = at('K');
        if (a) hubAt(a);
        if (k) hubAt(k);
        leds.set(part.id, {
          anode: a ? netPaths[checklist.netOf(a)!]! : null,
          cathode: k ? netPaths[checklist.netOf(k)!]! : null,
        });
        break;
      }
      case 'resistor':
        for (const l of leads) hubAt(l.hole);
        break;
    }
  }

  for (const p of checklist.pulls) {
    const id = `bb_pull_${p.resistor}`;
    add({ id, kind: p.level === 1 ? 'pullup' : 'pulldown' });
    join(pin(id, 'p'), hubOf(p.net));
  }

  const board: Board = {
    format: 'lcir.board',
    formatVersion: 17,
    id: `${doc.id}:breadboard`,
    name: doc.name,
    components,
    wires,
    junctions: [],
    probes: [],
    view: { x: 0, y: 0, zoom: 1 },
    timing: doc.timing,
    runSpeed: DEFAULT_RUN_SPEED,
  };
  return { board, netPaths, sources, leds };
}

/** Compiled as the Circuit workbench compiles, except that shorts and fighting pulls settle to X. */
export function compileBreadboard(sim: BbSim): CompiledCircuit {
  return compile(lowerCircuit(sim.board), lowerLibrary(builtinChipLibrary()), {
    resolveConflicts: true,
  });
}
