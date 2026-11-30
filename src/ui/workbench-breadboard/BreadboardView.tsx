// The breadboard document tab: tray, canvas, Nets and Checks dock, inspector.
// Canvas 2D through render/breadboard; this file is the chrome and the pointer grammar.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { breadboardChecks } from '../../core/breadboard/checks';
import {
  dipPinCountOf,
  dipPinHole,
  holeLabel,
  holeWorld,
  isSeated,
  nearestHole,
  partLeads,
  snapHalfPitch,
  stripHoles,
  stripOf,
} from '../../core/breadboard/geometry';
import { netsChecklist, type NetCheck } from '../../core/breadboard/netlist';
import {
  jumperPoints as placementPoints,
  seatRefusal,
  jumperRefusal,
} from '../../core/breadboard/placement';
import type { BbPart, Breadboard, Hole, JumperColor } from '../../core/breadboard/types';
import type { CheckRow } from '../../core/checks/checks';
import type { Point } from '../../core/model/types';
import { getPackage } from '../../core/parts/packages';
import {
  breadboardTheme,
  drawBreadboard,
  type GhostJumper,
  type GhostPart,
} from '../../render/breadboard/draw';
import {
  bendAt,
  bendInsertIndex,
  boardRect,
  breadboardBounds,
  jumperAt,
  jumperUnderChipAt,
  partAt,
} from '../../render/breadboard/layout';
import { screenToWorld, type Viewport } from '../../render/scene';
import type { Theme } from '../../render/theme';
import { useCompact } from '../compact';
import { breadboardPicture } from '../export/breadboardPicture';
import { useExportSource } from '../export/exportRender';
import { keyBelongsElsewhere } from '../panelKeys';
import { modalKeysHeld } from '../modalKeys';
import { isTouchEvent, useCoarsePointer } from '../pointerKind';
import { getPrefs } from '../prefs';
import { CheckCounts, SeverityIcon } from '../workbench-circuit/ChecksPanel';
import { useCircuitStore } from '../workbench-circuit/circuitStore';
import { fitViewport } from '../workbench-circuit/fitView';
import {
  initialGestureState,
  reduceGesture,
  type GestureState,
} from '../workbench-circuit/touchGestures';
import {
  boardUnder,
  breadboardKeyAction,
  dipSeatAt,
  HOLE_PICK,
  netEndHoles,
  netNameAt,
  partAnchor,
  partMovedTo,
  selectionAt,
  switchSeatAt,
  unseated,
  withBoardAt,
} from './breadboardEdit';
import {
  RESISTOR_VALUES,
  selectionFor,
  useBreadboardStore,
  type BbSelection,
} from './breadboardStore';
import { UpdateReportDialog } from './UpdateReportDialog';
import './breadboard.css';

const MIN_ZOOM = 3;
const MAX_ZOOM = 120;
const FIT_MARGIN = 1;
/** Screen px a mouse press travels before it is a drag. */
const DRAG_SLOP = 3;
/** Pitch from a jumper end within which a press grabs the end. */
const END_GRAB = 0.35;

const JUMPER_COLORS: readonly JumperColor[] = [
  'red',
  'black',
  'blue',
  'green',
  'yellow',
  'orange',
  'white',
];

type Drag =
  | { kind: 'pan'; lastX: number; lastY: number }
  | {
      kind: 'part';
      part: BbPart;
      anchor: Point;
      grab: Point;
      candidate: BbPart | null;
      moved: boolean;
    }
  | { kind: 'bend'; jumperId: string; index: number; bends: Point[]; moved: boolean }
  | {
      kind: 'insertBend';
      jumperId: string;
      at: Point;
      bends: Point[];
      index: number;
      moved: boolean;
    }
  | { kind: 'end'; jumperId: string; end: 'a' | 'b'; hole: Hole | null; moved: boolean }
  | { kind: 'board'; id: string; start: Point; from: Point; at: Point; moved: boolean }
  | { kind: 'button'; id: string };

/** Document-layer errors the schematic toolbar shows; that toolbar is hidden behind the breadboard. */
const DOCUMENT_ERROR = /^(open|save|import|chips): /;

const formatOhms = (ohms: number) => (ohms >= 1000 ? `${ohms / 1000} kΩ` : `${ohms} Ω`);

const selectedId = (sel: BbSelection) =>
  sel && (sel.kind === 'part' || sel.kind === 'jumper') ? sel.id : null;

/** The doc as the canvas shows it mid-drag: the dragged thing where the pointer has it. */
function docDuringDrag(doc: Breadboard, drag: Drag | null): Breadboard {
  if (!drag) return doc;
  switch (drag.kind) {
    case 'part':
      return drag.moved
        ? { ...doc, parts: doc.parts.map((p) => (p.id === drag.part.id ? unseated(p) : p)) }
        : doc;
    case 'bend':
    case 'insertBend':
      return drag.moved
        ? {
            ...doc,
            jumpers: doc.jumpers.map((j) =>
              j.id === drag.jumperId ? { ...j, bends: drag.bends } : j,
            ),
          }
        : doc;
    case 'end':
      return drag.moved && drag.hole
        ? {
            ...doc,
            jumpers: doc.jumpers.map((j) =>
              j.id === drag.jumperId ? { ...j, [drag.end]: drag.hole } : j,
            ),
          }
        : doc;
    case 'board':
      return drag.moved ? withBoardAt(doc, drag.id, drag.at) : doc;
    default:
      return doc;
  }
}

function trayCaption(doc: Breadboard, part: BbPart): string {
  const from = doc.snapshot.parts
    .find((p) => p.id === part.id)
    ?.from.map((f) => f.split('/').pop())
    .join(', ');
  const what =
    part.kind === 'dip'
      ? (getPackage(part.part)?.device ?? 'DIP')
      : part.kind === 'switch'
        ? 'slide switch'
        : part.kind === 'led'
          ? `LED, ${part.color}`
          : part.kind === 'button'
            ? 'push button'
            : formatOhms(part.ohms);
  return from ? `${what}, from ${from}` : what;
}

function netStatus(n: NetCheck): string {
  switch (n.state) {
    case 'complete':
      return 'complete';
    case 'unseated':
      return `${n.unseated.join(', ')} not seated`;
    case 'joined':
      return `joined to ${n.joinedTo.join(', ')}`;
    case 'partial':
      return `${n.joined} of ${n.endpoints} pins joined`;
  }
}

export function BreadboardView({ tabStrip }: { tabStrip: ReactNode }) {
  const store = useBreadboardStore;
  const doc = store((s) => s.doc);
  const tool = store((s) => s.tool);
  const placing = store((s) => s.placing);
  const selection = store((s) => s.selection);
  const powered = store((s) => s.powered);
  const signals = store((s) => s.signals);
  const notice = store((s) => s.notice);
  const dockTab = store((s) => s.dockTab);
  const shownNet = store((s) => s.shownNet);
  const report = store((s) => s.report);
  const legStart = store((s) => s.legStart);
  const canUndo = store((s) => s.past.length > 0);
  const canRedo = store((s) => s.future.length > 0);
  const switches = store((s) => s.switches);
  const resistorOhms = store((s) => s.resistorOhms);
  const docError = useCircuitStore((s) =>
    s.error && DOCUMENT_ERROR.test(s.error) ? s.error : null,
  );
  const compact = useCompact();
  const coarse = useCoarsePointer();
  const key = (k: string) => (coarse ? '' : ` (${k})`);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const themeRef = useRef<Theme | null>(null);
  const vpRef = useRef<Viewport>({ panX: -2, panY: -2, zoom: 24 });
  const sizeRef = useRef({ w: 0, h: 0 });
  const cursorRef = useRef<Point | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const downRef = useRef<{ x: number; y: number } | null>(null);
  const gestureRef = useRef<GestureState>(initialGestureState());
  const pinchRef = useRef<{ dist: number; vp: Viewport } | null>(null);
  const tickRef = useRef<number | null>(null);
  const frameRef = useRef<number | null>(null);
  const [hover, setHover] = useState<Hole | null>(null);
  const hoverRef = useRef<Hole | null>(null);
  /** On touch a tapped hole rings its strip, in place of hover. */
  const [ringed, setRinged] = useState<Hole | null>(null);
  const [pickedBend, setPickedBend] = useState<number | null>(null);

  const stopTick = () => {
    if (tickRef.current !== null) window.clearInterval(tickRef.current);
    tickRef.current = null;
  };

  const draw = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const theme = themeRef.current;
    const s = store.getState();
    if (!canvas || !ctx || !theme || !s.doc) return;
    const drag = dragRef.current;
    const shown = docDuringDrag(s.doc, drag);
    const dpr = window.devicePixelRatio || 1;
    const vp = vpRef.current;
    const ring = hoverRef.current ?? ringed;
    const ringBoard = ring && shown.boards.find((b) => b.id === ring.board);
    const hoverHoles =
      ring && ringBoard && s.tool !== 'place'
        ? stripHoles(ringBoard, stripOf(ring, ringBoard))
        : [];
    const net = s.shownNet
      ? netsChecklist(s.doc).nets.find((n) => n.name === s.shownNet)
      : undefined;
    const throws = new Map<string, 1 | 3>();
    for (const [id, v] of Object.entries(s.switches)) throws.set(id, v === 1 ? 3 : 1);
    drawBreadboard(ctx, theme, {
      doc: shown,
      viewport: vp,
      dpr,
      size: sizeRef.current,
      hoverHoles,
      selection: selectedId(s.selection),
      jumperSignal: s.signals ? s.jumperSignals() : null,
      litLeds: s.litLeds(),
      switchThrow: throws,
      pressedButtons: new Set(Object.keys(s.pressed).filter((k) => s.pressed[k])),
      ratsnest: net?.ratsnest ?? [],
      ratsnestEnds: net ? netEndHoles(s.doc, net.name) : [],
      ghost: ghostOf(shown),
    });
    const sel = s.selection;
    const board = sel?.kind === 'board' ? shown.boards.find((b) => b.id === sel.id) : undefined;
    if (board) {
      const r = boardRect(board);
      ctx.strokeStyle = theme.colors.accent;
      ctx.lineWidth = 2 / vp.zoom;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
    }
  };

  /** What follows the pointer: a part being placed or dragged, or a jumper being drawn. */
  const ghostOf = (shown: Breadboard): GhostPart | GhostJumper | null => {
    const s = store.getState();
    const doc = s.doc!;
    const drag = dragRef.current;
    if (drag?.kind === 'part' && drag.moved && drag.candidate)
      return {
        kind: 'part',
        part: drag.candidate,
        invalid: seatRefusal(doc, drag.candidate) !== null,
      };
    const cursor = cursorRef.current;
    if (!cursor) return null;
    const hole = hoverRef.current;
    if (s.tool === 'jumper' && s.legStart) {
      const end = hole ? holeWorld(shown.boards, hole) : cursor;
      const points = [holeWorld(shown.boards, s.legStart), ...s.drawBends, end];
      return {
        kind: 'jumper',
        points,
        color: s.lastColor,
        invalid:
          hole !== null &&
          jumperRefusal(doc, { a: s.legStart, b: hole, bends: s.drawBends }) !== null,
      };
    }
    const part = placingPart(cursor, hole);
    return part ? { kind: 'part', part, invalid: seatRefusal(doc, part) !== null } : null;
  };

  /** The part being placed as it would land with the pointer at `p`. */
  const placingPart = (p: Point, hole: Hole | null): BbPart | null => {
    const s = store.getState();
    const doc = s.doc;
    if (!doc) return null;
    if (s.tool === 'resistor')
      return s.legStart && hole
        ? { id: 'R?', kind: 'resistor', ohms: s.resistorOhms, legs: [s.legStart, hole] }
        : null;
    if (s.tool !== 'place' || !s.placing) return null;
    const part = doc.parts.find((x) => x.id === s.placing!.partId);
    if (!part) return null;
    if (part.kind === 'dip') {
      const seat = dipSeatAt(doc.boards, part, p, s.placing.rot);
      return seat ? { ...part, seat } : null;
    }
    if (part.kind === 'switch') {
      const seat = switchSeatAt(doc.boards, p, s.placing.rot);
      return seat ? { ...part, seat } : null;
    }
    return s.legStart && hole ? ({ ...part, legs: [s.legStart, hole] } as BbPart) : null;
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
  const requestDrawRef = useRef(requestDraw);
  requestDrawRef.current = requestDraw;

  const setViewport = (vp: Viewport) => {
    vpRef.current = vp;
    store.getState().setView({ x: vp.panX, y: vp.panY, zoom: vp.zoom });
    requestDraw();
  };

  const fit = () => {
    const d = store.getState().doc;
    const bounds = d && breadboardBounds(d);
    const { w, h } = sizeRef.current;
    if (!bounds || w === 0 || h === 0) return;
    setViewport(fitViewport(bounds, w, h, FIT_MARGIN, MIN_ZOOM, MAX_ZOOM));
  };
  const fitRef = useRef(fit);
  fitRef.current = fit;

  useEffect(
    () => () => {
      // Cleared, not just cancelled: a stale id makes requestDraw skip forever after a remount.
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      if (tickRef.current !== null) window.clearInterval(tickRef.current);
      tickRef.current = null;
    },
    [],
  );

  useEffect(() => {
    themeRef.current = breadboardTheme();
    const obs = new MutationObserver(() => {
      themeRef.current = breadboardTheme();
      requestDrawRef.current();
    });
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    const size = () => {
      const c = canvasRef.current;
      const box = wrapRef.current;
      if (!c || !box || box.clientWidth === 0 || box.clientHeight === 0) return;
      const dpr = window.devicePixelRatio || 1;
      sizeRef.current = { w: box.clientWidth, h: box.clientHeight };
      c.width = Math.round(box.clientWidth * dpr);
      c.height = Math.round(box.clientHeight * dpr);
      drawRef.current();
    };
    const ro = new ResizeObserver(size);
    if (wrapRef.current) ro.observe(wrapRef.current);
    size();
    return () => {
      obs.disconnect();
      ro.disconnect();
    };
  }, []);

  useEffect(() => store.subscribe(() => requestDrawRef.current()), [store]);
  useEffect(() => requestDraw(), [ringed, hover]);

  // A newly adopted document has no camera yet: frame it, or take the one its file kept.
  const docId = doc?.id;
  useEffect(() => {
    const s = store.getState();
    if (!s.doc) return;
    if (s.view) {
      vpRef.current = { panX: s.view.x, panY: s.view.y, zoom: s.view.zoom };
      requestDrawRef.current();
      return;
    }
    const saved = s.doc.view;
    const meaningful = saved.zoom >= MIN_ZOOM && !getPrefs().fitOnOpen;
    if (meaningful) setViewport({ panX: saved.x, panY: saved.y, zoom: saved.zoom });
    else requestAnimationFrame(() => fitRef.current());
    // Only a different document resets the camera.
  }, [docId]);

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modalKeysHeld()) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (keyBelongsElsewhere(e)) return;
      const action = breadboardKeyAction(e);
      if (!action) return;
      const s = store.getState();
      e.preventDefault();
      switch (action) {
        case 'select':
          s.setTool('select');
          break;
        case 'jumper':
          s.setTool('jumper');
          break;
        case 'rotate':
          s.rotate();
          break;
        case 'delete':
          s.deleteSelection();
          break;
        case 'power':
          s.power();
          break;
        case 'gateStep':
          s.gateStep();
          break;
        case 'cancel':
          stopTick();
          if (dragRef.current) {
            dragRef.current = null;
            s.releaseButtons();
            requestDrawRef.current();
          } else s.cancel();
          setRinged(null);
          break;
        case 'fit':
          fitRef.current();
          break;
        case 'undo':
          s.undo();
          break;
        case 'redo':
          s.redo();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);

  useExportSource(
    'breadboard',
    doc
      ? {
          available: () => store.getState().doc !== null,
          picture: (theme) => {
            const s = store.getState();
            if (!s.doc) return null;
            const throws = new Map<string, 1 | 3>();
            for (const [id, v] of Object.entries(s.switches)) throws.set(id, v === 1 ? 3 : 1);
            return breadboardPicture(theme, s.doc, {
              jumperSignal: s.signals ? s.jumperSignals() : null,
              litLeds: s.litLeds(),
              switchThrow: throws,
            });
          },
        }
      : null,
  );

  const worldAt = (e: { clientX: number; clientY: number }): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return screenToWorld(vpRef.current, { x: e.clientX - rect.left, y: e.clientY - rect.top });
  };

  const trackHover = (p: Point | null) => {
    cursorRef.current = p;
    const d = store.getState().doc;
    const hole = p && d ? nearestHole(d.boards, p, HOLE_PICK) : null;
    const prev = hoverRef.current;
    const same =
      prev === hole ||
      (prev && hole && prev.board === hole.board && prev.col === hole.col && prev.row === hole.row);
    if (!same) {
      hoverRef.current = hole;
      setHover(hole);
    }
    requestDraw();
  };

  /** A click or tap that is not a drag: place, draw, or select. */
  const activate = (p: Point, touch: boolean) => {
    const s = store.getState();
    const d = s.doc;
    if (!d) return;
    const hole = nearestHole(d.boards, p, HOLE_PICK);
    setRinged(null);
    if (s.tool === 'place' && s.placing) {
      const part = d.parts.find((x) => x.id === s.placing!.partId);
      if (part?.kind === 'dip' || part?.kind === 'switch') {
        const placed = placingPart(p, hole);
        if (placed) s.seat(placed);
        else s.setNotice('Put it on a board');
        return;
      }
      if (hole) s.clickHole(hole);
      return;
    }
    if (s.tool === 'jumper' || s.tool === 'resistor') {
      if (hole) s.clickHole(hole);
      else if (s.tool === 'jumper' && s.legStart) s.addBend(snapHalfPitch(p));
      return;
    }
    const sel = hitSelection(d, p);
    if (s.powered && sel?.kind === 'part') {
      const part = d.parts.find((x) => x.id === sel.id);
      if (part?.kind === 'switch') s.flip(part.id);
    }
    s.select(sel);
    setPickedBend(null);
    setRinged(touch && !sel ? hole : null);
  };

  const hitSelection = (d: Breadboard, p: Point): BbSelection => {
    const sel = store.getState().selection;
    return selectionAt(d, p, sel?.kind === 'jumper' ? sel.id : null);
  };

  /** A drag that starts at `p` on what is under it, or null to pan. Shared by mouse press and touch lift. */
  const grabAt = (p: Point): Drag | null => {
    const s = store.getState();
    const d = s.doc;
    if (!d) return null;
    const sel = s.selection;
    if (sel?.kind === 'jumper') {
      const j = d.jumpers.find((x) => x.id === sel.id);
      if (j) {
        if (!s.powered)
          for (const end of ['a', 'b'] as const) {
            const w = holeWorld(d.boards, j[end]);
            if (Math.hypot(w.x - p.x, w.y - p.y) <= END_GRAB)
              return { kind: 'end', jumperId: j.id, end, hole: null, moved: false };
          }
        const bend = bendAt(j, p);
        if (bend !== null)
          return { kind: 'bend', jumperId: j.id, index: bend, bends: j.bends, moved: false };
        if (jumperAt(d, p, j.id)?.id === j.id) {
          const index = bendInsertIndex(placementPoints(d.boards, j), p);
          return { kind: 'insertBend', jumperId: j.id, at: p, bends: j.bends, index, moved: false };
        }
      }
    }
    // An unselected jumper under a chip is picked first, never the chip dragged out from over it.
    if (jumperUnderChipAt(d, p)) return null;
    const part = partAt(d, p);
    if (part) {
      if (s.powered) return null;
      const anchor = partAnchor(d.boards, part);
      return anchor ? { kind: 'part', part, anchor, grab: p, candidate: null, moved: false } : null;
    }
    if (sel?.kind === 'board' && !s.powered) {
      const board = d.boards.find((b) => b.id === sel.id);
      if (board && boardUnder([board], p) && !nearestHole(d.boards, p, HOLE_PICK))
        return {
          kind: 'board',
          id: board.id,
          start: p,
          from: board.at,
          at: board.at,
          moved: false,
        };
    }
    return null;
  };

  /** Follows the pointer at world `p` for a grabbed thing. */
  const dragTo = (drag: Drag, p: Point) => {
    const d = store.getState().doc;
    if (!d) return;
    switch (drag.kind) {
      case 'part': {
        drag.moved = true;
        const to = { x: drag.anchor.x + p.x - drag.grab.x, y: drag.anchor.y + p.y - drag.grab.y };
        drag.candidate = partMovedTo(d.boards, drag.part, to, drag.anchor);
        break;
      }
      case 'bend': {
        drag.moved = true;
        const j = d.jumpers.find((x) => x.id === drag.jumperId)!;
        drag.bends = j.bends.map((b, i) => (i === drag.index ? snapHalfPitch(p) : b));
        break;
      }
      case 'insertBend': {
        drag.moved = true;
        const j = d.jumpers.find((x) => x.id === drag.jumperId)!;
        drag.bends = [
          ...j.bends.slice(0, drag.index),
          snapHalfPitch(p),
          ...j.bends.slice(drag.index),
        ];
        break;
      }
      case 'end':
        drag.moved = true;
        drag.hole = nearestHole(d.boards, p, HOLE_PICK);
        break;
      case 'board':
        drag.moved = true;
        drag.at = {
          x: Math.round(drag.from.x + p.x - drag.start.x),
          y: Math.round(drag.from.y + p.y - drag.start.y),
        };
        break;
      default:
        break;
    }
    requestDraw();
  };

  /** Commits a finished drag; a refused drop puts the thing back with the reason. */
  const drop = (drag: Drag) => {
    const s = store.getState();
    switch (drag.kind) {
      case 'part':
        if (!drag.moved) return;
        if (drag.candidate) s.seat(drag.candidate);
        else s.setNotice('Put back: not every lead lands in a hole');
        break;
      case 'bend':
      case 'insertBend':
        if (drag.moved) s.setJumperBends(drag.jumperId, drag.bends);
        break;
      case 'end':
        if (drag.moved && drag.hole) s.moveJumperEnd(drag.jumperId, drag.end, drag.hole);
        break;
      case 'board':
        if (drag.moved && (drag.at.x !== drag.from.x || drag.at.y !== drag.from.y))
          s.moveBoard(drag.id, drag.at);
        break;
      case 'button':
        s.press(drag.id, false);
        break;
      default:
        break;
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = worldAt(e);
    const s = store.getState();
    const d = s.doc;
    if (!d) return;
    if (s.powered) {
      const part = partAt(d, p);
      if (part?.kind === 'button' && s.tool === 'select') {
        s.select({ kind: 'part', id: part.id });
        s.press(part.id, true);
        dragRef.current = { kind: 'button', id: part.id };
        return;
      }
    }
    if (isTouchEvent(e)) {
      reduceGesture(gestureRef.current, {
        kind: 'down',
        point: { id: e.pointerId, x: e.clientX, y: e.clientY },
        t: e.timeStamp,
      });
      if (gestureRef.current.points.length === 2) {
        pinchRef.current = { dist: gestureRef.current.pinch?.dist ?? 1, vp: vpRef.current };
        dragRef.current = null;
      }
      stopTick();
      tickRef.current = window.setInterval(() => {
        const intent = reduceGesture(gestureRef.current, { kind: 'tick', t: performance.now() });
        if (intent.kind !== 'longPress') return;
        stopTick();
        if (store.getState().powered) return;
        const at = worldAt({ clientX: intent.x, clientY: intent.y });
        const grabbed = grabAt(at);
        if (!grabbed) return;
        const hit = hitSelection(store.getState().doc!, at);
        if (hit && grabbed.kind === 'part') store.getState().select(hit);
        if (grabbed.kind === 'bend') setPickedBend(grabbed.index);
        navigator.vibrate?.(20);
        dragRef.current = grabbed;
        requestDraw();
      }, 50);
      return;
    }
    if (e.button === 1 || (e.button === 0 && e.shiftKey)) {
      dragRef.current = { kind: 'pan', lastX: e.clientX, lastY: e.clientY };
      return;
    }
    if (e.button !== 0) return;
    downRef.current = { x: e.clientX, y: e.clientY };
    if (s.tool !== 'select') {
      activate(p, false);
      return;
    }
    const sel = hitSelection(d, p);
    const keep = sel && s.selection && sel.kind === s.selection.kind && sel.id === s.selection.id;
    if (!keep || s.powered) activate(p, false);
    // A jumper or board bends or moves only once it was already selected; a fresh press pans.
    const grabbed = keep || sel?.kind === 'part' ? grabAt(p) : null;
    dragRef.current = grabbed ?? { kind: 'pan', lastX: e.clientX, lastY: e.clientY };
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
      } else if (drag && drag.kind !== 'pan' && drag.kind !== 'button') {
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
      if (store.getState().tool !== 'select') trackHover(p);
      return;
    }
    trackHover(p);
    const drag = dragRef.current;
    if (!drag) return;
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
    const down = downRef.current;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < DRAG_SLOP) return;
    dragTo(drag, p);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    downRef.current = null;
    if (isTouchEvent(e)) {
      stopTick();
      const intent = reduceGesture(gestureRef.current, {
        kind: 'up',
        id: e.pointerId,
        t: e.timeStamp,
      });
      if (gestureRef.current.points.length < 2) pinchRef.current = null;
      if (drag && drag.kind !== 'pan') drop(drag);
      else if (intent.kind === 'tap') {
        const p = worldAt({ clientX: intent.x, clientY: intent.y });
        trackHover(p);
        activate(p, true);
        hoverRef.current = null;
        setHover(null);
      }
      requestDraw();
      return;
    }
    if (drag) drop(drag);
    requestDraw();
  };

  const onPointerCancel = () => {
    stopTick();
    reduceGesture(gestureRef.current, { kind: 'cancel' });
    pinchRef.current = null;
    const drag = dragRef.current;
    if (drag?.kind === 'button') store.getState().press(drag.id, false);
    dragRef.current = null;
    requestDraw();
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const s = store.getState();
    const d = s.doc;
    if (!d || s.selection?.kind !== 'jumper') return;
    const j = d.jumpers.find((x) => x.id === s.selection!.id);
    const bend = j ? bendAt(j, worldAt(e)) : null;
    if (j && bend !== null)
      s.setJumperBends(
        j.id,
        j.bends.filter((_, i) => i !== bend),
      );
  };

  if (!doc) return null;
  const st = store.getState();
  const multiBoard = doc.boards.length > 1;
  const tray = doc.parts.filter((p) => !isSeated(p));
  const selPart =
    selection?.kind === 'part' ? doc.parts.find((p) => p.id === selection.id) : undefined;
  const selJumper =
    selection?.kind === 'jumper' ? doc.jumpers.find((j) => j.id === selection.id) : undefined;
  const selBoard =
    selection?.kind === 'board' ? doc.boards.find((b) => b.id === selection.id) : undefined;

  const twoLeg =
    tool === 'resistor' ||
    (tool === 'place' && placing !== null && !isSeatPlaced(doc, placing.partId));
  const hint =
    tool === 'jumper'
      ? legStart
        ? `${coarse ? 'Tap' : 'Click'} between holes to add a bend, a hole to finish. Esc cancels.`
        : 'Pick the first hole of the jumper.'
      : twoLeg
        ? legStart
          ? 'Pick the hole for the second leg. Esc cancels.'
          : 'Pick the hole for the first leg.'
        : tool === 'place'
          ? `Move it to where it goes, R turns it round, ${coarse ? 'tap' : 'click'} to seat. Esc puts it back.`
          : coarse
            ? 'Tap to select, hold then drag to move, tap a hole to see its strip.'
            : 'Click to select. Drag a part to move it; drag a selected jumper to bend it.';

  return (
    <div className={`bb-view${compact ? ' bb-view--compact' : ''}`}>
      <div className="circuit-toolbar bb-toolbar">
        <div className="tool-group">
          <BbBtn
            active={tool === 'select'}
            title={`Select${key('1')}`}
            onClick={() => st.setTool('select')}
          >
            Select
          </BbBtn>
          <BbBtn
            active={tool === 'jumper'}
            disabled={powered}
            title={`Draw a jumper hole to hole${key('2 or W')}`}
            onClick={() => st.setTool(tool === 'jumper' ? 'select' : 'jumper')}
          >
            Jumper
          </BbBtn>
        </div>
        <div className="tool-group">
          <BbBtn
            disabled={!placing && selection?.kind !== 'part'}
            title={`Turn the part round${key('R')}`}
            onClick={() => st.rotate()}
          >
            Rotate
          </BbBtn>
          <BbBtn
            disabled={!selection}
            title={`Delete${key('Del')}`}
            onClick={() => st.deleteSelection()}
          >
            Delete
          </BbBtn>
          <BbBtn title={`Undo${key('Ctrl+Z')}`} disabled={!canUndo} onClick={() => st.undo()}>
            Undo
          </BbBtn>
          <BbBtn title={`Redo${key('Ctrl+Shift+Z')}`} disabled={!canRedo} onClick={() => st.redo()}>
            Redo
          </BbBtn>
        </div>
        <div className="tool-group">
          <BbBtn
            disabled={powered}
            title="Push the open schematic's parts and nets into this breadboard"
            onClick={() => runUpdate()}
          >
            Update from schematic
          </BbBtn>
          <BbBtn
            disabled={powered}
            title="Add a half board to the right"
            onClick={() => st.addBoard('half', false)}
          >
            Add board
          </BbBtn>
          <BbBtn
            active={signals}
            title="Show each jumper's logic value along its core"
            onClick={() => st.toggleSignals()}
          >
            Signals on jumpers
          </BbBtn>
        </div>
        <div className="tool-group">
          <BbBtn
            active={powered}
            title={`Power the breadboard${key('Space')}`}
            onClick={() => st.power()}
          >
            {powered ? 'Power off' : 'Power on'}
          </BbBtn>
          <BbBtn
            disabled={!powered}
            title={`One gate delay${key('.')}`}
            onClick={() => st.gateStep()}
          >
            Gate step
          </BbBtn>
          <BbBtn title={`Fit the boards to the view${key('Home')}`} onClick={() => fit()}>
            Fit
          </BbBtn>
        </div>
      </div>
      {tabStrip}
      <div className="bb-body">
        <aside className="bb-rail" aria-label="Parts">
          <h3>Tray</h3>
          {tray.length === 0 && (
            <div className="bb-rail__empty">Every schematic part is seated.</div>
          )}
          {tray.map((p) => (
            <button
              key={p.id}
              type="button"
              className="bb-rail__item"
              aria-pressed={placing?.partId === p.id}
              disabled={powered}
              onClick={() =>
                placing?.partId === p.id ? st.setTool('select') : st.startPlacing(p.id)
              }
            >
              {p.kind === 'dip' ? `${p.id} ${p.part}` : p.id}
              <small>{trayCaption(doc, p)}</small>
            </button>
          ))}
          <h3>Breadboard parts</h3>
          {RESISTOR_VALUES.map((ohms) => (
            <button
              key={ohms}
              type="button"
              className="bb-rail__item"
              aria-pressed={tool === 'resistor' && resistorOhms === ohms}
              disabled={powered}
              onClick={() =>
                tool === 'resistor' && resistorOhms === ohms
                  ? st.setTool('select')
                  : st.startResistor(ohms)
              }
            >
              Resistor {formatOhms(ohms)}
            </button>
          ))}
          <button
            type="button"
            className="bb-rail__item"
            disabled={powered}
            onClick={() => st.addBoard('half', false)}
          >
            Half board
            <small>30 columns</small>
          </button>
          <button
            type="button"
            className="bb-rail__item"
            disabled={powered}
            onClick={() => st.addBoard('full', getPrefs().breadboardRailGap)}
          >
            Full board
            <small>60 columns</small>
          </button>
        </aside>
        <div className="bb-canvas-wrap" ref={wrapRef}>
          <canvas
            ref={canvasRef}
            className="bb-canvas"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onPointerLeave={(e) => {
              if (!isTouchEvent(e) && !dragRef.current) trackHover(null);
            }}
            onDoubleClick={onDoubleClick}
          />
          {notice && (
            <div className="bb-notice" role="status">
              {notice}
            </div>
          )}
          {coarse && selection && (
            <ActionBar
              doc={doc}
              selection={selection}
              powered={powered}
              pickedBend={pickedBend}
              onPickedBendGone={() => setPickedBend(null)}
            />
          )}
        </div>
        <aside className="bb-dock">
          <div className="bb-dock__tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={dockTab === 'nets'}
              onClick={() => st.setDockTab('nets')}
            >
              Nets <NetsBadge doc={doc} />
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dockTab === 'checks'}
              onClick={() => st.setDockTab('checks')}
            >
              Checks <ChecksBadge doc={doc} />
            </button>
          </div>
          <div className="bb-dock__body">
            {dockTab === 'nets' ? (
              <NetsTab doc={doc} shownNet={shownNet} />
            ) : (
              <ChecksTab doc={doc} />
            )}
          </div>
          <div className="bb-inspector">
            {selJumper ? (
              <>
                <h4>
                  Jumper {holeLabel(selJumper.a, multiBoard)} to{' '}
                  {holeLabel(selJumper.b, multiBoard)}
                </h4>
                <p>
                  {coarse
                    ? 'Hold the wire then drag to add a bend, hold a handle to move it.'
                    : 'Drag the wire to add a bend, drag a handle to move it, double-click a handle to remove it.'}{' '}
                  It cannot pass over a lead.
                </p>
                {selJumper.bends.length > 0 && (
                  <button
                    type="button"
                    className="tool-btn"
                    onClick={() => st.straighten(selJumper.id)}
                  >
                    Straighten
                  </button>
                )}
                <div className="bb-swatches" role="radiogroup" aria-label="Jumper colour">
                  {JUMPER_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      role="radio"
                      aria-checked={selJumper.color === c}
                      title={c}
                      className={`bb-swatch bb-swatch--${c}`}
                      onClick={() => st.setJumperColor(selJumper.id, c)}
                    />
                  ))}
                </div>
              </>
            ) : selPart ? (
              <PartInspector doc={doc} part={selPart} switches={switches} powered={powered} />
            ) : selBoard ? (
              <>
                <h4>
                  {selBoard.id}, {selBoard.size} board
                </h4>
                <p>
                  {selBoard.size === 'half' ? 30 : 60} columns. Drag it to move it with everything
                  on it.
                </p>
                {selBoard.size === 'full' && (
                  <label className="bb-inspector__check">
                    <input
                      type="checkbox"
                      checked={selBoard.railGap === true}
                      disabled={powered}
                      onChange={() => st.toggleRailGap(selBoard.id)}
                    />
                    Rails split at the middle
                  </label>
                )}
                <button
                  type="button"
                  className="tool-btn"
                  disabled={powered}
                  onClick={() => st.deleteBoard(selBoard.id)}
                >
                  Delete board
                </button>
              </>
            ) : (
              <p className="bb-inspector__empty">
                Nothing selected. {coarse ? 'Tap' : 'Hover'} a hole to see what it is joined to.
              </p>
            )}
          </div>
        </aside>
      </div>
      <div className="bb-status">
        <span>{hover ? holeLabel(hover, multiBoard) : '-'}</span>
        <span>{hover ? (netNameAt(doc, hover) ?? 'no net') : ''}</span>
        {docError && (
          <span className="circuit-error" role="alert">
            {docError}
          </span>
        )}
        <span className="bb-status__hint">{hint}</span>
      </div>
      {report && <UpdateReportDialog report={report} onClose={() => st.closeReport()} />}
    </div>
  );
}

const isSeatPlaced = (doc: Breadboard, partId: string): boolean => {
  const part = doc.parts.find((p) => p.id === partId);
  return part?.kind === 'dip' || part?.kind === 'switch';
};

/** Update reads the schematic open in the Circuit workbench, from memory. */
export function runUpdate(): void {
  const cs = useCircuitStore.getState();
  useBreadboardStore.getState().update(cs.board, cs.chipLib);
}

function BbBtn(props: {
  active?: boolean;
  disabled?: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="tool-btn tool-btn--labelled"
      aria-pressed={props.active}
      disabled={props.disabled}
      title={props.title}
      onClick={props.onClick}
    >
      <span className="tool-btn__label">{props.children}</span>
    </button>
  );
}

function NetsBadge({ doc }: { doc: Breadboard }) {
  const list = netsChecklist(doc);
  return (
    <span className="bb-badge">
      {list.complete}/{list.total}
    </span>
  );
}

function countsOf(rows: readonly CheckRow[]) {
  const counts = { error: 0, warning: 0, info: 0 };
  for (const r of rows) counts[r.severity]++;
  return counts;
}

function ChecksBadge({ doc }: { doc: Breadboard }) {
  const { shown } = breadboardChecks(doc);
  return <CheckCounts counts={countsOf(shown)} />;
}

function NetsTab({ doc, shownNet }: { doc: Breadboard; shownNet: string | null }) {
  const list = netsChecklist(doc);
  const st = useBreadboardStore.getState();
  return (
    <div className="bb-nets">
      <p className="bb-nets__summary">
        <b>
          {list.complete} of {list.total}
        </b>{' '}
        nets complete
      </p>
      <p className="bb-nets__note">
        From {doc.source.file}. Pick a net to show what is still missing.
      </p>
      {list.nets.map((n) => (
        <button
          key={n.name}
          type="button"
          className={`bb-netrow bb-netrow--${n.state}`}
          aria-pressed={shownNet === n.name}
          onClick={() => st.setShownNet(shownNet === n.name ? null : n.name)}
        >
          <span className="bb-netrow__mark" aria-hidden="true">
            {n.state === 'complete' ? '✓' : n.state === 'joined' ? '×' : '○'}
          </span>
          <span className="bb-netrow__name">{n.name}</span>
          <span className="bb-netrow__state">{netStatus(n)}</span>
        </button>
      ))}
    </div>
  );
}

function ChecksTab({ doc }: { doc: Breadboard }) {
  const { shown, hidden } = breadboardChecks(doc);
  const [picked, setPicked] = useState<string | null>(null);
  const st = useBreadboardStore.getState();
  const rowEl = (row: CheckRow, isHidden: boolean) => {
    const target = selectionFor(doc, row.components);
    return (
      <div
        key={`${isHidden ? 'h' : 's'}:${row.id}`}
        className={`check-row${picked === row.id ? ' check-row--picked' : ''}${isHidden ? ' check-row--hidden' : ''}`}
      >
        <button
          type="button"
          className="check-row__main"
          disabled={!target}
          title={target ? 'Select it on the breadboard' : undefined}
          onClick={() => {
            setPicked(row.id);
            st.select(target);
          }}
        >
          <SeverityIcon severity={row.severity} />
          <span className="check-row__text">
            <span className="check-row__title">{row.title}</span>
            {row.detail && <span className="check-row__detail">{row.detail}</span>}
          </span>
        </button>
        {row.keys.length > 0 && (
          <button
            type="button"
            className="tool-btn check-row__hide"
            title={
              isHidden ? 'Show this check again' : 'Hide this check; saved with the breadboard'
            }
            onClick={() => st.setChecksHidden(row.keys, !isHidden)}
          >
            {isHidden ? 'Unhide' : 'Hide'}
          </button>
        )}
      </div>
    );
  };
  const groups = (['error', 'warning', 'info'] as const)
    .map((severity) => ({ severity, rows: shown.filter((r) => r.severity === severity) }))
    .filter((g) => g.rows.length > 0);
  const label = { error: 'Errors', warning: 'Warnings', info: 'Info' } as const;
  return (
    <div className="checks-panel">
      {groups.length === 0 && <div className="wave-panel__empty">No problems.</div>}
      {groups.map((g) => (
        <section key={g.severity}>
          <h3 className="checks-panel__group">{label[g.severity]}</h3>
          {g.rows.map((r) => rowEl(r, false))}
        </section>
      ))}
      {hidden.length > 0 && (
        <section>
          <h3 className="checks-panel__group">Hidden</h3>
          {hidden.map((r) => rowEl(r, true))}
        </section>
      )}
    </div>
  );
}

function PartInspector({
  doc,
  part,
  switches,
  powered,
}: {
  doc: Breadboard;
  part: BbPart;
  switches: Record<string, 0 | 1>;
  powered: boolean;
}) {
  const st = useBreadboardStore.getState();
  const multi = doc.boards.length > 1;
  const leads = partLeads(part);
  const at = (pin: string) => {
    const lead = leads.find((l) => l.pin === pin);
    return lead ? holeLabel(lead.hole, multi) : 'not seated';
  };
  switch (part.kind) {
    case 'dip': {
      const pkg = getPackage(part.part);
      const n = pkg ? dipPinCountOf(pkg.package) : 0;
      const seat = part.seat;
      const packed = doc.snapshot.packing.filter((g) => g.dip === part.id);
      return (
        <>
          <h4>
            {part.id} {part.part}
          </h4>
          <p>
            {pkg?.device ?? 'DIP'}.
            {seat && n > 0 && (
              <>
                {' '}
                Columns {seat.col} to {seat.col + n / 2 - 1}, pin 1 at{' '}
                {holeLabel(dipPinHole(seat, n, 1), multi)}
                {seat.rot === 180 ? ' (rotated 180°)' : ''}.
              </>
            )}
          </p>
          {packed.length > 0 && (
            <p>
              {packed
                .map((g) => `gate ${g.section}: ${g.path.split('/').pop() ?? g.path}`)
                .join(', ')}
            </p>
          )}
        </>
      );
    }
    case 'resistor':
      return (
        <>
          <h4>{part.id} resistor</h4>
          <p>
            {formatOhms(part.ohms)}, {at('1')} to {at('2')}. Breadboard only: a plain connection, or
            a pull when one leg is on a rail.
          </p>
          <div className="bb-ohms" role="radiogroup" aria-label="Resistance">
            {RESISTOR_VALUES.map((ohms) => (
              <button
                key={ohms}
                type="button"
                role="radio"
                aria-checked={part.ohms === ohms}
                className="tool-btn"
                onClick={() => st.setResistorOhms(part.id, ohms)}
              >
                {formatOhms(ohms)}
              </button>
            ))}
          </div>
        </>
      );
    case 'led':
      return (
        <>
          <h4>
            {part.id} LED, {part.color}
          </h4>
          <p>
            Anode {at('A')}, cathode {at('K')}.
          </p>
        </>
      );
    case 'switch':
      return (
        <>
          <h4>{part.id} slide switch</h4>
          <p>
            Common in {at('2')}, joined to leg {switches[part.id] === 1 ? 3 : 1}.{' '}
            {powered ? 'Click it to flip it.' : 'Power on, then click it to flip it.'}
          </p>
        </>
      );
    case 'button':
      return (
        <>
          <h4>{part.id} push button</h4>
          <p>
            Legs {at('1')} and {at('2')}.{' '}
            {powered ? 'Press and hold it.' : 'Power on, then press it.'}
          </p>
        </>
      );
  }
}

/** Touch has no double-click and no R key: the selection's commands as buttons. */
function ActionBar({
  doc,
  selection,
  powered,
  pickedBend,
  onPickedBendGone,
}: {
  doc: Breadboard;
  selection: NonNullable<BbSelection>;
  powered: boolean;
  pickedBend: number | null;
  onPickedBendGone: () => void;
}) {
  const st = useBreadboardStore.getState();
  const part = selection.kind === 'part' ? doc.parts.find((p) => p.id === selection.id) : undefined;
  const jumper =
    selection.kind === 'jumper' ? doc.jumpers.find((j) => j.id === selection.id) : undefined;
  return (
    <div className="bb-actionbar" role="toolbar" aria-label="Selection">
      {part && (
        <button type="button" className="tool-btn" disabled={powered} onClick={() => st.rotate()}>
          Rotate
        </button>
      )}
      {part && part.kind !== 'resistor' && (
        <button
          type="button"
          className="tool-btn"
          disabled={powered}
          onClick={() => st.returnToTray(part.id)}
        >
          Return to tray
        </button>
      )}
      {jumper && pickedBend !== null && pickedBend < jumper.bends.length && (
        <button
          type="button"
          className="tool-btn"
          onClick={() => {
            st.setJumperBends(
              jumper.id,
              jumper.bends.filter((_, i) => i !== pickedBend),
            );
            onPickedBendGone();
          }}
        >
          Remove bend
        </button>
      )}
      {jumper && jumper.bends.length > 0 && (
        <button type="button" className="tool-btn" onClick={() => st.straighten(jumper.id)}>
          Straighten
        </button>
      )}
      {(jumper || part?.kind === 'resistor') && (
        <button
          type="button"
          className="tool-btn"
          disabled={powered}
          onClick={() => st.deleteSelection()}
        >
          Delete
        </button>
      )}
    </div>
  );
}
