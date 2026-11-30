import { machineChecks } from '../../core/fsm/check';
import { encodeStates } from '../../core/fsm/encode';
import { stateName } from '../../core/fsm/machine';
import { outputTable, stateTable, type NextCell } from '../../core/fsm/table';
import type { Machine } from '../../core/fsm/types';
import { diagramTextScale, drawMachine } from '../../render/fsm/draw';
import { machineBounds } from '../../render/fsm/geometry';
import type { Theme } from '../../render/theme';
import { drawTruthTable, layoutTruthTable, type TableModel } from '../../render/truthTable';
import type { ExportPicture } from './exportPicture';

/** World units of blank paper around the drawing. */
const MARGIN = 24;
const TABLE_GAP = 24;

/** The whole diagram at 1:1, framed by its bounds; no selection, no step highlight. */
export function machineDiagramPicture(theme: Theme, m: Machine): ExportPicture | null {
  if (m.states.length === 0) return null;
  const ts = diagramTextScale(theme);
  const b = machineBounds(m, ts);
  const width = Math.ceil(b.w + 2 * MARGIN);
  const height = Math.ceil(b.h + 2 * MARGIN);
  const enc = encodeStates(m);
  const checks = machineChecks(m);
  return {
    width,
    height,
    draw: (ctx) => {
      // drawMachine sets its own transform, so the rasteriser's scale comes in as `scale`.
      const scale = ctx.getTransform().a;
      drawMachine(
        ctx,
        {
          machine: m,
          codes: enc.ok ? enc.codes : null,
          current: null,
          lastArrow: null,
          selection: null,
          failing: new Set(checks.flatMap((c) => (c.stateId ? [c.stateId] : []))),
          badArrows: new Set(
            checks.flatMap((c) => (c.kind === 'parse' && c.arrowId ? [c.arrowId] : [])),
          ),
          draft: null,
          viewport: { panX: b.x - MARGIN, panY: b.y - MARGIN, zoom: 1 },
          size: { w: width, h: height },
          scale,
        },
        theme,
      );
    },
  };
}

const nextText = (m: Machine, cell: NextCell): string =>
  cell.kind === 'state' ? stateName(m, cell.id) : cell.kind === 'dc' ? 'X' : '?';

/** H&H-style compact symbolic next-state table: S, inputs | S', and Mealy outputs. */
export function machineStateTableModel(m: Machine): TableModel {
  const rows = stateTable(m, { compact: true }).map((r) => [
    r.stateId ? stateName(m, r.stateId) : r.code,
    ...r.inputs.split(''),
    nextText(m, r.next),
    ...(m.type === 'mealy' ? m.outputs.map((_, i) => r.outputs?.[i] ?? '?') : []),
  ]);
  return {
    headings: ['S', ...m.inputs, "S'", ...(m.type === 'mealy' ? m.outputs.map((o) => o.name) : [])],
    inputCount: 1 + m.inputs.length,
    rows,
  };
}

/** Moore's output table, one row per state; null for Mealy. */
export function machineOutputTableModel(m: Machine): TableModel | null {
  if (m.type !== 'moore') return null;
  return {
    headings: ['S', ...m.outputs.map((o) => o.name)],
    inputCount: 1,
    rows: outputTable(m).map((r) => [stateName(m, r.stateId), ...r.outputs]),
  };
}

/** The next-state table, with Moore's output table beside it. */
export function machineTablePicture(theme: Theme, m: Machine): ExportPicture {
  const next = machineStateTableModel(m);
  const out = machineOutputTableModel(m);
  const a = layoutTruthTable(next, theme);
  const b = out ? layoutTruthTable(out, theme) : null;
  const width = a.width + (b ? TABLE_GAP + b.width : 0);
  const height = Math.max(a.height, b?.height ?? 0);
  return {
    width,
    height,
    draw: (ctx) => {
      ctx.fillStyle = theme.colors.surface;
      ctx.fillRect(0, 0, width, height);
      drawTruthTable(ctx, theme, a, next);
      if (!b || !out) return;
      ctx.save();
      ctx.translate(a.width + TABLE_GAP, 0);
      drawTruthTable(ctx, theme, b, out);
      ctx.restore();
    },
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Both tables as text for Copy as table and the ZIP's CSV. */
export function machineTableText(m: Machine): { tsv: string; csv: string; html: string } {
  const models = [machineStateTableModel(m), machineOutputTableModel(m)].filter(
    (t): t is TableModel => t !== null,
  );
  const lines = (sep: string) =>
    models.map((t) => [t.headings, ...t.rows].map((r) => r.join(sep)).join('\n')).join('\n\n');
  const csvCell = (c: string) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  const csv = models
    .map((t) => [t.headings, ...t.rows].map((r) => r.map(csvCell).join(',')).join('\n'))
    .join('\n\n');
  const html = models
    .map(
      (t) =>
        `<table><tr>${t.headings.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${t.rows
          .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`)
          .join('')}</table>`,
    )
    .join('<br>');
  return { tsv: lines('\t'), csv, html };
}
