// Tie-point netlists: metal strips joined by jumpers (and resistors), and the nets
// checklist measured against the schematic snapshot.

import type { Point } from '../model/types';
import {
  boardHoles,
  holeKey,
  holeWorld,
  isRail,
  partLeads,
  stripOf,
  supplyStrips,
} from './geometry';
import { UnionFind } from '../checks/nets';
import { occupancy } from './placement';
import type { BbPart, Breadboard, Hole, SnapshotNet } from './types';

/** `short` is a net that reaches both supplies. */
export type Supply = 'VCC' | 'GND' | 'short';

export interface TieNet {
  /** Strip ids, sorted. */
  strips: string[];
  supply?: Supply;
}

/** A resistor with one leg on a supply: a weak pull on the net its other leg is on. */
export interface Pull {
  net: number;
  level: 0 | 1;
  resistor: string;
}

export interface TieNetlist {
  nets: TieNet[];
  ofStrip: ReadonlyMap<string, number>;
  /** Pull resistors; always empty on the conductive netlist. */
  pulls: Pull[];
  /** The net a hole's strip belongs to; undefined for a strip nothing touches. */
  netOf(h: Hole): number | undefined;
}

export interface BbNetlists {
  /** Strips joined by jumpers and the supply only. */
  conductive: TieNetlist;
  /** Also through every resistor that is not a pull or across the rails: what the sim runs on. */
  checklist: TieNetlist;
}

export interface BbLead {
  part: BbPart;
  pin: string;
  hole: Hole;
}

type Layout = Pick<Breadboard, 'boards' | 'parts' | 'jumpers'>;

class StripSets {
  private uf = new UnionFind();
  private keys = new Set<string>();

  add(s: string): void {
    this.keys.add(s);
  }

  find(s: string): string {
    this.add(s);
    return this.uf.find(s);
  }

  union(a: string, b: string): void {
    this.add(a);
    this.add(b);
    this.uf.union(a, b);
  }

  strips(): string[] {
    return [...this.keys];
  }
}

const leadsCache = new WeakMap<Layout, BbLead[]>();

/** Every seated lead on a board that exists, in part order. */
export function bbLeads(doc: Layout): BbLead[] {
  const cached = leadsCache.get(doc);
  if (cached) return cached;
  const boards = new Set(doc.boards.map((b) => b.id));
  const out = doc.parts.flatMap((part) =>
    partLeads(part)
      .filter((l) => boards.has(l.hole.board))
      .map((l) => ({ part, pin: l.pin, hole: l.hole })),
  );
  leadsCache.set(doc, out);
  return out;
}

function stripFinder(doc: Layout): (h: Hole) => string | undefined {
  const byId = new Map(doc.boards.map((b) => [b.id, b]));
  return (h) => {
    const board = byId.get(h.board);
    return board ? stripOf(h, board) : undefined;
  };
}

function finish(
  sets: StripSets,
  supply: { vcc: string[]; gnd: string[] },
  strip: (h: Hole) => string | undefined,
): Omit<TieNetlist, 'pulls'> {
  const members = new Map<string, string[]>();
  for (const s of sets.strips()) {
    const root = sets.find(s);
    members.set(root, [...(members.get(root) ?? []), s]);
  }
  const groups = [...members.values()]
    .map((g) => g.sort())
    .sort((a, b) => (a[0]! < b[0]! ? -1 : 1));
  const vcc = new Set(supply.vcc);
  const gnd = new Set(supply.gnd);
  const ofStrip = new Map<string, number>();
  const nets = groups.map((strips, i): TieNet => {
    for (const s of strips) ofStrip.set(s, i);
    const hi = strips.some((s) => vcc.has(s));
    const lo = strips.some((s) => gnd.has(s));
    const net: TieNet = { strips };
    if (hi || lo) net.supply = hi && lo ? 'short' : hi ? 'VCC' : 'GND';
    return net;
  });
  return {
    nets,
    ofStrip,
    netOf: (h) => {
      const s = strip(h);
      return s === undefined ? undefined : ofStrip.get(s);
    },
  };
}

const netlistCache = new WeakMap<Layout, BbNetlists>();

/** Both netlists of a document, computed once per document object. */
export function bbNetlists(doc: Layout): BbNetlists {
  const cached = netlistCache.get(doc);
  if (cached) return cached;
  const strip = stripFinder(doc);
  const supply = supplyStrips(doc.boards);
  const sets = new StripSets();
  for (const s of [...supply.vcc, ...supply.gnd]) sets.add(s);
  for (const s of supply.vcc.slice(1)) sets.union(supply.vcc[0]!, s);
  for (const s of supply.gnd.slice(1)) sets.union(supply.gnd[0]!, s);
  for (const lead of bbLeads(doc)) sets.add(strip(lead.hole)!);
  for (const j of doc.jumpers) {
    const a = strip(j.a);
    const b = strip(j.b);
    if (a === undefined || b === undefined) continue;
    sets.union(a, b);
  }
  const conductive: TieNetlist = { ...finish(sets, supply, strip), pulls: [] };

  const pending: { strip: string; level: 0 | 1; resistor: string }[] = [];
  for (const part of doc.parts) {
    if (part.kind !== 'resistor' || !part.legs) continue;
    const [a, b] = part.legs.map(strip);
    if (a === undefined || b === undefined) continue;
    const railA = conductive.nets[conductive.ofStrip.get(a)!]!.supply;
    const railB = conductive.nets[conductive.ofStrip.get(b)!]!.supply;
    if (railA && railB) continue;
    const rail = railA ?? railB;
    if (rail === 'short') continue;
    if (rail)
      pending.push({ strip: railA ? b : a, level: rail === 'VCC' ? 1 : 0, resistor: part.id });
    else sets.union(a, b);
  }
  const joined = finish(sets, supply, strip);
  const pulls = pending.map((p) => ({
    net: joined.ofStrip.get(p.strip)!,
    level: p.level,
    resistor: p.resistor,
  }));
  const out = { conductive, checklist: { ...joined, pulls } };
  netlistCache.set(doc, out);
  return out;
}

/** The rail a checklist net is held at, by a supply or by a pull resistor. */
function heldAt(nl: TieNetlist, net: number): Set<'VCC' | 'GND'> {
  const out = new Set<'VCC' | 'GND'>();
  const supply = nl.nets[net]!.supply;
  if (supply === 'VCC' || supply === 'short') out.add('VCC');
  if (supply === 'GND' || supply === 'short') out.add('GND');
  for (const p of nl.pulls) if (p.net === net) out.add(p.level === 1 ? 'VCC' : 'GND');
  return out;
}

export type NetState = 'complete' | 'partial' | 'unseated' | 'joined';

export interface NetCheck {
  name: string;
  rail?: 'VCC' | 'GND';
  /** n: every endpoint the snapshot lists. */
  endpoints: number;
  /** k: endpoints already joined (on the rail, for a rail net). */
  joined: number;
  /** Parts with an endpoint here that are not seated, sorted. */
  unseated: string[];
  /** Other snapshot nets this one touches through jumpers alone, by name. */
  joinedTo: string[];
  state: NetState;
  /** Hole pairs that would join the separate groups: empty exactly when nothing is missing. */
  ratsnest: [Hole, Hole][];
}

export interface NetsChecklist {
  nets: NetCheck[];
  complete: number;
  total: number;
}

type ChecklistDoc = Layout & Pick<Breadboard, 'snapshot'>;

const checklistCache = new WeakMap<ChecklistDoc, NetsChecklist>();

interface Group {
  holes: Hole[];
}

/** Nearest hole pair between the joined set and each other group, Prim style; ties by hole key. */
function ratsnest(boards: Layout['boards'], start: Group, rest: Group[]): [Hole, Hole][] {
  const world = new Map<string, Point>();
  const at = (h: Hole) => {
    const key = holeKey(h);
    let p = world.get(key);
    if (!p) world.set(key, (p = holeWorld(boards, h)));
    return p;
  };
  const joined = [...start.holes];
  const left = [...rest];
  const lines: [Hole, Hole][] = [];
  while (left.length > 0) {
    let best = { d: Infinity, from: joined[0]!, to: joined[0]!, group: -1, tie: '' };
    for (const [gi, g] of left.entries()) {
      for (const to of g.holes) {
        for (const from of joined) {
          const a = at(from);
          const b = at(to);
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          const tie = `${holeKey(from)}|${holeKey(to)}`;
          if (d < best.d || (d === best.d && tie < best.tie))
            best = { d, from, to, group: gi, tie };
        }
      }
    }
    if (best.group < 0) break;
    lines.push([best.from, best.to]);
    joined.push(...left[best.group]!.holes);
    left.splice(best.group, 1);
  }
  return lines;
}

/** Free holes on the rails of one polarity, for a rail net's ratsnest to land on. */
function railHoles(doc: Layout, nl: TieNetlist, rail: 'VCC' | 'GND'): Hole[] {
  const used = occupancy(doc);
  const all = doc.boards.flatMap((board) =>
    boardHoles(board).filter((h) => {
      if (!isRail(h.row)) return false;
      const net = nl.ofStrip.get(stripOf(h, board));
      const supply = net === undefined ? undefined : nl.nets[net]!.supply;
      return supply === rail || supply === 'short';
    }),
  );
  const free = all.filter((h) => !used.has(holeKey(h)));
  return free.length > 0 ? free : all;
}

/**
 * The nets checklist and its ratsnest, from one pass: the Nets tab's count, rows
 * and ratsnest lines can never disagree.
 */
export function netsChecklist(doc: ChecklistDoc): NetsChecklist {
  const cached = checklistCache.get(doc);
  if (cached) return cached;
  const { conductive, checklist } = bbNetlists(doc);
  const leadHole = new Map<string, Hole>();
  for (const l of bbLeads(doc)) leadHole.set(`${l.part.id}.${l.pin}`, l.hole);

  const touches = doc.snapshot.nets.map((net) => {
    const set = new Set<number>();
    for (const e of net.endpoints) {
      const h = leadHole.get(`${e.part}.${e.pin}`);
      const n = h && conductive.netOf(h);
      if (n !== undefined) set.add(n);
    }
    if (net.rail) {
      conductive.nets.forEach((t, i) => {
        if (t.supply === net.rail || t.supply === 'short') set.add(i);
      });
    }
    return set;
  });

  const nets = doc.snapshot.nets.map((net, i): NetCheck => {
    const joinedTo = doc.snapshot.nets
      .filter((_, j) => j !== i && [...touches[j]!].some((n) => touches[i]!.has(n)))
      .map((other) => other.name);
    return checkNet(doc, net, leadHole, checklist, joinedTo);
  });
  const result = {
    nets,
    complete: nets.filter((n) => n.state === 'complete').length,
    total: nets.length,
  };
  checklistCache.set(doc, result);
  return result;
}

function checkNet(
  doc: ChecklistDoc,
  net: SnapshotNet,
  leadHole: ReadonlyMap<string, Hole>,
  nl: TieNetlist,
  joinedTo: string[],
): NetCheck {
  const unseated = new Set<string>();
  const groups = new Map<number, Group>();
  const order: number[] = [];
  for (const e of net.endpoints) {
    const h = leadHole.get(`${e.part}.${e.pin}`);
    if (!h) {
      unseated.add(e.part);
      continue;
    }
    const n = nl.netOf(h)!;
    let g = groups.get(n);
    if (!g) {
      groups.set(n, (g = { holes: [] }));
      order.push(n);
    }
    g.holes.push(h);
  }

  let joined: number;
  let lines: [Hole, Hole][];
  if (net.rail) {
    const rail = net.rail;
    const off = order.filter((n) => !heldAt(nl, n).has(rail));
    joined = order
      .filter((n) => !off.includes(n))
      .reduce((sum, n) => sum + groups.get(n)!.holes.length, 0);
    lines =
      off.length > 0
        ? ratsnest(
            doc.boards,
            { holes: railHoles(doc, nl, rail) },
            off.map((n) => groups.get(n)!),
          )
        : [];
  } else {
    joined = Math.max(0, ...order.map((n) => groups.get(n)!.holes.length));
    const [first, ...rest] = order.map((n) => groups.get(n)!);
    lines = first ? ratsnest(doc.boards, first, rest) : [];
  }

  const state: NetState =
    joinedTo.length > 0
      ? 'joined'
      : unseated.size > 0
        ? 'unseated'
        : lines.length > 0
          ? 'partial'
          : 'complete';
  return {
    name: net.name,
    ...(net.rail ? { rail: net.rail } : {}),
    endpoints: net.endpoints.length,
    joined,
    unseated: [...unseated].sort(),
    joinedTo,
    state,
    ratsnest: lines,
  };
}
