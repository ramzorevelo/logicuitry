// Breadboard checks: what a bench would punish, in the Checks tab's row shape.
// Warnings never block; the board still simulates.

import { checkSeverity, spareText, type CheckKind, type CheckRow } from '../checks/checks';
import { builtinChipLibrary, getPackage } from '../parts/packages';
import { dipPinCountOf, holeLabel, isRail, isSeated, partLeads, stripOf } from './geometry';
import { bbLeads, bbNetlists, netsChecklist, type TieNetlist } from './netlist';
import { isReversed, powerPins } from './sim';
import type { BbPart, Breadboard, DipPart, Hole } from './types';

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

/** Package pin numbers that drive: outputs and bidirectional pins. */
function drivingPins(part: string): Set<string> {
  const def = builtinChipLibrary().get(part);
  const pkg = getPackage(part);
  if (!def || !pkg) return new Set();
  const driving = new Set(
    def.pins.filter((p) => p.dir === 'out' || p.dir === 'inout').map((p) => p.name),
  );
  return new Set(pkg.pins.filter((p) => driving.has(p.name)).map((p) => String(p.pin)));
}

const shown = (part: BbPart) => (part.kind === 'dip' ? `${part.id} ${part.part}` : part.id);

/** Every check row, hidden or not, in severity order. */
export function breadboardCheckRows(doc: Breadboard): CheckRow[] {
  const rows: CheckRow[] = [];
  const row = (
    kind: CheckKind,
    id: string,
    title: string,
    detail: string,
    components: string[],
  ): void => {
    const severity = checkSeverity(kind);
    rows.push({
      id,
      kind,
      severity,
      title,
      detail,
      // An error is a fact about the build, not a choice to silence.
      keys: severity === 'error' ? [] : [id],
      components,
      wires: [],
      pins: [],
    });
  };
  const { conductive, checklist } = bbNetlists(doc);
  const multiBoard = doc.boards.length > 1;
  const leads = bbLeads(doc);
  const leadsPerNet = new Map<number, number>();
  for (const l of leads) {
    const n = conductive.netOf(l.hole)!;
    leadsPerNet.set(n, (leadsPerNet.get(n) ?? 0) + 1);
  }
  const outputsOf = new Map<string, Set<string>>();
  const drives = (nl: TieNetlist, net: number) =>
    leads.some((l) => {
      if (nl.netOf(l.hole) !== net) return false;
      if (l.part.kind === 'switch') return l.pin === '2';
      if (l.part.kind !== 'dip') return false;
      let pins = outputsOf.get(l.part.part);
      if (!pins) outputsOf.set(l.part.part, (pins = drivingPins(l.part.part)));
      return pins.has(l.pin);
    });
  const supplyOf = (nl: TieNetlist, h: Hole) => nl.nets[nl.netOf(h)!]!.supply;

  for (const part of doc.parts) {
    if (!isSeated(part)) continue;
    if (part.kind === 'dip') dipRows(doc, part, row, conductive, leadsPerNet);
    if (part.kind === 'led') {
      const [anode, cathode] = part.legs!;
      const high = supplyOf(conductive, anode);
      const low = supplyOf(conductive, cathode);
      const sourced =
        high === 'VCC' || high === 'short' || drives(conductive, conductive.netOf(anode)!);
      const sunk =
        low === 'GND' || low === 'short' || drives(conductive, conductive.netOf(cathode)!);
      if (sourced && sunk)
        row(
          'ledResistor',
          `ledResistor:${part.id}`,
          `${part.id} has no series resistor`,
          'A real LED needs one to limit its current.',
          [part.id],
        );
    }
    if (part.kind === 'button') {
      const rails = part.legs!.map((h) => supplyOf(checklist, h));
      const from = !rails[0] && rails[1] ? 1 : 0;
      const gated = checklist.netOf(from === 0 ? part.legs![1] : part.legs![0])!;
      const held =
        checklist.nets[gated]!.supply !== undefined ||
        checklist.pulls.some((p) => p.net === gated) ||
        drives(checklist, gated);
      if (!held)
        row(
          'buttonFloat',
          `buttonFloat:${part.id}`,
          `${part.id}: input floats when released`,
          rails[from] === 'VCC'
            ? 'Add a pull-down resistor.'
            : rails[from] === 'GND'
              ? 'Add a pull-up resistor.'
              : 'Add a pull-up or pull-down resistor.',
          [part.id],
        );
    }
    const unfed = partLeads(part).find(
      (l) => isRail(l.hole.row) && supplyOf(conductive, l.hole) === undefined,
    );
    if (unfed)
      row(
        'railGap',
        `railGap:${part.id}`,
        `${shown(part)} is on an unfed rail half`,
        `${holeLabel(unfed.hole, multiBoard)}: bridge the rail gap with a jumper.`,
        [part.id],
      );
  }

  const { nets } = netsChecklist(doc);
  nets.forEach((a, i) => {
    for (const b of nets.slice(i + 1)) {
      if (!a.joinedTo.includes(b.name)) continue;
      const supply = a.rail !== undefined && b.rail !== undefined;
      row(
        'joined',
        `joined:${a.name}|${b.name}`,
        `${a.name} and ${b.name} are joined on the breadboard`,
        supply
          ? 'A short across the supply.'
          : 'A jumper joins two nets the schematic keeps apart.',
        [],
      );
    }
  });

  for (const part of doc.parts)
    if (!isSeated(part))
      row(
        'unseated',
        `unseated:${part.id}`,
        `${shown(part)} is not seated`,
        'It is still in the tray.',
        [part.id],
      );

  return rows.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

function dipRows(
  doc: Breadboard,
  part: DipPart,
  row: (kind: CheckKind, id: string, title: string, detail: string, components: string[]) => void,
  conductive: TieNetlist,
  leadsPerNet: ReadonlyMap<number, number>,
): void {
  const pkg = getPackage(part.part);
  const power = powerPins(part.part);
  if (!pkg || !power) return;
  const board = doc.boards.find((b) => b.id === part.seat!.board);
  if (!board) return;
  const holes = new Map(partLeads(part).map((l) => [l.pin, l.hole]));
  const hole = (pin: number) => holes.get(String(pin))!;
  const n = dipPinCountOf(pkg.package);

  for (let k = 1; k <= n / 2; k++) {
    if (stripOf(hole(k), board) !== stripOf(hole(n + 1 - k), board)) continue;
    row(
      'straddle',
      `straddle:${part.id}`,
      `${shown(part)} does not straddle the channel`,
      'Opposite pins share a strip, so each pair is shorted.',
      [part.id],
    );
    break;
  }

  if (isReversed(doc, part)) {
    row(
      'backwards',
      `backwards:${part.id}`,
      `${shown(part)} looks seated backwards`,
      `Pin ${power.vcc} on GND, pin ${power.gnd} on VCC.`,
      [part.id],
    );
  } else {
    const supply = (pin: number) => conductive.nets[conductive.netOf(hole(pin))!]!.supply;
    const off = [
      { pin: power.vcc, rail: 'VCC' },
      { pin: power.gnd, rail: 'GND' },
    ].filter((p) => supply(p.pin) !== p.rail && supply(p.pin) !== 'short');
    if (off.length > 0)
      row(
        'unpowered',
        `unpowered:${part.id}`,
        `${shown(part)} is not powered`,
        off.length > 1
          ? `Pins ${off[0]!.pin} (VCC) and ${off[1]!.pin} (GND) are off their rails.`
          : `Pin ${off[0]!.pin} (${off[0]!.rail}) is off its rail.`,
        [part.id],
      );
  }

  const owned = new Map<number, number[]>();
  for (const p of pkg.pins)
    if (typeof p.gate === 'number') owned.set(p.gate, [...(owned.get(p.gate) ?? []), p.pin]);
  if (owned.size < 2) return;
  const alone = (pin: number) => {
    const net = conductive.netOf(hole(pin))!;
    return leadsPerNet.get(net) === 1 && conductive.nets[net]!.supply === undefined;
  };
  const spare = [...owned]
    .filter(([, pins]) => pins.every(alone))
    .map(([section]) => section)
    .sort((a, b) => a - b);
  if (spare.length === 0) return;
  const text = spareText(shown(part), part.part, spare);
  row('spare', `spare:${part.id}`, text.title, text.detail, [part.id]);
}

/** Rows split by the document's hidden keys, as the Checks tab lists them. */
export function breadboardChecks(doc: Breadboard): { shown: CheckRow[]; hidden: CheckRow[] } {
  const hidden = new Set(doc.hiddenChecks ?? []);
  const rows = breadboardCheckRows(doc);
  const isHidden = (r: CheckRow) => r.keys.some((k) => hidden.has(k));
  return { shown: rows.filter((r) => !isHidden(r)), hidden: rows.filter(isHidden) };
}
