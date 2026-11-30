import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { stepHighlight } from '../../../core/lesson';
import type { LessonStep } from '../../../core/model/types';
import { rasterize } from '../../export/exportRender';
import { schematicPicture } from '../../export/schematicPicture';
import { sharedTheme } from '../../theme/sharedTheme';
import { useThemeRevision } from '../../theme/useThemeRevision';
import { useCircuitStore } from '../../workbench-circuit/circuitStore';
import type { StepFrames } from './stepFrames';

/** Redraw steps in CSS px: a splitter drag repaints a card only every this many pixels. */
const WIDTH_STEP = 16;

function useDevicePixelRatio(): number {
  const [dpr, setDpr] = useState(() => window.devicePixelRatio || 1);
  useEffect(() => {
    // A window moved to another monitor changes the ratio without a resize.
    const query = window.matchMedia(`(resolution: ${dpr}dppx)`);
    const onChange = () => setDpr(window.devicePixelRatio || 1);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [dpr]);
  return dpr;
}

/** The board at one step, drawn once the card first scrolls into view. */
export function StepThumb({
  index,
  step,
  frames,
}: {
  index: number;
  step: LessonStep;
  frames: StepFrames;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  const [width, setWidth] = useState(0);
  const board = useCircuitStore((s) => s.board);
  const chipLib = useCircuitStore((s) => s.chipLib);
  const themeRev = useThemeRevision();
  // Not the whole revision: it carries the `powered` class, and a power flip would repaint every card.
  const paintKey = useMemo(() => {
    const root = document.documentElement;
    const cls = (c: string) => (root.classList.contains(c) ? c : '');
    return `${root.getAttribute('data-theme') ?? ''}|${cls('presentation')}|${cls('thin-strokes')}`;
  }, [themeRev]);
  const dpr = useDevicePixelRatio();
  useSyncExternalStore(frames.subscribe, frames.getVersion);
  const frame = frames.frame(index);
  const highlightKey = useMemo(() => stepHighlight(step).join('|'), [step]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        setSeen(true);
        io.disconnect();
      }
    });
    io.observe(el);
    const ro = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width ?? 0;
      setWidth(Math.ceil(w / WIDTH_STEP) * WIDTH_STEP);
    });
    ro.observe(el);
    return () => {
      io.disconnect();
      ro.disconnect();
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !seen || !frame || width === 0) return;
    const height = Math.round((width * 9) / 16);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const theme = sharedTheme();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = theme.colors.paper;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const picture = schematicPicture(theme, board, chipLib, {
      grid: false,
      signals: frame.signals ?? undefined,
      lessonHighlight: new Set(highlightKey ? highlightKey.split('|') : []),
    });
    if (!picture) return;
    // Not drawn straight in: renderBoard sets its own transform, so an offset to centre is lost.
    const raster = rasterize(
      picture,
      Math.min(width / picture.width, height / picture.height) * dpr,
    );
    if (!raster) return;
    const { canvas: img } = raster;
    ctx.drawImage(img, (canvas.width - img.width) / 2, (canvas.height - img.height) / 2);
  }, [seen, frame, width, dpr, board, chipLib, paintKey, highlightKey]);

  return (
    <canvas
      ref={canvasRef}
      className={`lesson-thumb${frame ? '' : ' lesson-thumb--pending'}`}
      aria-hidden="true"
    />
  );
}
