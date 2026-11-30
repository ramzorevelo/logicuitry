import { useEffect, useRef, useState } from 'react';
import { machineChecks } from '../../core/fsm/check';
import {
  addArrow,
  addState,
  deleteItems,
  moveState,
  reattachArrow,
  setBend,
  setLoopAngle,
} from '../../core/fsm/edit';
import { encodeStates } from '../../core/fsm/encode';
import { compileConditions } from '../../core/fsm/machine';
import type { Machine } from '../../core/fsm/types';
import { diagramTextScale, drawMachine, type ArrowDraft } from '../../render/fsm/draw';
import {
  STATE_RADIUS,
  bendToward,
  fanOffsets,
  hitTest,
  loopAngleToward,
  machineBounds,
  snapToGrid,
  stateAt,
} from '../../render/fsm/geometry';
import { hitRadius } from '../../render/hitTest';
import { screenToWorld, type Vec2, type Viewport } from '../../render/scene';
import { CanvasEditor, type CanvasEdit } from './CanvasEditor';
import { readTheme, type Theme } from '../../render/theme';
import { backingScale, watchBackingScale } from '../canvasBacking';
import { useCompact } from '../compact';
import { modalKeysHeld } from '../modalKeys';
import { keyBelongsElsewhere } from '../panelKeys';
import { isTouchEvent } from '../pointerKind';
import {
  initialGestureState,
  reduceGesture,
  type GestureState,
} from '../workbench-circuit/touchGestures';
import { activeTab, useStatesStore, type StatesTool } from './statesStore';
import { tapTarget } from './tapTarget';
import './statesCanvas.css';

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 4;
const FIT_MAX_ZOOM = 1.5;
const FIT_MARGIN = 24;
const DRAG_SLOP = 3;
const TOOL_KEYS: Record<string, StatesTool> = { '1': 'select', '2': 'state', '3': 'arrow' };
/** Arrow tool: a press this far in from a state's edge starts an arrow; deeper in, it moves. */
const RIM_SHARE = 0.35;
const RIM_MIN_PX = 6;
const DOUBLE_TAP_MS = 350;

type Drag =
  | { kind: 'pan'; lastX: number; lastY: number }
  | { kind: 'move'; id: string; dx: number; dy: number; started: boolean }
  | { kind: 'bend' | 'loop'; id: string; started: boolean }
  | { kind: 'end'; id: string; end: 'from' | 'to'; started: boolean }
  | { kind: 'arrow'; from: string };

interface Derived {
  codes: ReadonlyMap<string, string> | null;
  failing: ReadonlySet<string>;
  badArrows: ReadonlySet<string>;
}

const derivedCache = new WeakMap<Machine, Derived>();

/** Codes and check marks, computed once per machine object. */
function derived(m: Machine): Derived {
  const hit = derivedCache.get(m);
  if (hit) return hit;
  const enc = encodeStates(m);
  const failing = new Set<string>();
  for (const c of machineChecks(m)) if (c.stateId) failing.add(c.stateId);
  const badArrows = new Set<string>();
  for (const [id, c] of compileConditions(m)) if (!c.ok) badArrows.add(id);
  const d = { codes: enc.ok ? enc.codes : null, failing, badArrows };
  derivedCache.set(m, d);
  return d;
}

function isTypingTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return (
    t instanceof HTMLInputElement ||
    t instanceof HTMLTextAreaElement ||
    t instanceof HTMLSelectElement ||
    t.isContentEditable
  );
}

const machineOf = (): Machine | null => activeTab(useStatesStore.getState())?.machine ?? null;

/** The diagram canvas: draws the active machine and runs the Select, State and Arrow tools. */
export function StatesCanvas() {
  const activeId = useStatesStore((s) => s.active);
  const machineName = useStatesStore((s) => activeTab(s)?.machine.name ?? '');
  const tool = useStatesStore((s) => s.tool);
  const compact = useCompact();
  const compactRef = useRef(compact);
  compactRef.current = compact;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const themeRef = useRef<Theme | null>(null);
  const vpRef = useRef<Viewport>({ panX: 0, panY: 0, zoom: 1 });
  const sizeRef = useRef({ w: 0, h: 0 });
  const dragRef = useRef<Drag | null>(null);
  const draftRef = useRef<ArrowDraft | null>(null);
  const downRef = useRef<{ x: number; y: number } | null>(null);
  const gestureRef = useRef<GestureState>(initialGestureState());
  const pinchRef = useRef<{ dist: number; vp: Viewport } | null>(null);
  const tickRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ t: number; key: string } | null>(null);
  /** Touch: the current press closed the label box, so its release does nothing more. */
  const swallowRef = useRef(false);
  const [editing, setEditing] = useState<CanvasEdit | null>(null);
  const editingRef = useRef(editing);
  editingRef.current = editing;
  // Bumped on pan and zoom so an open editor follows its label.
  const [viewTick, setViewTick] = useState(0);

  /** Opens the text box on an arrow's label or a state's name, in the active tab. */
  const openEditor = (kind: 'state' | 'arrow', id: string) => {
    const s = useStatesStore.getState();
    if (!s.active) return;
    s.select({ kind, id });
    setEditing({ tabId: s.active, kind, id });
  };
  const openEditorRef = useRef(openEditor);
  openEditorRef.current = openEditor;

  const draw = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const theme = themeRef.current;
    const tab = activeTab(useStatesStore.getState());
    const { w, h } = sizeRef.current;
    if (!canvas || !ctx || !theme || w === 0 || h === 0) return;
    if (!tab) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const d = derived(tab.machine);
    drawMachine(
      ctx,
      {
        machine: tab.machine,
        codes: d.codes,
        current: tab.step.current,
        lastArrow: tab.step.lastArrow,
        selection: tab.selection,
        failing: d.failing,
        badArrows: d.badArrows,
        draft: draftRef.current,
        viewport: vpRef.current,
        size: { w, h },
        scale: canvas.width / w,
      },
      theme,
    );
  };
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const requestDraw = () => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      drawRef.current();
    });
  };

  const setViewport = (vp: Viewport) => {
    vpRef.current = vp;
    requestDraw();
    if (editingRef.current) setViewTick((t) => t + 1);
  };

  const fit = () => {
    const m = machineOf();
    const theme = themeRef.current;
    const { w, h } = sizeRef.current;
    if (!m || !theme || w === 0 || h === 0) return;
    const b = machineBounds(m, diagramTextScale(theme));
    const wide = b.w + 2 * FIT_MARGIN;
    const tall = b.h + 2 * FIT_MARGIN;
    const zoom = Math.min(FIT_MAX_ZOOM, Math.max(MIN_ZOOM, Math.min(w / wide, h / tall)));
    setViewport({
      panX: b.x - FIT_MARGIN - (w / zoom - wide) / 2,
      panY: b.y - FIT_MARGIN - (h / zoom - tall) / 2,
      zoom,
    });
  };
  const fitRef = useRef(fit);
  fitRef.current = fit;

  const stopTick = () => {
    if (tickRef.current !== null) window.clearInterval(tickRef.current);
    tickRef.current = null;
  };

  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      stopTick();
    },
    [],
  );

  useEffect(() => {
    themeRef.current = readTheme();
    const obs = new MutationObserver(() => {
      themeRef.current = readTheme();
      drawRef.current();
    });
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    const size = () => {
      const c = canvasRef.current;
      const box = wrapRef.current;
      if (!c || !box || box.clientWidth === 0 || box.clientHeight === 0) return;
      const first = sizeRef.current.w === 0;
      const scale = backingScale();
      sizeRef.current = { w: box.clientWidth, h: box.clientHeight };
      c.width = Math.round(box.clientWidth * scale);
      c.height = Math.round(box.clientHeight * scale);
      if (first) fitRef.current();
      drawRef.current();
    };
    const ro = new ResizeObserver(size);
    if (wrapRef.current) ro.observe(wrapRef.current);
    const unwatch = watchBackingScale(size);
    size();
    return () => {
      obs.disconnect();
      ro.disconnect();
      unwatch();
    };
  }, []);

  useEffect(() => useStatesStore.subscribe(() => requestDraw()), []);

  useEffect(() => {
    draftRef.current = null;
    dragRef.current = null;
    fitRef.current();
    // A press on another tab already blurred and committed the box; drop what is left.
    setEditing((e) => (e && e.tabId !== activeId ? null : e));
  }, [activeId]);

  // Undo or a delete can take the edited arrow or state away: close without committing.
  useEffect(
    () =>
      useStatesStore.subscribe((s) => {
        const e = editingRef.current;
        if (!e) return;
        const m = s.tabs[e.tabId]?.machine;
        const there =
          e.kind === 'arrow'
            ? m?.arrows.some((a) => a.id === e.id)
            : m?.states.some((x) => x.id === e.id);
        if (!there) setEditing(null);
      }),
    [],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const vp = vpRef.current;
      if (e.shiftKey || (!e.ctrlKey && e.deltaY === 0 && e.deltaX !== 0)) {
        setViewportRef.current({
          ...vp,
          panX: vp.panX + e.deltaX / vp.zoom,
          panY: vp.panY + e.deltaY / vp.zoom,
        });
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const s = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const world = screenToWorld(vp, s);
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, vp.zoom * Math.exp(-e.deltaY * 0.0015)));
      setViewportRef.current({ panX: world.x - s.x / zoom, panY: world.y - s.y / zoom, zoom });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);
  const setViewportRef = useRef(setViewport);
  setViewportRef.current = setViewport;

  /** Ends whatever the pointer was doing; a move or handle drag returns to where it began. */
  const cancelPointer = (): boolean => {
    const drag = dragRef.current;
    const hadDraft = draftRef.current !== null;
    dragRef.current = null;
    draftRef.current = null;
    downRef.current = null;
    stopTick();
    if (drag && drag.kind !== 'pan' && drag.kind !== 'arrow') {
      if (drag.started) useStatesStore.getState().cancelGesture();
      requestDraw();
      return drag.started;
    }
    requestDraw();
    return hadDraft || drag?.kind === 'arrow';
  };
  const cancelRef = useRef(cancelPointer);
  cancelRef.current = cancelPointer;

  // A workbench switch mid-drag unmounts the canvas: put the dragged item back, as Esc would.
  useEffect(() => () => void cancelRef.current(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modalKeysHeld() || isTypingTarget(e.target) || keyBelongsElsewhere(e)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const s = useStatesStore.getState();
      const tab = activeTab(s);
      if (!tab) return;
      const nextTool = TOOL_KEYS[e.key];
      if (nextTool) {
        e.preventDefault();
        cancelRef.current();
        s.setTool(nextTool);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        const sel = tab.selection;
        if (!sel || s.gestureStart) return;
        e.preventDefault();
        s.edit((m) =>
          deleteItems(
            m,
            sel.kind === 'state' ? [sel.id] : [],
            sel.kind === 'arrow' ? [sel.id] : [],
          ),
        );
        return;
      }
      // Enter on a focused button is that button's click, as Space is.
      const onButton = e.target instanceof HTMLButtonElement;
      if ((e.key === 'Enter' || e.key === 'F2') && !onButton && tab.selection && !s.gestureStart) {
        e.preventDefault();
        openEditorRef.current(tab.selection.kind, tab.selection.id);
        return;
      }
      if (e.key === 'Escape') {
        if (cancelRef.current()) {
          e.preventDefault();
          return;
        }
        if (tab.selection) {
          e.preventDefault();
          s.select(null);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const worldAt = (e: { clientX: number; clientY: number }): Vec2 => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return screenToWorld(vpRef.current, { x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  const tolerance = (touch: boolean): number =>
    hitRadius(touch ? 4 : 6, {
      zoom: vpRef.current.zoom,
      presentation: themeRef.current?.presentation ?? false,
      touch,
    });

  const hitAt = (m: Machine, p: Vec2, touch: boolean) => {
    const tab = activeTab(useStatesStore.getState());
    const sel = tab?.selection;
    return hitTest(m, p, {
      selectedArrow: sel?.kind === 'arrow' ? sel.id : null,
      tolerance: tolerance(touch),
      textScale: themeRef.current ? diagramTextScale(themeRef.current) : 1,
    });
  };

  const selectFromTap = (sel: { kind: 'state' | 'arrow'; id: string } | null) => {
    const s = useStatesStore.getState();
    s.select(sel);
    if (sel && compactRef.current) s.setDockTab('selected');
  };

  /** A click or tap at `p` with the current tool, where no drag followed. */
  const activate = (p: Vec2, touch: boolean) => {
    const s = useStatesStore.getState();
    const m = machineOf();
    if (!m) return;
    const hit = hitAt(m, p, touch);
    if (s.tool === 'state' && !hit) {
      const r = s.edit((mm) => addState(mm, snapToGrid(p.x), snapToGrid(p.y)), {
        select: 'state',
      });
      if (r?.ok && compactRef.current) s.setDockTab('selected');
      return;
    }
    if (!hit) {
      s.select(null);
      return;
    }
    selectFromTap(hit.kind === 'handle' ? { kind: 'arrow', id: hit.id } : hit);
  };

  /** What a press (mouse) or hold (touch) at `p` grabs to drag, or null: a handle, a state to
   *  move, or an arrow's body to bend. */
  const grabAt = (p: Vec2, touch: boolean): Drag | null => {
    const m = machineOf();
    if (!m) return null;
    const hit = hitAt(m, p, touch);
    if (hit?.kind === 'handle') {
      if (hit.handle === 'from' || hit.handle === 'to')
        return { kind: 'end', id: hit.id, end: hit.handle, started: false };
      return { kind: hit.handle, id: hit.id, started: false };
    }
    if (hit?.kind === 'state') {
      const st = m.states.find((x) => x.id === hit.id)!;
      return { kind: 'move', id: st.id, dx: p.x - st.x, dy: p.y - st.y, started: false };
    }
    if (hit?.kind === 'arrow') {
      const a = m.arrows.find((x) => x.id === hit.id);
      if (a) return { kind: a.from === a.to ? 'loop' : 'bend', id: a.id, started: false };
    }
    return null;
  };

  /** Arrow tool: is `p` in the band just inside state `id`'s edge? */
  const onRim = (m: Machine, id: string, p: Vec2): boolean => {
    const st = m.states.find((x) => x.id === id);
    if (!st) return false;
    const band = Math.max(STATE_RADIUS * RIM_SHARE, RIM_MIN_PX / vpRef.current.zoom);
    return Math.hypot(p.x - st.x, p.y - st.y) >= STATE_RADIUS - band;
  };

  const dragTo = (drag: Drag, p: Vec2) => {
    const s = useStatesStore.getState();
    if (drag.kind === 'arrow') {
      draftRef.current = { from: drag.from, to: p };
      requestDraw();
      return;
    }
    if (drag.kind === 'pan') return;
    if (!drag.started) {
      s.beginGesture();
      drag.started = true;
    }
    const id = drag.id;
    if (drag.kind === 'move') {
      const x = snapToGrid(p.x - drag.dx);
      const y = snapToGrid(p.y - drag.dy);
      s.preview((m) => moveState(m, id, x, y));
      return;
    }
    if (drag.kind === 'end') {
      const start = s.gestureStart;
      if (!start) return;
      const target = stateAt(start, p);
      const end = drag.end;
      // Off every state the arrow goes back where it was until the drop.
      s.preview(() =>
        target ? reattachArrow(start, id, end, target) : { ok: true, machine: start },
      );
      return;
    }
    const m = machineOf();
    const a = m?.arrows.find((x) => x.id === id);
    const from = a && m?.states.find((x) => x.id === a.from);
    const to = a && m?.states.find((x) => x.id === a.to);
    if (!m || !from || !to) return;
    if (drag.kind === 'bend') {
      // The handle sits at bend + fan-out; the stored bend leaves the fan-out out.
      const bend = bendToward(from, to, p) - (fanOffsets(m).get(id) ?? 0);
      s.preview((mm) => setBend(mm, id, bend));
    } else {
      const angle = loopAngleToward(from, p);
      s.preview((mm) => setLoopAngle(mm, id, angle));
    }
  };

  const drop = (drag: Drag, p: Vec2) => {
    const s = useStatesStore.getState();
    if (drag.kind === 'arrow') {
      draftRef.current = null;
      const m = machineOf();
      const target = m && stateAt(m, p);
      if (target) {
        const from = drag.from;
        const r = s.edit((mm) => addArrow(mm, from, target), { select: 'arrow' });
        if (r?.ok && r.id) openEditor('arrow', r.id);
      }
      requestDraw();
      return;
    }
    if (drag.kind !== 'pan' && drag.started) s.endGesture();
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const m = machineOf();
    if (!m) return;
    // The press that closes the label box only closes it: no stray state, select or drag.
    const closingBox = editingRef.current !== null;
    // Commit an open inspector field now: selecting below unmounts it before its blur would fire.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused !== e.currentTarget) focused.blur();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = worldAt(e);
    const s = useStatesStore.getState();
    if (isTouchEvent(e)) {
      // No compatibility mouse events: their late mousedown would blur a box a double-tap opened.
      e.preventDefault();
      reduceGesture(gestureRef.current, {
        kind: 'down',
        point: { id: e.pointerId, x: e.clientX, y: e.clientY },
        t: e.timeStamp,
      });
      if (gestureRef.current.points.length === 2) {
        swallowRef.current = false;
        cancelPointer();
        pinchRef.current = { dist: gestureRef.current.pinch?.dist ?? 1, vp: vpRef.current };
        return;
      }
      if (closingBox) {
        swallowRef.current = true;
        return;
      }
      // A selected arrow's end handle sits on the rim: it is not the start of a new arrow.
      const onHandle = hitAt(m, p, true)?.kind === 'handle';
      const from = s.tool === 'arrow' && !onHandle ? stateAt(m, p) : null;
      if (from) {
        dragRef.current = { kind: 'arrow', from };
        return;
      }
      stopTick();
      tickRef.current = window.setInterval(() => {
        const intent = reduceGesture(gestureRef.current, { kind: 'tick', t: performance.now() });
        if (intent.kind !== 'longPress') return;
        stopTick();
        const at = worldAt({ clientX: intent.x, clientY: intent.y });
        const grabbed = grabAt(at, true);
        if (!grabbed) return;
        if (grabbed.kind === 'move') selectFromTap({ kind: 'state', id: grabbed.id });
        else if (grabbed.kind === 'bend' || grabbed.kind === 'loop')
          selectFromTap({ kind: 'arrow', id: grabbed.id });
        navigator.vibrate?.(20);
        dragRef.current = grabbed;
      }, 50);
      return;
    }
    if (e.button === 1) {
      dragRef.current = { kind: 'pan', lastX: e.clientX, lastY: e.clientY };
      return;
    }
    if (e.button !== 0) return;
    if (closingBox) {
      dragRef.current = null;
      downRef.current = null;
      return;
    }
    downRef.current = { x: e.clientX, y: e.clientY };
    const hit = hitAt(m, p, false);
    if (s.tool === 'arrow' && hit?.kind === 'state' && onRim(m, hit.id, p)) {
      dragRef.current = { kind: 'arrow', from: hit.id };
      draftRef.current = { from: hit.id, to: p };
      requestDraw();
      return;
    }
    // Every tool moves what is pressed and pans from empty canvas; a click without a drag is
    // the tool's own action, decided on release.
    if (hit?.kind === 'state' || hit?.kind === 'arrow') s.select(hit);
    else if (!hit && s.tool === 'select') s.select(null);
    dragRef.current =
      grabAt(p, false) ?? (hit ? null : { kind: 'pan', lastX: e.clientX, lastY: e.clientY });
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = worldAt(e);
    if (isTouchEvent(e)) {
      const intent = reduceGesture(gestureRef.current, {
        kind: 'move',
        point: { id: e.pointerId, x: e.clientX, y: e.clientY },
        t: e.timeStamp,
      });
      const drag = dragRef.current;
      if (intent.kind === 'pinch' && pinchRef.current) {
        const base = pinchRef.current;
        const rect = canvasRef.current!.getBoundingClientRect();
        const c = { x: intent.cx - rect.left, y: intent.cy - rect.top };
        const zoom = Math.min(
          MAX_ZOOM,
          Math.max(MIN_ZOOM, (base.vp.zoom * intent.dist) / Math.max(1, base.dist)),
        );
        const world = screenToWorld(base.vp, c);
        setViewport({ panX: world.x - c.x / zoom, panY: world.y - c.y / zoom, zoom });
      } else if (drag && drag.kind !== 'pan') {
        stopTick();
        dragTo(drag, p);
      } else if (intent.kind === 'pan') {
        stopTick();
        const vp = vpRef.current;
        setViewport({
          ...vp,
          panX: vp.panX - intent.dx / vp.zoom,
          panY: vp.panY - intent.dy / vp.zoom,
        });
      }
      return;
    }
    const drag = dragRef.current;
    if (!drag) {
      showRimCursor(e.currentTarget, p);
      // Past the slop a press is a drag even with nothing grabbed: no click action on release.
      const down = downRef.current;
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= DRAG_SLOP)
        downRef.current = null;
      return;
    }
    const down = downRef.current;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < DRAG_SLOP) return;
    downRef.current = null;
    if (drag.kind === 'pan') {
      const vp = vpRef.current;
      setViewport({
        ...vp,
        panX: vp.panX - (e.clientX - drag.lastX) / vp.zoom,
        panY: vp.panY - (e.clientY - drag.lastY) / vp.zoom,
      });
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      return;
    }
    dragTo(drag, p);
  };

  /** Arrow tool hover: a crosshair on a state's rim (an arrow starts there), a move cursor inside. */
  const showRimCursor = (el: HTMLCanvasElement, p: Vec2) => {
    const m = machineOf();
    const over = m && useStatesStore.getState().tool === 'arrow' ? stateAt(m, p) : null;
    el.style.cursor = !m || !over ? '' : onRim(m, over, p) ? 'crosshair' : 'move';
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    const clicked = downRef.current !== null;
    dragRef.current = null;
    downRef.current = null;
    const p = worldAt(e);
    if (isTouchEvent(e)) {
      stopTick();
      const intent = reduceGesture(gestureRef.current, {
        kind: 'up',
        id: e.pointerId,
        t: e.timeStamp,
      });
      if (gestureRef.current.points.length < 2) pinchRef.current = null;
      if (swallowRef.current) {
        if (gestureRef.current.points.length === 0) swallowRef.current = false;
        requestDraw();
        return;
      }
      if (drag?.kind === 'arrow' && intent.kind === 'tap') {
        draftRef.current = null;
        tapAt(p, e.timeStamp);
      } else if (drag && drag.kind !== 'pan') drop(drag, p);
      else if (intent.kind === 'tap') tapAt(p, e.timeStamp);
      requestDraw();
      return;
    }
    if (drag?.kind === 'arrow' && clicked) {
      // A click on a state with the Arrow tool selects it instead of making a loop.
      draftRef.current = null;
      useStatesStore.getState().select({ kind: 'state', id: drag.from });
    } else if (clicked) {
      if (useStatesStore.getState().tool !== 'select') activate(p, false);
    } else if (drag) drop(drag, p);
    requestDraw();
  };

  /** A touch tap: the tool's action, or the text box when it repeats on the same item. */
  const tapAt = (p: Vec2, t: number) => {
    const m = machineOf();
    const target = tapTarget(m ? hitAt(m, p, true) : null);
    const key = target ? `${target.kind}:${target.id}` : '';
    const last = lastTapRef.current;
    if (target && last && last.key === key && t - last.t <= DOUBLE_TAP_MS) {
      lastTapRef.current = null;
      openEditor(target.kind, target.id);
      return;
    }
    lastTapRef.current = { t, key };
    activate(p, true);
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const m = machineOf();
    if (!m) return;
    const hit = hitAt(m, worldAt(e), false);
    if (hit?.kind === 'state' || hit?.kind === 'arrow') openEditor(hit.kind, hit.id);
  };

  const onPointerCancel = () => {
    reduceGesture(gestureRef.current, { kind: 'cancel' });
    pinchRef.current = null;
    swallowRef.current = false;
    cancelPointer();
  };

  return (
    <div ref={wrapRef} className={`states-canvas states-canvas--${tool}`}>
      <canvas
        ref={canvasRef}
        className="states-canvas__surface"
        role="img"
        aria-label={machineName ? `State diagram of ${machineName}` : 'State diagram'}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
      />
      {editing && (
        <CanvasEditor
          key={`${editing.tabId}:${editing.kind}:${editing.id}`}
          edit={editing}
          viewport={vpRef.current}
          viewTick={viewTick}
          size={sizeRef.current}
          textScale={themeRef.current ? diagramTextScale(themeRef.current) : 1}
          compact={compact}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
