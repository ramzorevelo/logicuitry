import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Equation } from '../../../core/fsm/equations';
import type { Machine } from '../../../core/fsm/types';
import {
  defaultKmapMetrics,
  drawKmap,
  layoutKmap,
  scaledKmapMetrics,
  type KmapGroupDraw,
} from '../../../render/kmap';
import { readTheme } from '../../../render/theme';
import { sizeCanvas, watchBackingScale } from '../../canvasBacking';
import { useThemeRevision } from '../../theme/useThemeRevision';
import { equationsOf } from '../statesDerived';
import { equationKmap, noKmapReason } from '../statesPanelModel';

const KMAP_PAD = 8;

/** Minimized next-state and output equations; the selected one shows its K-map. */
export function EquationsTab({ m }: { m: Machine }) {
  const eqs = equationsOf(m);
  const [picked, setPicked] = useState<string | null>(null);
  if (!eqs.ok) return <div className="sp-status sp-status--warn">{eqs.reason}</div>;
  const all = [...eqs.next, ...eqs.outputs];
  const shown = all.find((e) => e.lhs === picked) ?? all[0];
  const row = (e: Equation) => (
    <button
      key={e.lhs}
      type="button"
      className="sp-eq"
      aria-pressed={e === shown}
      onClick={() => setPicked(e.lhs)}
    >
      <span className="sp-eq__lhs">{e.lhs}</span> = {e.text}
      {e.notProven && <span className="sp-muted"> (best found, not proven minimal)</span>}
    </button>
  );
  return (
    <div className="sp-row sp-row--wide">
      <div className="sp-col">
        <span className="sp-note">
          Next state (D = Q at the next edge), minimized over{' '}
          {m.encoding.kind === 'onehot' ? 'the arrows' : 'state bits and inputs'}
        </span>
        <div className="sp-eqs">{eqs.next.map(row)}</div>
        <span className="sp-note">Outputs</span>
        <div className="sp-eqs">{eqs.outputs.map(row)}</div>
      </div>
      {shown && (
        <div className="sp-col">
          <span className="sp-note">K-map for {shown.lhs}</span>
          <EquationKmapCanvas eq={shown} />
        </div>
      )}
    </div>
  );
}

function EquationKmapCanvas({ eq }: { eq: Equation }) {
  const kmap = useMemo(() => equationKmap(eq), [eq]);
  const themeRev = useThemeRevision();
  // Drawn in px, so it follows presentation's root font scale by hand.
  const scale = useMemo(() => {
    void themeRev;
    return parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;
  }, [themeRev]);
  const layout = useMemo(() => {
    if (!kmap) return null;
    const metrics = scale === 1 ? defaultKmapMetrics : scaledKmapMetrics(scale);
    return layoutKmap(kmap.grid, KMAP_PAD / 2, KMAP_PAD / 2, metrics);
  }, [kmap, scale]);
  const ref = useRef<HTMLCanvasElement>(null);
  const draw = useCallback(() => {
    const canvas = ref.current;
    if (!canvas || !kmap || !layout) return;
    const w = layout.width + KMAP_PAD;
    const h = layout.height + KMAP_PAD;
    const ctx = sizeCanvas(canvas, w, h);
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const groups: KmapGroupDraw[] = kmap.groups.map((minterms, i) => ({
      minterms,
      style: 'user',
      color: i,
      inset: i,
    }));
    const names = new Map(eq.table!.vars.map((v) => [v, v]));
    drawKmap(ctx, readTheme(), layout, { names, outName: eq.lhs, groups });
  }, [kmap, layout, eq]);
  useEffect(() => {
    draw();
  }, [draw, themeRev]);
  useEffect(() => watchBackingScale(draw), [draw]);
  if (!kmap) return <span className="sp-note">{noKmapReason(eq)}</span>;
  return <canvas ref={ref} className="sp-kmap" aria-label={`K-map for ${eq.lhs}`} />;
}
