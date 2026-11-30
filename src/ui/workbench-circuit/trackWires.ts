import type { Board, WireEnd } from '../../core/model/types';
import { componentPaths, type CompiledCircuit } from '../../core/model/compile';
import { pinNet } from '../../core/model/pinNet';
import { netWiresOf } from '../../core/gates/netGraph';
import { trackList } from '../../core/timing/traceView';

/** A bus lane row is `<track>#<bit>`; it lights its whole bus. */
const LANE_SUFFIX = /#\d+$/;

let memo: {
  board: Board;
  compiled: CompiledCircuit;
  path: string;
  wires: Set<string> | undefined;
} | null = null;

/** Every wire on the net a waveform track observes. Seeds are the wires with a
 *  pin on that net; their joined runs follow, so junction-to-junction trunks
 *  light too. Memoised: the canvas asks once per frame while a track is hovered. */
export function trackWireIds(
  board: Board,
  compiled: CompiledCircuit,
  path: string,
): Set<string> | undefined {
  if (memo?.board === board && memo.compiled === compiled && memo.path === path) return memo.wires;
  const base = path.replace(LANE_SUFFIX, '');
  const net = trackList(board, compiled).find((t) => t.path === base)?.net;
  let wires: Set<string> | undefined;
  if (net !== undefined) {
    const paths = componentPaths(board, 'main/');
    const byId = new Map(board.components.map((c) => [c.id, c]));
    const onNet = (end: WireEnd) => {
      if (end.kind !== 'pin') return false;
      const comp = byId.get(end.component);
      return !!comp && pinNet(compiled, comp, end.pin, 'main/', paths.get(comp.id)) === net;
    };
    const seeds = new Set(board.wires.filter((w) => onNet(w.a) || onNet(w.b)).map((w) => w.id));
    wires = netWiresOf(board, seeds);
  }
  memo = { board, compiled, path, wires };
  return wires;
}

/** The track observing `net`, first in board order, as the panel names it. */
export function trackPathOfNet(
  board: Board,
  compiled: CompiledCircuit,
  net: number,
): string | undefined {
  return trackList(board, compiled).find((t) => t.net === net)?.path;
}
