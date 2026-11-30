import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import './circuit.css';
import {
  isLedColor,
  isLedShape,
  LED_COLORS,
  schematicTheme,
  type LedColor,
  type LedShape,
  type Theme,
} from '../../render/theme';
import {
  keepCentreOnHeightLoss,
  screenToWorld,
  worldToScreen,
  type Vec2,
  type Viewport,
} from '../../render/scene';
import {
  soleSelectedNetLabel,
  useCircuitStore,
  VARIABLE_ARITY_GATES,
  type ComponentPins,
  type Tab,
  type Tool,
} from './circuitStore';

/** Gate kinds a wired gate can be swapped between: one shared pin vocabulary
 *  (a0..an, y), so no wire is disturbed by the change. */
const SWAPPABLE_GATE_KINDS = ['and', 'or', 'nand', 'nor', 'xor', 'xnor'] as const;
import { MAX_WIDTH } from '../../core/value/busValue';
import { clampInt, clampIntoCanvas, clampPopupToCanvas, parseConstantValue } from './paramEdit';
import { useToolPopup } from './toolPopup';
import { bounceOn } from '../../core/sim/primitives/bounce';
import {
  contactToGround,
  ledActiveLow,
  spdtPosition,
  type Throw,
} from '../../core/sim/primitives/stimulus';
import { timerValues } from '../../core/sim/primitives/timer555';
import { frameAdvance, RUN_SPEED_PRESETS, runSpeedLabel } from './runSpeed';
import { renderPreviewParams } from './paramPreview';
import { ledPolarityReanchor } from './ledReanchor';
import { clampParamValue, clampWidth, isWidthCapable, paramKeysFor } from './paramSpecs';
import { warnPulse } from '../../render/anim';
import { liveParamsOnly, paramLiveness } from './paramLiveness';
import { TimerFields } from './TimerFields';
import {
  parseTimerFields,
  parseTimerValue,
  timerFieldText,
  type TimerFieldText,
} from './timerOverlay';
import {
  parsePatternFields,
  patternFieldText,
  type PatternFieldText,
  type PatternTextField,
} from './patternOverlay';
import {
  NOTICE_LINGER_MS,
  NoticePolicy,
  blockedText,
  buildBlockedReason,
  makeHaptic,
  type BlockedReason,
} from './blockedNotice';
import type { Params } from '../../core/sim/primitives/types';
import {
  collectPinTargets,
  labelExempt,
  nearestCompatiblePin,
  occupancyKey,
  smartConnectTargets,
  wiredPinKeys,
  type PinTarget,
} from './pinTargets';
import { groupMemberBounds, groupNameBox, groupRects, renderBoard } from './editorScene';
import { circuitDrawnBounds, fitViewport } from './fitView';
import { createFitHold } from './fitHold';
import { groupContaining, groupHandleAt, groupMemberIds } from './groupHit';
import { useCompact, useLandscape } from '../compact';
import { useBackLayer } from '../backStack';
import { useCoarsePointer } from '../pointerKind';
import { SelectionActionBar } from './SelectionActionBar';
import { LONG_PRESS_MS, initialGestureState, reduceGesture, type Intent } from './touchGestures';
import { WaveformPanel } from './WaveformPanel';
import { ChallengePill, ViewOnlyChallenge, useLessonOpen } from './ChallengePanel';
import { ChallengeDialog } from './ChallengeDialog';
import { useChallengeStore } from './challengeStore';
import { useOnboardingStore } from '../onboarding/onboardingStore';
import { challengeMenuItems } from './challengeMenu';
import { buildStaOverlay } from './staOverlay';
import { activeChecks, checksTabShown, revealViewport, setChecksTheme } from './checksView';
import type { RoutablePin } from './autoRoute';
import { routeInBackground, type BackgroundRoute } from './routeInBackground';
import { StaCard } from './StaCard';
import {
  buildLocalGeometry,
  resolveComponentPins,
  oneLine,
  symbolBounds,
  worldToLocal,
} from '../../render/glyphs/symbol';
import {
  buttonCapCircle,
  buttonLayout,
  dipBankLayout,
  dipCellIndexAt,
} from '../../render/glyphs/io';
import { rectContains, rectFromPoints, rectsIntersect, type Rect } from '../../render/scene';
import {
  boardFileName,
  breadboardFileName,
  pickDocumentFile,
  readDocumentFile,
} from '../../io/boardFile';
import { useShellStore } from '../store';
import type {
  ChipLibrary,
  Circuit,
  Component,
  ComponentKind,
  Junction,
  PaletteSlot,
  ParamValue,
  PinDir,
  Point,
  Wire,
  WireEnd,
} from '../../core/model/types';
import { VENDOR_NAME, type DatasheetColumn } from '../../core/parts/partsDb';
import { ColorSwatches } from './ColorSwatches';
import { wireDisplayInfo } from './wireDisplay';
import { trackPathOfNet, trackWireIds } from './trackWires';
import { recoloredWire, styledGroup } from '../../core/model/palette';
import { isOutputSlot } from '../../core/model/pinSlots';
import {
  alignDeltas,
  distributeDeltas,
  dragCorner,
  groupRotate,
  halfSnap,
  normalizeBends,
  orthogonalPolyline,
  routeAvoiding,
  pinExitSide,
  PIN_STUB,
  type Side,
  packDeltas,
  pointInPolygon,
  polylineIntersectsPolygon,
  polylineIntersectsRect,
  projectOntoSegment,
  rectIntersectsPolygon,
  rotatePointAround,
  rotatePointSnapped,
  stretchWirePoints,
  pointAlongPolyline,
  tAlongPolyline,
  wiresCrossedBy,
  type AlignMode,
  type DistributeAxis,
} from './wireGeom';
import { circuitBounds, circuitRoutes, componentGeometry } from './routeCache';
import {
  inoutFaces,
  outputAlignedWithInputs,
  smartConnect,
  smartConnectChainWithin,
  smartConnectSingleSource,
  type ChainComp,
} from './smartConnect';
import {
  LOOSE_HIT_RADIUS,
  MIN_HIT_RADIUS,
  loosePinRadius,
  WIRE_BODY_HIT_RADIUS,
  hitRadius,
} from '../../render/hitTest';
import {
  continuesCycle,
  hoverPick,
  keyTargets,
  keptCandidate,
  nextCandidate,
  rankHandles,
  type ClickCycle,
  type HandleHit,
} from './selectionCycle';
import { PreviewController } from '../../render/ghostPreview';
import { PackageDialog } from './PackageDialog';
import { ImportChipDialog } from './ImportChipDialog';
import { openChipFile, type PickedChip } from '../document/openChips';
import { planEmbedded } from '../document/embeddedChips';
import { saveOpenChip } from '../document/chipSave';
import { isBuiltinChipDef } from '../../core/parts/packages';
import { BuildCircuitDialog } from './BuildCircuitDialog';
import { componentPaths } from '../../core/model/compile';
import { isNudgeTarget, keyBelongsElsewhere, type KeyTarget } from '../panelKeys';
import { circuitFromNetlist } from './buildCircuit';
import { LabelConflictDialog } from './LabelConflictDialog';
import { CloseTabDialog } from './CloseTabDialog';
import { ExportDialog } from '../export/ExportDialog';
import {
  alignSplicePos,
  canHealSelection,
  findSpliceWire,
  splicePins,
  type SplicePins,
} from './spliceOnWire';
import { extractInternalSelection } from './duplicate';
import { FsmLinkStrip, FsmUpdateReportDialog, UnlinkGroupDialog } from './FsmLinkStrip';
import type { UpdateReport } from './fsmBoard';
import { useLinkRows } from './fsmLinks';
import { openMachineFiles } from '../workbench-states/machineDocument';
import { getPrefs, usePrefsStore } from '../prefs';
import { sevenSegCommon } from '../../core/sim/primitives/display';
import { clearParam, STATEFUL_KINDS, type ClearMode } from '../../core/sim/primitives/sequential';
import {
  RAM_DEFAULT_ADDRESS_BITS,
  RAM_DEFAULT_WIDTH,
  RAM_MAX_ADDRESS_BITS,
} from '../../core/sim/primitives/ram';
import { COUNTER_DEFAULT_WIDTH } from '../../core/sim/primitives/counter';
import { SHIFTREG_DEFAULT_WIDTH } from '../../core/sim/primitives/shiftreg';
import { busLabelHitPoints, busMarkedWires } from './busBadge';
import { useContributeMenus, useMenuCommand } from '../menu/MenuProvider';
import type { Menu, MenuCommand } from '../menu/menuModel';
import { BREADBOARD_ENABLED } from '../../io/features';
import { CIRCUIT_COMMANDS } from '../menu/circuitCommands';
import { GATE_STEP_TIP, SETTLE_TIP, SETTLED_TEXT, simStatusText, withFlipped } from './gateStep';
import { SHORTCUTS, historyKey } from '../menu/shortcuts';
import { getPrimitive, hasPrimitive } from '../../core/sim/primitives/registry';
import { serializePinView, type PinViewState } from '../../core/sim/primitives/busPins';
import { currentPinView, pinViewGroupsFor } from './pinViewUI';
import {
  bareBubbleGeometry,
  bubbleAnchors,
  GATE_KINDS,
  gateContainsLocalPoint,
  gateLayout,
  isBareBubble,
  type GateKind,
} from '../../render/glyphs/gates';
import { primitivePins, transformGeometry } from '../../render/glyphs/symbol';
import {
  getInputBubbles,
  getOutputBubble,
  isBubbleEligibleGate,
  normalizeGateComponent,
} from '../../core/gates/bubbleModel';
import { connectedPins, netWireIds, netWiresOf } from '../../core/gates/netGraph';
import {
  absorbInverterIntoDriver,
  isStandaloneInverter,
  mergeInversionsUpstream,
  type TransformGeom,
} from '../../core/gates/transform';
import type { PushMove } from './bubble/pushController';
import {
  dragDirectionPoles,
  nearestArrowKey,
  oppositeArrow,
  type ArrowKey,
} from './bubble/bubbleGeometry';
import { nextFocus } from './bubble/focusOrder';
import { AnalyzeDrawer } from './AnalyzeDrawer';
import { useTypedFunction } from './typedFunction';
import { useReferenceDrawer, useReferenceDrawerControl } from '../components/ReferenceDrawer';
import {
  analysisTablesOf,
  NO_OUTPUT_MESSAGE,
  OUTPUT_TERMINAL_KINDS,
} from '../../core/gates/verify';
import { gateExpressions, hasSubExpressions } from '../../core/gates/subexpr';
import type { Expr } from '../../core/boolean/expr';

import { PaletteRail } from './PaletteRail';
import { ToolIcon, type IconName } from '../components/ToolIcon';
import { modalKeysHeld } from '../modalKeys';
import { LessonHeadline, LessonPanel } from '../lesson/LessonPanel';
import { useLessonStore } from '../lesson/lessonStore';
import { handleLessonKey } from '../lesson/lessonKeys';
import { LessonCanvasBar, LessonInspector, LessonStepList } from '../lesson/LessonEditor';
import { useLessonEditorStore } from '../lesson/lessonEditorStore';
import { useBreadboardStore } from '../workbench-breadboard/breadboardStore';
import { BreadboardView, runUpdate } from '../workbench-breadboard/BreadboardView';
import { closeBreadboard } from '../workbench-breadboard/breadboardDocument';
import { breadboardMenu, menusWhileBreadboardFront } from '../workbench-breadboard/breadboardMenus';
import { handleLessonEditorKey } from '../lesson/lessonEditorKeys';
import { LessonWorkspace } from '../lesson/workspace/LessonWorkspace';
import { useWorkspaceStore } from '../lesson/workspace/workspaceStore';
import { lockMenusForLessonEditor, lockMenusForLessonRunner } from '../lesson/lessonLock';

interface DragState {
  ids: Set<string>;
  last: Vec2;
  dx: number;
  dy: number;
  // Alt+drag: leave touched wires behind, cut at their pre-move pin position.
  detach: boolean;
}

interface PanState {
  startClient: Vec2;
  startPan: Vec2;
}

interface LassoState {
  start: Vec2;
  current: Vec2;
  // Pre-existing selection to union with (Ctrl-drag adds to selection).
  base: Set<string>;
  /** Points collected in freehand mode; empty means the rectangle marquee. */
  path: Vec2[];
}

interface CutState {
  /** The stroke as drawn, so a curved sweep cuts what it passes through. */
  path: Vec2[];
  flagged: Set<string>;
}

// M4.3: segment drag slides a segment perpendicular to itself only (KiCad);
// corner drag is a distinct mode -- an interior vertex follows the cursor on
// both axes while its neighbors stay fixed and each adjacent leg re-elbows
// (see wireGeom's `dragCorner`). Both modes keep a live `bends` array `draw()`
// splices onto the wire for the preview, and commit through the same
// `setWirePoints` call on pointer-up.
interface WireDragStateSegment {
  mode: 'segment';
  wireId: string;
  bends: Vec2[]; // materialized interior bend points, live-updated
  origBends: Vec2[]; // frozen snapshot at drag start; every frame rebuilds `bends` from this
  orig: [Vec2, Vec2]; // dragged segment's original bend positions
  bi0: number; // index into origBends of the dragged segment's first end
  // Resolved pin positions the wire's true ends are pinned to -- the anchor
  // beyond origBends[0]/[length-1] when the dragged segment is endpoint-
  // adjacent (origBends has no entry further out than the pin itself there).
  pinA: Vec2;
  pinB: Vec2;
  axis: 'h' | 'v';
  startWorld: Vec2;
  moved: boolean;
}

interface WireDragStateCorner {
  mode: 'corner';
  wireId: string;
  bends: Vec2[]; // live-updated interior bend points
  displayPts: Vec2[]; // frozen full polyline (incl. both resolved endpoints) at drag start
  cornerIdx: number; // index into displayPts of the vertex being dragged
  moved: boolean;
}

type WireDragState = WireDragStateSegment | WireDragStateCorner;

// B3b: dragging a wire's own dangling free end (no component/junction owns
// it) -- distinct from WireDragState, which drags a segment/corner of an
// otherwise-anchored wire. `pos` is grid-snapped and live-updated each move;
// `moved` gates whether pointer-up commits (a zero-movement press+release
// shouldn't create an undo step).
// Align/distribute/pack labels, shared by the Edit menu and anything else
// that offers the same commands.
const ALIGN_ITEMS: [AlignMode, string][] = [
  ['left', 'Align left edges'],
  ['right', 'Align right edges'],
  ['top', 'Align top edges'],
  ['bottom', 'Align bottom edges'],
  ['centerX', 'Align horizontal centers'],
  ['centerY', 'Align vertical centers'],
];

const DISTRIBUTE_ITEMS: [DistributeAxis, string][] = [
  ['x', 'Distribute horizontally'],
  ['y', 'Distribute vertically'],
];

const PACK_ITEMS: [DistributeAxis, string][] = [
  ['x', 'Pack horizontally'],
  ['y', 'Pack vertically'],
];

interface FreeEndDragState {
  wireId: string;
  end: 'a' | 'b';
  pos: Vec2;
  moved: boolean;
}

/** Sliding a bus wire's width badge along its own route. `t` is the live
 *  arc-length fraction; `moved` gates the commit so a press+release with no
 *  movement leaves no undo step, like every other drag here. */
interface BusLabelDragState {
  wireId: string;
  t: number;
  moved: boolean;
}

interface SmartConnectState {
  // undefined: no-hover resolve-from-selection-alone (P1.5).
  targetId: string | undefined;
  rotation: number;
  pairs: { source: PinTarget; target: PinTarget }[];
}

/** A pending wire starts from a pin, a free grid point (Wire tool, empty
 *  canvas), or (B4) right on an existing wire's body/junction -- `worldPos`
 *  is the actual hit-tested snapped point in that case, not a bare grid
 *  round, so the ghost preview starts exactly on the wire; resolved into a
 *  real junction (or degraded to a plain free start) at commit time via
 *  `wireFromStart`, never at pointer-down (an Esc-canceled wire must leave
 *  no trace). */
type WiringStart =
  | PinTarget
  | { kind: 'freeStart'; worldPos: Vec2 }
  | { kind: 'onWire'; worldPos: Vec2 };

/** A bubble mid-drag (bubble-push mode): the grabbed terminal, its gate's
 *  body center for toward/away classification, and the live cursor for the
 *  ghost bubble. */
interface BubbleDragState {
  gateId: string;
  pin: string;
  side: 'input' | 'output';
  anchor: Vec2;
  gateCenter: Vec2;
  /** Downstream pole (far end of the inverter's own output wire) for the
   *  two-pole direction read; only set where gateCenter is a remote,
   *  heuristically-resolved point (bare marker / standalone-inverter body). */
  awayPole?: Vec2 | undefined;
  cursor: Vec2;
  d: number;
  /** Standalone-inverter body grabbed whole; gateCenter is the upstream
   *  driver's center ('toward' = absorb into the driver). */
  body?: boolean;
  /** Keyboard pseudo-drag: no cursor distance to read, so an input bubble's
   *  away move is always the junction-wide merge, never the short-drag
   *  materialize. */
  keyboard?: boolean;
}

const isFreeStart = (w: WiringStart): w is { kind: 'freeStart'; worldPos: Vec2 } =>
  'kind' in w && w.kind === 'freeStart';
const isOnWireStart = (w: WiringStart): w is { kind: 'onWire'; worldPos: Vec2 } =>
  'kind' in w && w.kind === 'onWire';

// Owner decision 2026-07-10: post-2x-rescale default density; retune after TV review.
const DEFAULT_ZOOM = 0.8;
// Low enough for a bus board to fit a 320px phone; the grid hides itself well before this.
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 4;
const ZOOM_FACTOR = 1.1;
const DEFAULT_VIEW: Viewport = { panX: -16, panY: -24, zoom: DEFAULT_ZOOM };

/** Movement below this is a tap, not a drag -- a finger never holds still. */
const TAP_SLOP = 6;

/** Arrow-key nudge direction, in grid steps. */
const NUDGE_DIRECTION: Readonly<Record<string, Vec2>> = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
};
/** Grid steps per Shift+Arrow press. */
const NUDGE_COARSE_STEPS = 4;

// Only toggle/constant/probe/busdisplay/port/decoder/encoder/mux
// get the width param overlay, each with its own shape (see paramEdit
// state + onCanvasDoubleClick).
// Long enough that a drag or a burst of typing writes once, short enough
// that a crash loses at most a moment's work.
/** Palette floor, matching `.circuit-palette`'s CSS default width. */
const PALETTE_MIN_W = 116;

/** Fixed order: the preference picks which is armed, never where it sits. */
const SELECT_SHAPES: readonly [freehand: boolean, label: string][] = [
  [true, 'Lasso'],
  [false, 'Marquee'],
];

/** One offscreen context, reused: creating a canvas per measurement pass runs
 *  on every pointer move of a palette drag. */
let measureCtx: CanvasRenderingContext2D | null = null;
function textMeasureContext(): CanvasRenderingContext2D | null {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  return measureCtx;
}

const WIDTH_LABEL_KINDS = new Set(['inport', 'outport', 'probe', 'busdisplay', 'led']);
// Long enough to spin up a budget phone's vibration motor.
const LIFT_BUZZ_MS = 30;
// Screen px: two clicks this close are "the same spot" for selection cycling; a fingertip lands looser.
const CLICK_SLOP_PX = 6;
const TAP_CYCLE_SLOP_PX = 16;
// A pull draws no caption, so its overlay offers the width alone.
const PULL_KINDS = new Set(['pullup', 'pulldown']);

const NEXT_COLUMN: Record<DatasheetColumn, DatasheetColumn> = {
  typ: 'max',
  max: 'min',
  min: 'typ',
};
// Distinctive-shape gate kinds get a shape-accurate click hit-test instead
// of bbox; lasso/routing stay bbox, via GATE_SHAPE_KINDS being scoped to
// click dispatch only.
const GATE_SHAPE_KINDS = new Set<string>(GATE_KINDS);

/** Kinds whose label is a caption the reader looks at, so it may run to a
 *  second row (Shift+Enter). A port, a net label and a clock are excluded on
 *  purpose: their text is a net identifier, not a caption. */
const CAPTION_KINDS = new Set(['led', 'probe', 'busdisplay', 'toggle', 'switch', 'button', 'spdt']);

/** The wires a wire colour overlay restyles. */
function styledWireIds(se: {
  ids: ReadonlySet<string>;
  netIds: ReadonlySet<string>;
  wholeNet: boolean;
}): ReadonlySet<string> {
  return se.wholeNet ? se.netIds : se.ids;
}

/** A press outside an open overlay commits it, as Enter does; a stray click must not discard. */
function useCommitOnPressOutside(
  boxRef: React.RefObject<HTMLDivElement | null>,
  commit: (() => void) | null,
) {
  // Registered once per open/close, so the listener calls through the ref, not a stale snapshot.
  const commitRef = useRef(commit);
  commitRef.current = commit;
  const open = commit !== null;
  useEffect(() => {
    if (!open) return;
    const onDocPointerDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) commitRef.current?.();
    };
    document.addEventListener('pointerdown', onDocPointerDown, true);
    return () => document.removeEventListener('pointerdown', onDocPointerDown, true);
  }, [open, boxRef]);
}

export function CircuitWorkbench() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const themeRef = useRef<Theme | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const wiringRef = useRef<WiringStart | null>(null);
  // The ref is what every handler reads synchronously mid-gesture; this mirror
  // exists only so the toolbar can re-render, since a wire in flight turns the
  // wire button into its own cancel. Always set through setWiringStart.
  const [wiring, setWiring] = useState(false);
  // Which tool was armed when the wire began, so switching tools can abandon
  // it without also abandoning the wire that pressing W just started.
  const wiringToolRef = useRef<string | null>(null);
  const setWiringStart = (next: WiringStart | null) => {
    wiringRef.current = next;
    wiringToolRef.current = next ? store.getState().tool.kind : null;
    setWiring(next !== null);
  };
  const [viewport, setViewport] = useState<Viewport>(DEFAULT_VIEW);
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const panRef = useRef<PanState | null>(null);
  const lassoRef = useRef<LassoState | null>(null);
  // Session-only, like the palette width: which shape the lasso draws.
  const [lassoFreehand, setLassoFreehand] = useState(
    () => getPrefs().defaultSelectShape === 'lasso',
  );
  const {
    open: lassoMenuOpen,
    setOpen: setLassoMenuOpen,
    anchorRef: lassoMenuRef,
    popupRef: lassoPopupRef,
  } = useToolPopup();
  const speedMenu = useToolPopup();
  const lassoFreehandRef = useRef(lassoFreehand);
  lassoFreehandRef.current = lassoFreehand;
  const cutRef = useRef<CutState | null>(null);
  // P1.6: bend points committed so far on the in-progress wire (empty-grid
  // clicks push here and keep drawing instead of ending the wire); reset
  // whenever a new wire starts or the pending one completes/cancels.
  const wireBendsRef = useRef<Vec2[]>([]);
  const smartConnectRef = useRef<SmartConnectState | null>(null);
  // Duplicate ghost: `base` keeps the source's own ids/positions (fresh ids
  // are only minted on commit, via commitDuplicate). `offset` is recomputed
  // on every cursor move (M4.5) as `snap(cursorWorld) - groupTopLeft(base)`
  // -- an anchor-plus-delta scheme (the pre-M4.5 shape) preserved the base's
  // absolute location instead of following the cursor whenever the anchor
  // went stale; this way the ghost's top-left is always exactly where the
  // place tool would put a fresh single component, single-component
  // duplicate included (byte-identical anchoring). `stamp`: Shift+D keeps
  // placing (mirrors place-tool stamping) -- a click commits and the ghost
  // stays live for another; Ctrl+V is single-shot.
  const duplicateRef = useRef<{
    base: Circuit;
    offset: Vec2;
    stamp: boolean;
  } | null>(null);
  const clipboardRef = useRef<Circuit | null>(null);
  const lastMouseWorldRef = useRef<Vec2>({ x: 0, y: 0 });
  const wireDragRef = useRef<WireDragState | null>(null);
  const freeEndDragRef = useRef<FreeEndDragState | null>(null);
  const busLabelDragRef = useRef<BusLabelDragState | null>(null);
  const hoverItemRef = useRef<string | null>(null);
  /** Last hovered net-label NAME, so the peer highlight repaints on change
   *  instead of on every pointer move. */
  const hoverLabelNameRef = useRef<string | null>(null);
  const ghostRef = useRef(new PreviewController<Component>());
  const ghostPoseRef = useRef<{ rot: NonNullable<Component['rot']>; mirror: boolean }>({
    rot: 0,
    mirror: false,
  });
  const [hoverPin, setHoverPin] = useState<Vec2 | undefined>(undefined);
  // P2.5: inline pin rename overlay -- a port double-click opens a tiny
  // text input positioned at the glyph in screen space.
  const [renaming, setRenaming] = useState<{
    id: string;
    screen: Vec2;
    value: string;
    flash?: boolean;
    /** Powered: a read-only field holding the refusal, not an editor. */
    refused?: boolean;
  } | null>(null);
  const renamingRef = useRef(renaming);
  renamingRef.current = renaming;
  const renameInputRef = useRef<HTMLElement | null>(null);
  // Set by a placement that opened the field: the same press's mousedown would
  // otherwise move focus to the page and commit the field empty.
  const keepRenameFocusRef = useRef(false);

  // Blocked-gesture feedback. The flash lives in a ref + rAF (it must not
  // re-render the tree 60 times for a 400ms pulse); only the words are state.
  const blockedRef = useRef<{ ids: Set<string>; start: number } | null>(null);
  const blockedRafRef = useRef<number | null>(null);
  const noticePolicyRef = useRef(new NoticePolicy());
  const hapticRef = useRef(
    makeHaptic((ms) => {
      // Android Chrome only; a silent no-op everywhere else, which is why it
      // never carries the feedback on its own.
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function')
        navigator.vibrate(ms);
    }),
  );
  // Shake on the param overlay when a greyed field is pressed: the flash lands
  // on the board, but the finger is on the popup, so the popup answers too.
  const [paramShake, setParamShake] = useState(false);
  const paramShakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tidying, setTidying] = useState<BackgroundRoute | null>(null);
  const tidyingRef = useRef<BackgroundRoute | null>(null);

  const [packaging, setPackaging] = useState(false);
  const [building, setBuilding] = useState<{ expression?: string } | null>(null);
  /** How many wires the pending smart-connect proposal would add; 0 = none. */
  const [connectPairs, setConnectPairs] = useState(0);
  // Component's own screen-space bounds at popup-open time, kept alongside
  // `screen` so a layout effect can flip/clamp the popup into the canvas
  // once its real rendered size is known (can't compute this up front --
  // content height varies by kind/field values).
  interface PopupAnchor {
    compLeft: number;
    compTop: number;
    compRight: number;
    compBottom: number;
  }
  // Clock param overlay (double-click a clock): ns-facing inputs over ps storage.
  const [clockEdit, setClockEdit] = useState<{
    id: string;
    screen: Vec2;
    anchor: PopupAnchor;
    name: string;
    periodNs: number;
    dutyPct: number;
    phaseNs: number;
    flash?: boolean;
  } | null>(null);
  const clockEditBoxRef = useRef<HTMLDivElement | null>(null);
  const [patternEdit, setPatternEdit] = useState<
    | (PatternFieldText & {
        id: string;
        screen: Vec2;
        anchor: PopupAnchor;
        name: string;
        flash?: PatternTextField | 'name' | undefined;
      })
    | null
  >(null);
  const patternEditBoxRef = useRef<HTMLDivElement | null>(null);
  // Group or wire colour overlay. Picks preview on the canvas and commit
  // together, so the whole visit is one undo step.
  const [styleEdit, setStyleEdit] = useState<
    | {
        kind: 'group';
        id: string;
        screen: Vec2;
        anchor: PopupAnchor;
        name: string;
        color: PaletteSlot | null;
        tab: boolean;
        flash?: boolean;
      }
    | {
        kind: 'wire';
        ids: ReadonlySet<string>;
        /** `ids` plus every wire on their nets, for the whole-net option. */
        netIds: ReadonlySet<string>;
        wholeNet: boolean;
        screen: Vec2;
        anchor: PopupAnchor;
        /** Undefined while the wires disagree and nothing has been picked. */
        color: PaletteSlot | null | undefined;
      }
    | null
  >(null);
  const styleEditBoxRef = useRef<HTMLDivElement | null>(null);
  const styleEditRef = useRef(styleEdit);
  styleEditRef.current = styleEdit;
  // Width/param overlay (double-click, clock precedent): one shape for
  // every width-editable kind; unused fields per kind stay undefined.
  const [paramEdit, setParamEdit] = useState<{
    id: string;
    kind: ComponentKind;
    screen: Vec2;
    anchor: PopupAnchor;
    name?: string;
    width?: number;
    initial?: number;
    valueText?: string;
    hasEnable?: boolean;
    hasCascade?: boolean;
    /** DFF: the active-low preset and clear pins. */
    asyncSet?: boolean;
    asyncClear?: boolean;
    form?: 'nor' | 'nand';
    clear?: ClearMode;
    hasLoad?: boolean;
    parallelOut?: boolean;
    outputEnable?: boolean;
    bounce?: boolean;
    toGround?: boolean;
    activeLow?: boolean;
    position?: Throw;
    /** 555: R and C as typed, so a half-typed value survives a re-render. */
    timer?: TimerFieldText;
    inputs?: number;
    /** Gate-kind swap (variable-arity gates only): same pin vocabulary, so
     *  every wire survives the change. */
    swapKind?: string;
    selSide?: 'bottom' | 'top';
    /** LED and 7-segment: physical properties, so they belong to the instance. */
    color?: LedColor;
    shape?: LedShape;
    /** 7-segment only: which rail the tied commons expect. */
    common?: 'cathode' | 'anode';
    // Per-pin-group bus expand/collapse. Keys and eligibility come from
    // pinViewUI.ts's pinViewGroupsFor. Serialized into the `pinView` param
    // string on commit.
    pinView: Record<string, PinViewState>;
    flash?: boolean;
    // Task 6 batch param edit. `ids` is every component the commit applies
    // to -- [id] alone (today's single-component shape) unless this opened
    // on a multi-selection with a non-empty shared descriptor-key
    // intersection, in which case `batchKeys` names exactly the fields
    // shown/applied to the OTHER selected components (pinView/name/label
    // stay scoped to `id` alone regardless -- decisions 1/4).
    ids: string[];
    batchKeys?: ReadonlySet<string>;
    focusedField: string | null;
  } | null>(null);
  const paramEditBoxRef = useRef<HTMLDivElement | null>(null);
  // Pending render-only param values: drawn, never written, so Esc reverts by
  // dropping the overlay. Filled below, where the helpers it reuses exist.
  const paramPreviewRef = useRef<Map<string, Record<string, ParamValue>> | null>(null);
  // Momentary buttons currently held down (onPointerDown -> onPointerUp);
  // pointer capture keeps the up event firing on this canvas even if the
  // cursor drags off the button (or off the canvas) before release.
  const heldButtonsRef = useRef<Set<string>>(new Set());
  const bubbleDragRef = useRef<BubbleDragState | null>(null);
  // Failed-drag ghost decay (~1.5s), cancelable on click.
  const bubbleRejectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // View-only: the board can be driven (power, switches, buttons) but not
  // edited. It is a deliberate mode now, not a platform verdict: a phone gets
  // the real editor, with the touch grammar in touchGestures.ts and the
  // selection action bar standing in for the modifier keys.
  const compact = useCompact();
  // Layout is a question about width; gesture affordances are a question about
  // the input device, so a touchscreen laptop gets grips at desktop width.
  const coarse = useCoarsePointer();
  const coarseRef = useRef(coarse);
  coarseRef.current = coarse;
  // Naming a key to someone holding a phone is noise, and naming a tap to
  // someone holding a mouse is wrong. Every tooltip that mentions either goes
  // through these two.
  const key = (k: string) => (coarse ? '' : ` (${k})`);
  const press = coarse ? 'tap' : 'click';
  // The File menu is a poor first reach on a phone, and an empty canvas is a
  // dead end there; the same command the menu runs gets a toolbar button.
  const examplesCmd = useMenuCommand('file', 'examples');
  const [viewOnly, setViewOnly] = useState(false);
  const [showSubExprs, setShowSubExprs] = useState(false);
  // Compiling per frame would be wasted work: connectivity only moves with rev.
  const subExprCache = useRef<{
    rev: number;
    chipLib: ChipLibrary;
    pins: ReadonlyMap<string, Expr>;
  } | null>(null);
  const viewOnlyRef = useRef(viewOnly);
  viewOnlyRef.current = viewOnly;
  // The lesson editor locks the board like view-only, and also refuses driving it.
  const editingLesson = useLessonEditorStore((s) => s.draft !== null && !s.playing);
  const lessonOpen = useLessonOpen();
  const challengeChecking = useChallengeStore((s) => s.checking !== null);
  const challengeEditor = useChallengeStore((s) => s.editor);
  const lessonLockRef = useRef(editingLesson);
  lessonLockRef.current = editingLesson;
  // A playing lesson owns power and structure; its inputs, Gate step and the sequence stay live.
  const lessonPlaying = useLessonStore((s) => s.lesson !== null);
  const playLockRef = useRef(lessonPlaying);
  playLockRef.current = lessonPlaying;
  // The breadboard is its own document tab, not a schematic Tab: it stands aside for a lesson.
  const lessonActive = useLessonEditorStore((s) => s.draft !== null) || lessonPlaying;
  const bbOpen = useBreadboardStore((s) => s.doc !== null);
  const bbFront = useBreadboardStore((s) => s.doc !== null && s.front);
  const bbPowered = useBreadboardStore((s) => s.powered);
  const bbCanUndo = useBreadboardStore((s) => s.past.length > 0);
  const bbCanRedo = useBreadboardStore((s) => s.future.length > 0);
  const bbHasSelection = useBreadboardStore((s) => s.selection !== null);
  const bbDirty = useBreadboardStore((s) => s.doc !== null && s.doc !== s.clean);
  const bbTabLabel = useBreadboardStore((s) =>
    s.doc ? (s.file?.name ?? breadboardFileName(s.doc)) : '',
  );
  useEffect(() => {
    if (lessonActive && bbFront) useBreadboardStore.getState().setFront(false);
  }, [lessonActive, bbFront]);
  const toolbarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (toolbarRef.current) toolbarRef.current.inert = editingLesson;
    if (!editingLesson) return;
    // Both have their own layout and keys, which the editor's panes and lock live outside of.
    setViewOnly(false);
    if (useCircuitStore.getState().mode === 'bubble') useCircuitStore.getState().exitBubbleMode();
  }, [editingLesson]);
  // Touch classification (tap / pan / long press / pinch) lives in a pure
  // reducer so it can be tested; this component keeps only the anchor the
  // pinch zooms about.
  const gestureRef = useRef(initialGestureState());
  const pinchRef = useRef<{ dist: number; mid: Vec2; vp: Viewport } | null>(null);
  // A press that never moves still has to report itself, and only a timer can
  // say so; cleared on any lift or cancel.
  const longPressTimer = useRef(0);
  // A pan drag ends with a click too; this tells a tap from a drag.
  const panMovedRef = useRef(false);
  // Touch hold-to-move: where the finger went down, as a world point taken
  // before the pan could drift it, and whether the hold has lifted something.
  const holdRef = useRef<{ pointerId: number; target: Element; world: Vec2 } | null>(null);
  const liftedRef = useRef<{ x: number; y: number } | null>(null);
  // The click that trails a hold's release must not act as a tap: it would
  // collapse the selection, or flip the switch that was held.
  const suppressClickRef = useRef(false);
  // Click cycling: the last plain selecting click, and the screen point of a
  // mouse press that grabbed (null when the press did something else).
  const clickCycleRef = useRef<ClickCycle | null>(null);
  const grabPressRef = useRef<Vec2 | null>(null);

  const store = useCircuitStore;
  const rev = useCircuitStore((s) => s.rev);
  const tool = useCircuitStore((s) => s.tool);
  const powered = useCircuitStore((s) => s.powered);
  const running = useCircuitStore((s) => s.running);
  // Declared here rather than beside the menus: the redraw effect below lists
  // it, and a dep array is read during render.
  const alwaysShowBusWidth = usePrefsStore((s) => s.prefs.alwaysShowPinBusWidth);
  const showWireColors = usePrefsStore((s) => s.prefs.showWireColors);
  // Free-running, the pump owns time and a single delta is invisible under it;
  // settled with no self-timed source, there is nothing to step to. Recomputed
  // off rev, which every simulation mutation bumps.
  const canStep = useMemo(
    () => powered && !running && store.getState().canStep(),
    [powered, running, rev, store],
  );
  const canSettle = useMemo(
    () => powered && !running && store.getState().canSettle(),
    [powered, running, rev, store],
  );
  // --- Palette width --------------------------------------------------------
  // Session-only, like the waveform panel's height: a display preference, not
  // board state. `null` = the CSS default.
  const [paletteW, setPaletteW] = useState<number | null>(null);
  const paletteRef = useRef<HTMLElement>(null);
  // Presentation mode only: the left-edge tab floats the hidden palette over the board.
  const [partsShown, setPartsShown] = useState(false);
  useEffect(() => {
    if (!partsShown) return;
    const onDown = (e: PointerEvent) => {
      if (!paletteRef.current?.contains(e.target as Node)) setPartsShown(false);
    };
    // Capture, so this Esc closes the parts and leaves an armed tool armed.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Left presentation mode with the parts open: they are no longer floating, so Esc is not theirs.
      if (!document.documentElement.classList.contains('presentation')) {
        setPartsShown(false);
        return;
      }
      e.stopPropagation();
      e.preventDefault();
      setPartsShown(false);
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [partsShown]);
  // Every pick sets a new tool object, so a re-pick over an armed part still closes the parts.
  useEffect(() => {
    if (tool.kind === 'place') setPartsShown(false);
  }, [tool]);
  const paletteResizeRef = useRef<{ startX: number; startW: number } | null>(null);
  const paletteDragW = useRef<number | null>(null);
  const paletteDragFrame = useRef<number | null>(null);
  /** Width at which the longest item name stops being ellipsised. Measured
   *  against the font, not the rendered label: once nothing is ellipsised a
   *  label's `scrollWidth` is just its `clientWidth`, which pinned the cap to
   *  the pane's current width and stopped the drag dead. */
  const paletteFitWidth = useCallback((): number => {
    const el = paletteRef.current;
    const ctx = textMeasureContext();
    if (!el || !ctx) return PALETTE_MIN_W;
    let widest = 0;
    let chrome = 0;
    for (const item of el.querySelectorAll<HTMLElement>('.palette-item')) {
      const label = item.querySelector<HTMLElement>('.palette-item__label');
      if (!label) continue;
      ctx.font = getComputedStyle(label).font;
      widest = Math.max(widest, ctx.measureText(label.textContent ?? '').width);
      chrome = Math.max(chrome, item.clientWidth - label.clientWidth);
    }
    const pad = el.offsetWidth - el.clientWidth; // scrollbar + borders
    // Two characters of slack, so the longest name never sits flush to the edge.
    return Math.max(PALETTE_MIN_W, Math.ceil(widest + chrome + pad + ctx.measureText('MM').width));
  }, []);

  // Import starts in the boards folder: it merges a circuit, not a part.
  const boardsDir = useShellStore((st) => st.boardsDir);

  // Shared by Ctrl+C/Ctrl+V and their menu items, so the two routes can never
  // diverge. Copy falls back to the hovered item when nothing is selected
  // (KiCad precedence); paste arms the same cursor-following ghost Shift+D
  // uses rather than committing at a fixed offset.
  const copySelection = (hoverIds?: Set<string>) => {
    const s = store.getState();
    const sel = s.selection.size > 0 ? s.selection : hoverIds;
    if (!sel || sel.size === 0) return;
    const slice = extractInternalSelection(s.activeCircuit(), sel);
    if (slice.components.length > 0 || slice.junctions.length > 0) clipboardRef.current = slice;
  };

  /** Cut is copy plus delete-and-heal, never a plain delete: taking a NOT out
   *  of a chain has to leave the chain joined whether or not it also went to
   *  the clipboard. Wires alone have nothing to copy and just heal. */
  const cutSelection = (hoverIds?: Set<string>) => {
    const s = store.getState();
    const sel = s.selection.size > 0 ? s.selection : hoverIds;
    if (!sel || sel.size === 0) return;
    copySelection(sel);
    s.deleteWithHeal(sel, resolveWireEnd);
  };

  const pasteClipboard = () => {
    const base = clipboardRef.current;
    if (!base) return;
    const grid = themeRef.current?.gridSchematic ?? 1;
    duplicateRef.current = {
      base,
      offset: computeDupOffset(base, lastMouseWorldRef.current, grid),
      stamp: false,
    };
    drawRef.current();
  };

  const [importingChip, setImportingChip] = useState<PickedChip | null>(null);

  /** Merge another document's contents into THIS board instead of replacing
   *  it. Board or chip alike -- both are circuits. The slice goes through the
   *  paste path, so ids are remapped, labels advance clear of the board's own,
   *  the whole import is one undo step, and it lands selected. */
  const fileImport = async () => {
    try {
      const file = await pickDocumentFile(boardsDir ?? undefined);
      if (!file) return;
      const doc = await readDocumentFile(file);
      if (doc.kind === 'lesson') {
        useCircuitStore.setState({ error: 'import: that file is a lesson, not a circuit' });
        return;
      }
      if (doc.kind === 'breadboard') {
        useCircuitStore.setState({ error: 'import: that file is a breadboard, not a circuit' });
        return;
      }
      if (doc.kind === 'machine') {
        useCircuitStore.setState({ error: 'import: that file is a state machine, not a circuit' });
        return;
      }
      // Pasting a chip's insides loses its identity, which is rarely what was meant.
      if (doc.kind === 'chip') {
        setImportingChip({ def: doc.def, file });
        return;
      }
      // Its own chips first, or the pasted instances arrive as "?"; loaded copies win.
      const st = store.getState();
      const missing = planEmbedded(doc.board, st.chipLib, new Set()).load;
      const loaded = missing.length > 0 ? st.loadChipDefs(missing) : null;
      pasteCircuit(doc.board);
      if (loaded && !loaded.ok)
        useCircuitStore.setState({ error: `import: the board's own chips: ${loaded.error}` });
    } catch (e) {
      useCircuitStore.setState({ error: `import: ${(e as Error).message}` });
    }
  };

  const pasteCircuit = (circuit: Circuit) => {
    try {
      const ids = new Set([
        ...circuit.components.map((c) => c.id),
        ...circuit.junctions.map((j) => j.id),
      ]);
      const slice = extractInternalSelection(circuit, ids);
      if (slice.components.length === 0 && slice.junctions.length === 0) {
        useCircuitStore.setState({ error: 'import: that file has nothing to place' });
        return;
      }
      // Land the import's top-left at the grid-snapped centre of what the user
      // is currently looking at, so it never arrives off-screen.
      const rect = canvasRef.current?.getBoundingClientRect();
      const centre = screenToWorld(viewportRef.current, {
        x: (rect?.width ?? 0) / 2,
        y: (rect?.height ?? 0) / 2,
      });
      const grid = themeRef.current?.gridSchematic ?? 8;
      const xs = [...slice.components.map((c) => c.pos.x), ...slice.junctions.map((j) => j.pos.x)];
      const ys = [...slice.components.map((c) => c.pos.y), ...slice.junctions.map((j) => j.pos.y)];
      const topLeft = { x: Math.min(...xs), y: Math.min(...ys) };
      store.getState().commitDuplicate(slice, {
        x: Math.round(centre.x / grid) * grid - topLeft.x,
        y: Math.round(centre.y / grid) * grid - topLeft.y,
      });
    } catch (e) {
      useCircuitStore.setState({ error: `import: ${(e as Error).message}` });
    }
  };

  // Themes whose palette is itself a power indicator read this class; the
  // canvas picks the change up through its existing data-theme/class observer.
  useEffect(() => {
    document.documentElement.classList.toggle('powered', powered);
    return () => document.documentElement.classList.remove('powered');
  }, [powered]);

  const timing = useCircuitStore((s) => s.timing);
  const error = useCircuitStore((s) => s.error);
  const simTime = useCircuitStore((s) => (s.rev >= 0 ? s.simTimePs() : null));
  const runSpeed = useCircuitStore((s) => s.board.runSpeed);
  const runBehind = useCircuitStore((s) => s.runBehind);
  const oscillation = useCircuitStore((s) => s.oscillation);
  const tabs = useCircuitStore((s) => s.tabs);
  const activeTabId = useCircuitStore((s) => s.activeTabId);
  const chipLib = useCircuitStore((s) => s.chipLib);
  const board = useCircuitStore((s) => s.board);
  const selection = useCircuitStore((s) => s.selection);
  // An edit changes what lies under the cycle's spot, so the cycle ends.
  useEffect(() => {
    clickCycleRef.current = null;
  }, [board, activeTabId]);
  const mode = useCircuitStore((s) => s.mode);
  // Powering on/off, or entering/leaving bubble mode, is a new context: what
  // the previous one already explained should not be held against this one.
  useEffect(() => {
    noticePolicyRef.current.reset();
    setNotice(null);
  }, [powered, mode]);

  useEffect(
    () => () => {
      if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current);
      if (paramShakeTimerRef.current !== null) clearTimeout(paramShakeTimerRef.current);
      if (blockedRafRef.current !== null) cancelAnimationFrame(blockedRafRef.current);
      tidyingRef.current?.cancel();
    },
    [],
  );
  const replayTimePs = useCircuitStore((s) => s.replayTimePs);
  const hoverTrackPath = useCircuitStore((s) => s.hoverTrackPath);
  const staReport = useCircuitStore((s) => s.staReport);
  const waveformOpen = useCircuitStore((s) => s.waveformOpen);
  const dockTab = useCircuitStore((s) => s.dockTab);
  const revealRequest = useCircuitStore((s) => s.revealRequest);
  const bubbleFocus = useCircuitStore((s) => s.bubbleFocus);
  const bubblePreview = useCircuitStore((s) => s.bubblePreview);
  const bubblePairMode = useCircuitStore((s) => s.bubblePairMode);
  const lessonHighlight = useCircuitStore((s) => s.lessonHighlight);
  const activeTab: Tab = tabs.find((t) => t.id === activeTabId) ?? tabs[0]!;
  const prefix = activeTab.kind === 'board' ? 'main/' : activeTab.prefix;
  // A run's readout carries its own t; the absolute sim time beside it would be a second one.
  const [gateStatus, gateRunShown] = useMemo(() => {
    if (!powered || running) return [null, false];
    const st = store.getState();
    return [st.gateStatus(prefix), st.gateOverlay(prefix) !== undefined];
  }, [powered, running, rev, store, prefix]);
  const simStatus = simStatusText({
    powered,
    running,
    oscillating: !!oscillation,
    runBehind,
    gateStatus,
    gateRunShown,
    simTime,
  });
  const simStatusTitle =
    powered && oscillation?.length ? `Loop through ${oscillation.join(', ')}` : undefined;
  const gateStepTitle =
    canStep || running || !powered ? `${GATE_STEP_TIP}${key('.')}` : SETTLED_TEXT;
  const settleTitle = canSettle || running || !powered ? SETTLE_TIP : 'Settled: nothing is pending';
  const pausedSim = powered && !running;
  const buildBlockReason = buildBlockedReason({
    tab: activeTab.kind,
    viewOnly,
    lessonEdit: editingLesson,
    lessonPlay: lessonPlaying,
    mode,
    powered,
  });
  const buildBlocked = buildBlockReason ? blockedText(buildBlockReason) : undefined;
  const fsmRows = useLinkRows();
  const fsmRowsRef = useRef(fsmRows);
  fsmRowsRef.current = fsmRows;
  const fsmUpdatable = fsmRows.find((r) => r.action === 'update')?.groupId;
  const [fsmReport, setFsmReport] = useState<UpdateReport | null>(null);
  // Machine names of the linked groups an Ungroup would dissolve, while it asks.
  const [unlinkAsk, setUnlinkAsk] = useState<string[] | null>(null);
  // The output a build just made, so Analyze opens on it rather than on whatever came first.
  const [focusOutputPath, setFocusOutputPath] = useState<string | undefined>(undefined);
  const clearFocusOutput = useCallback(() => setFocusOutputPath(undefined), []);

  // Analyze drawer: reachable from edit mode's toolbar and
  // via bubble mode's Analyze exit. Content registers only while open-able.
  const [analyzeOpen, setAnalyzeOpen] = useState(false);
  const drawerControl = useReferenceDrawerControl();
  const closeAnalyze = useCallback(() => {
    setAnalyzeOpen(false);
    drawerControl.setOpen(false);
  }, [drawerControl]);
  // The drawer's tab and the phone's outside-tap close the panel without
  // clearing analyzeOpen; toggling on analyzeOpen alone ate the next press.
  const analyzeShown = analyzeOpen && drawerControl.open;
  // A phone has no room for the closed drawer's tab: it sat over the board until another board
  // opened. The toolbar button brings it back.
  useEffect(() => {
    if (compact && analyzeOpen && !drawerControl.open) setAnalyzeOpen(false);
  }, [compact, analyzeOpen, drawerControl.open]);
  useReferenceDrawer(
    useMemo(
      () =>
        analyzeOpen
          ? {
              label: 'Analyze',
              body: (
                <AnalyzeDrawer
                  onClose={closeAnalyze}
                  onBuild={(expression) => setBuilding(expression ? { expression } : {})}
                  focusOutputPath={focusOutputPath}
                  onFocusTaken={clearFocusOutput}
                  buildBlocked={buildBlocked}
                />
              ),
            }
          : null,
      [analyzeOpen, closeAnalyze, focusOutputPath, clearFocusOutput, buildBlocked],
    ),
  );
  const tryOpenAnalyze = () => {
    const st = store.getState();
    if (activeTab.kind !== 'board') {
      useCircuitStore.setState({ error: 'Analyze works on the board tab' });
      return;
    }
    const outputs = st.board.components.filter((c) => OUTPUT_TERMINAL_KINDS.has(c.kind));
    try {
      if (outputs.length === 0) throw new RangeError(NO_OUTPUT_MESSAGE);
      // Compile-level validation only (cycles, multi-driver, ...) -- per-bit
      // width expansion is analysisTablesOf's own job below, wide terminals
      // are not an Analyze error.
      analysisTablesOf(st.board, st.chipLib);
    } catch {
      // A board that cannot be analysed is not a reason to refuse: the typed
      // function needs no board, and the drawer states the board's reason.
      useTypedFunction.getState().setSource('typed');
    }
    setAnalyzeOpen(true);
    drawerControl.setOpen(true);
  };
  const tryOpenAnalyzeRef = useRef(tryOpenAnalyze);
  tryOpenAnalyzeRef.current = tryOpenAnalyze;
  const lessonWantsAnalyze = useLessonStore((s) => s.analyzePending);
  useEffect(() => {
    if (!lessonWantsAnalyze) return;
    useLessonStore.getState().analyzeServed();
    tryOpenAnalyzeRef.current();
  }, [lessonWantsAnalyze]);

  // Wires on the hovered waveform track's net (panel -> schematic highlight).
  const trackHighlightWires = (): Set<string> | undefined => {
    const st = store.getState();
    const path = st.hoverTrackPath;
    if (!path || !st.powered || activeTab.kind !== 'board') return undefined;
    const compiled = st.simCompiled();
    return compiled ? trackWireIds(st.board, compiled, path) : undefined;
  };

  // Selecting a junction highlights every wire on its whole physically-joined
  // run (crossing through any other junctions too), regardless of power --
  // this is a topology view, not a live-signal one.
  const junctionHighlightWires = (): Set<string> | undefined => {
    const st = store.getState();
    const circuit = st.activeCircuit();
    const ids = new Set<string>();
    for (const jid of st.selection) {
      if (!circuit.junctions.some((j) => j.id === jid)) continue;
      for (const wid of netWireIds(circuit, { kind: 'junction', junction: jid })) ids.add(wid);
    }
    return ids.size ? ids : undefined;
  };

  // Hovering or selecting a net label lights every label sharing its name and
  // every wire on the joined net. A name join is invisible on the canvas --
  // there is no wire to follow -- so this is what makes an accidental one
  // (two labels you did not mean to name alike) findable.
  const netLabelPeers = (): { comps: Set<string>; wires: Set<string> } | undefined => {
    const st = store.getState();
    const circuit = st.activeCircuit();
    const focus = [...st.selection, hoverItemRef.current].filter((id): id is string => !!id);
    const names = new Set<string>();
    for (const id of focus) {
      const c = circuit.components.find((x) => x.id === id);
      if (c?.kind !== 'netlabel') continue;
      const name = (c.label ?? '').trim();
      if (name) names.add(name);
    }
    if (names.size === 0) return undefined;
    const comps = new Set<string>();
    const wires = new Set<string>();
    for (const c of circuit.components) {
      if (c.kind !== 'netlabel' || !names.has((c.label ?? '').trim())) continue;
      comps.add(c.id);
      // netWireIds crosses the name join itself, so one call per label already
      // reaches the far side; the loop is for labels on separate names.
      for (const wid of netWireIds(circuit, { kind: 'pin', component: c.id, pin: 'a' }))
        wires.add(wid);
    }
    return { comps, wires };
  };

  const combinedHighlightWires = (): Set<string> | undefined => {
    const a = trackHighlightWires();
    const b = junctionHighlightWires();
    const c = netLabelPeers()?.wires;
    const sets = [a, b, c].filter((x): x is Set<string> => !!x && x.size > 0);
    if (sets.length === 0) return undefined;
    if (sets.length === 1) return sets[0];
    return new Set(sets.flatMap((x) => [...x]));
  };

  const subExpressionsNow = (): ReadonlyMap<string, Expr> | undefined => {
    if (!showSubExprs || activeTab.kind !== 'board') return undefined;
    const st = store.getState();
    if (subExprCache.current?.rev !== st.rev || subExprCache.current.chipLib !== st.chipLib) {
      let pins: ReadonlyMap<string, Expr> = new Map();
      try {
        pins = gateExpressions(st.board, st.chipLib).pins;
      } catch {
        // A board that does not compile has no expressions to show.
      }
      subExprCache.current = { rev: st.rev, chipLib: st.chipLib, pins };
    }
    return subExprCache.current.pins;
  };

  const draw = () => {
    const canvas = canvasRef.current;
    const theme = themeRef.current;
    if (!canvas || !theme) return;
    const ctx = canvas.getContext('2d')!;
    const st = store.getState();
    const committed = st.activeCircuit();
    let board: Circuit = committed;
    const drag = dragRef.current;
    if (drag && drag.ids.size) {
      // M4.3: live-preview the drag-stretch too (not just the moved
      // components/junctions), or an obstructed detour or bend re-elbow
      // would flash into place only once the drag commits. Old-end
      // resolution reads `board` from *before* this override applies (the
      // store's actual current state), matching what the commit-time
      // resolveWireEnd call reads.
      const delta = { x: drag.dx, y: drag.dy };
      const wires = board.wires.map((w) => {
        const aMoved =
          (w.a.kind === 'pin' && drag.ids.has(w.a.component)) ||
          (w.a.kind === 'junction' && drag.ids.has(w.a.junction));
        const bMoved =
          (w.b.kind === 'pin' && drag.ids.has(w.b.component)) ||
          (w.b.kind === 'junction' && drag.ids.has(w.b.junction));
        if (!aMoved && !bMoved) return w;
        const aOld = resolveWireEnd(w.a);
        const bOld = resolveWireEnd(w.b);
        if (!aOld || !bOld) return w;
        return { ...w, points: stretchWirePoints(w.points, aOld, bOld, aMoved, bMoved, delta) };
      });
      board = {
        ...board,
        components: board.components.map((c) =>
          drag.ids.has(c.id) ? { ...c, pos: { x: c.pos.x + drag.dx, y: c.pos.y + drag.dy } } : c,
        ),
        junctions: board.junctions.map((j) =>
          drag.ids.has(j.id) ? { ...j, pos: { x: j.pos.x + drag.dx, y: j.pos.y + drag.dy } } : j,
        ),
        wires,
      };
    }
    const preview = paramPreviewRef.current;
    if (preview)
      board = {
        ...board,
        components: board.components.map((c) => {
          const pending = preview.get(c.id);
          return pending ? { ...c, params: { ...c.params, ...pending } } : c;
        }),
      };
    const se = styleEditRef.current;
    if (se?.kind === 'group' && board.groups)
      board = {
        ...board,
        groups: board.groups.map((g) =>
          g.id === se.id ? styledGroup(g, se.name, se.color, se.tab) : g,
        ),
      };
    else if (se?.kind === 'wire' && se.color !== undefined) {
      const color = se.color;
      board = {
        ...board,
        wires: board.wires.map((w) => (styledWireIds(se).has(w.id) ? recoloredWire(w, color) : w)),
      };
    }
    const wd = wireDragRef.current;
    if (wd)
      board = {
        ...board,
        wires: board.wires.map((w) => (w.id === wd.wireId ? { ...w, points: wd.bends } : w)),
      };
    const fd = freeEndDragRef.current;
    if (fd)
      board = {
        ...board,
        wires: board.wires.map((w) =>
          w.id === fd.wireId ? { ...w, [fd.end]: { kind: 'free', pos: fd.pos } } : w,
        ),
      };
    const from = wiringRef.current;
    // A finger has no hover, so between taps the ghost ends at the last bend placed.
    const bends = wireBendsRef.current;
    const wireTip = hoverPin ?? bends[bends.length - 1];
    const tipBends = hoverPin ? bends : bends.slice(0, -1);
    const gate = st.gateOverlay(prefix);
    try {
      const glyphsPending = renderBoard(ctx, theme, {
        board,
        routeBase: board === committed ? undefined : committed,
        chipLib: st.chipLib,
        viewport: viewportRef.current,
        selection: st.selection,
        lifted: liftedRef.current !== null,
        gateRing: gate?.wires,
        gatePending: withFlipped(gate?.parts, st.flippedPending(prefix)),
        stale: st.staleInstances,
        pinSignal: (id, pin) => st.pinSignal(id, pin, prefix),
        highlightWires: combinedHighlightWires(),
        mismatchWires: st.mismatchWires,
        blockedFlash: (() => {
          const b = blockedRef.current;
          if (!b) return undefined;
          const alpha = warnPulse(performance.now() - b.start);
          return alpha > 0 ? { ids: b.ids, alpha } : undefined;
        })(),
        paramHighlight:
          paramEdit && paramEdit.ids.length > 1 && paramEdit.focusedField
            ? new Set(paramEdit.ids)
            : undefined,
        peerLabels: netLabelPeers()?.comps,
        lessonHighlight: activeTab.kind === 'board' ? st.lessonHighlight : undefined,
        pinRawValue: (id, pin) => st.pinRawValue(id, pin, prefix),
        throwOf: (id) => st.spdtThrow(id, prefix),
        heldOf: (id) => st.buttonHeld(id, prefix),
        staOverlay: (() => {
          if (!st.staReport || activeTab.kind !== 'board') return undefined;
          const data = buildStaOverlay(
            st.board,
            st.staReport.compiled,
            st.staReport.report,
            st.selection,
          );
          return data ?? undefined;
        })(),
        subExpressions: subExpressionsNow(),
        checkMarkers: checksTabShown(st) ? activeChecks(st).markers : undefined,
        hoverPin: hoverPin ?? (from ? (wireTip ?? from.worldPos) : undefined),
        // The committed wire is elbowed by orthogonalPolyline on the way in, so
        // the ghost is built by the same function: assembling it by hand left
        // the leg from the start pin to the first bend as a bare diagonal.
        // It leads with the start pin's own axis for the same reason the
        // committed route does, so the ghost is not showing a different wire
        // from the one the click is about to make.
        wiringPreview:
          from && wireTip
            ? tipBends.length
              ? orthogonalPolyline(from.worldPos, tipBends, wireTip)
              : routeAvoiding(
                  from.worldPos,
                  wireTip,
                  [...componentBoundsMap().values()],
                  [],
                  theme.gridSchematic,
                  {
                    from: startPinSide(from),
                    to: sideAtPin(wireTip),
                    stub: PIN_STUB * theme.gridSchematic,
                  },
                )
            : undefined,
        grid: theme.gridSchematic,
        dpr: window.devicePixelRatio || 1,
        ghost: ghostRef.current.current?.proposal,
        lasso:
          lassoRef.current && lassoRef.current.path.length === 0
            ? rectFromPoints(lassoRef.current.start, lassoRef.current.current)
            : undefined,
        lassoPath: lassoRef.current?.path.length ? lassoRef.current.path : undefined,
        cutFlags: cutRef.current?.flagged,
        cutStroke: cutRef.current?.path,
        smartConnectPreview: smartConnectRef.current?.pairs.map(({ source, target }) => ({
          from: source.worldPos,
          to: target.worldPos,
          label: `${source.pinName} -> ${target.pinName}`,
        })),
        bubbleOverlay: (() => {
          const pv = st.bubblePreview;
          if (st.mode !== 'bubble' || !pv) return undefined;
          if (pv.result.legal) return { board: pv.result.result, legal: true };
          return pv.result.attempted ? { board: pv.result.attempted, legal: false } : undefined;
        })(),
        bubbleFocus: st.mode === 'bubble' ? bubbleFocusOverlay() : undefined,
        dragBubble: bubbleDragRef.current
          ? { center: bubbleDragRef.current.cursor, d: bubbleDragRef.current.d * 2 }
          : undefined,
        ghostGroup: duplicateRef.current
          ? {
              components: duplicateRef.current.base.components.map((c) => ({
                ...c,
                pos: {
                  x: c.pos.x + duplicateRef.current!.offset.x,
                  y: c.pos.y + duplicateRef.current!.offset.y,
                },
              })),
              junctions: duplicateRef.current.base.junctions.map((j) => ({
                ...j,
                pos: {
                  x: j.pos.x + duplicateRef.current!.offset.x,
                  y: j.pos.y + duplicateRef.current!.offset.y,
                },
              })),
              wires: duplicateRef.current.base.wires,
            }
          : undefined,
      });
      if (glyphsPending) scheduleDraw();
      if (st.error?.startsWith('draw: ')) store.setState({ error: null });
    } catch (e) {
      // A drawing bug degrades to the toolbar error strip, never a blank app.
      store.setState({ error: `draw: ${e instanceof Error ? e.message : String(e)}` });
    }
  };

  // Effects registered once (wheel, observers) call through drawRef so they
  // never render with a stale closure's viewport.
  const drawRef = useRef(draw);
  drawRef.current = draw;

  // Coalesces a burst of state-driven redraws (e.g. rapid switch/button
  // taps, each its own independent DOM event -> its own render -> its own
  // effect run) into at most one actual draw() per animation frame, instead
  // of one full renderBoard() per tap -- that per-tap cost is what made
  // fast repeated tapping feel buffered/delayed. Direct draw() calls made
  // for live interactive feedback (drag/hover previews) are untouched.
  const drawScheduledRef = useRef(false);
  const scheduleDraw = () => {
    if (drawScheduledRef.current) return;
    drawScheduledRef.current = true;
    requestAnimationFrame(() => {
      drawScheduledRef.current = false;
      drawRef.current();
    });
  };

  // Redraw on any store mutation (rev), hover, viewport, or tab change.
  // Bubble-mode fields never bump rev (circuitStore comment), so they must
  // be listed here explicitly.
  useEffect(() => {
    scheduleDraw();
  }, [
    rev,
    // A library load swaps chipLib without bumping rev.
    chipLib,
    hoverPin,
    viewport,
    tool,
    powered,
    activeTabId,
    mode,
    bubbleFocus,
    bubblePreview,
    bubblePairMode,
    // Scrub-replay/track-hover/STA overlay never bump rev; the canvas must
    // watch them.
    replayTimePs,
    hoverTrackPath,
    staReport,
    selection,
    // Task 6: paramEdit is React state, not a store field -- it never bumps
    // rev, so the focused-field highlight needs its own explicit watch here
    // (the same "state changed, screen didn't" class of bug as Ctrl+click's).
    paramEdit,
    // The renderer reads this preference straight out of the prefs store, so
    // nothing else here notices when it flips.
    alwaysShowBusWidth,
    showWireColors,
    showSubExprs,
    // The colour overlay previews on the canvas without touching the store.
    styleEdit,
    // Check markers show only while the Checks tab is up.
    waveformOpen,
    dockTab,
    lessonHighlight,
  ]);

  // A Checks row click: pan what it points at into view, zoom kept.
  useEffect(() => {
    const canvas = canvasRef.current;
    const theme = themeRef.current;
    if (!revealRequest || !canvas || !theme) return;
    const st = store.getState();
    const circuit = st.activeCircuit();
    const ids = new Set(revealRequest.ids);
    const geo = componentGeometry(circuit.components, st.chipLib, theme);
    const routes = circuitRoutes(circuit, st.chipLib, theme, theme.gridSchematic);
    const points = [
      ...[...ids].flatMap((id) => {
        const b = geo.get(id)?.bounds;
        return b ? [b, { x: b.x + b.w, y: b.y + b.h }] : [];
      }),
      ...[...ids].flatMap((id) => routes.get(id) ?? []),
    ];
    if (points.length === 0) return;
    const xs = points.map((p) => p.x);
    const ys = points.map((p) => p.y);
    const margin = 2 * theme.gridSchematic;
    const target = {
      x: Math.min(...xs) - margin,
      y: Math.min(...ys) - margin,
      w: Math.max(...xs) - Math.min(...xs) + 2 * margin,
      h: Math.max(...ys) - Math.min(...ys) + 2 * margin,
    };
    setViewport((vp) =>
      revealViewport(
        vp,
        target,
        canvas.clientWidth || canvas.width,
        canvas.clientHeight || canvas.height,
      ),
    );
  }, [revealRequest, store]);

  // Entering/leaving bubble mode cancels any in-flight editing gesture; the
  // rest of the lockout is the top-of-handler delegation in the handlers.
  useEffect(() => {
    setWiringStart(null);
    wireBendsRef.current = [];
    lassoRef.current = null;
    cutRef.current = null;
    setSmartConnect(null);
    duplicateRef.current = null;
    bubbleDragRef.current = null;
    ghostRef.current.cancel();
    setHoverPin(undefined);
    setStyleEdit(null);
    drawRef.current();
  }, [mode]);

  // A colour overlay belongs to the circuit it was opened on: another tab or
  // view-only must not inherit it, or Done would restyle there.
  useEffect(() => setStyleEdit(null), [activeTab.id, viewOnly]);

  // Leaving place mode drops the pending ghost; selecting any other tool also
  // exits Shift+D/Ctrl+V's duplicate-stamp ghost the same way (mirrors place
  // mode's own exit rule -- no separate exit gesture invented for stamping).
  useEffect(() => {
    if (tool.kind !== 'place' && ghostRef.current.active) {
      ghostRef.current.cancel();
      drawRef.current();
    }
    if (duplicateRef.current) {
      duplicateRef.current = null;
      drawRef.current();
    }
  }, [tool]);

  // Wheel = zoom to cursor; Shift+wheel pans instead (the same Shift = pan
  // alias the drag gesture uses), since a laptop trackpad has no middle-drag
  // and a two-finger swipe arrives as a wheel event. A trackpad pinch arrives
  // as a ctrlKey wheel, which keeps zooming. Native non-passive listener:
  // React's synthetic onWheel can register passive and then cannot prevent
  // browser page zoom.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const sc = smartConnectRef.current;
      if (sc) {
        // Scroll rotates the assignment while a smart-connect preview is open,
        // instead of zooming.
        sc.rotation += e.deltaY < 0 ? 1 : -1;
        sc.pairs = computeSmartConnect(sc.targetId, sc.rotation);
        setConnectPairs(sc.pairs.length);
        drawRef.current();
        return;
      }
      const vp = viewportRef.current;
      // Shift+swipe pans; so does a plain horizontal swipe, which carries no
      // deltaY to zoom by in the first place.
      if (e.shiftKey || (!e.ctrlKey && e.deltaY === 0 && e.deltaX !== 0)) {
        // Free 2-D pan: both deltas straight through, never snapped to an
        // axis. A trackpad reports each axis independently and a frame of a
        // diagonal swipe can legitimately carry zero on one of them, so any
        // per-frame guess about which axis the user "meant" makes a smooth
        // diagonal or circular drag stutter between the two.
        setViewport({
          ...vp,
          panX: vp.panX + e.deltaX / vp.zoom,
          panY: vp.panY + e.deltaY / vp.zoom,
        });
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const s = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const world = screenToWorld(vp, s);
      const zoom = Math.min(
        MAX_ZOOM,
        Math.max(MIN_ZOOM, vp.zoom * (e.deltaY < 0 ? ZOOM_FACTOR : 1 / ZOOM_FACTOR)),
      );
      // Keep the world point under the cursor fixed: pan = world - screen/zoom.
      setViewport({ panX: world.x - s.x / zoom, panY: world.y - s.y / zoom, zoom });
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  /** Pin geometry for the store, which has no theme of its own. */
  const componentPins: ComponentPins = (c) => {
    const theme = themeRef.current;
    if (!theme) return [];
    const def = c.defId ? store.getState().chipLib.get(c.defId) : undefined;
    const dirs = new Map(resolveComponentPins(c, def).map((p) => [p.name, p]));
    return [...symbolBounds(c, theme, def).pins].flatMap(([name, pos]) => {
      const meta = dirs.get(name);
      if (!meta) return [];
      const { width, dir, threeState } = meta;
      return [{ name, pos, width, dir, ...(threeState ? { threeState } : {}) }];
    });
  };

  /** Right of everything already placed, so a build never lands on top of the
   *  board the instructor is mid-way through. */
  const freeSpot = (): Point => {
    const components = store.getState().activeCircuit().components;
    if (components.length === 0) return { x: 0, y: 0 };
    const gap = 24 * (themeRef.current?.gridSchematic ?? 8);
    return {
      x: Math.max(...components.map((c) => c.pos.x)) + gap,
      y: Math.min(...components.map((c) => c.pos.y)),
    };
  };

  const wavePanelRef = useRef<HTMLDivElement>(null);
  const dockHeightRef = useRef(0);
  const fitPendingRef = useRef(false);
  const fitHoldRef = useRef(createFitHold());

  const fitView = () => {
    const canvas = canvasRef.current;
    const theme = themeRef.current;
    const st = store.getState();
    if (!canvas || !theme) return;
    const bb = useBreadboardStore.getState();
    // Hidden behind the breadboard the canvas measures nothing: fit once it shows again.
    if (bb.front && bb.doc !== null) {
      fitPendingRef.current = true;
      return;
    }
    // The dock baseline restarts at each fit, so a dock change after release measures from it.
    if (wavePanelRef.current) dockHeightRef.current = wavePanelRef.current.offsetHeight;
    fitHoldRef.current.noteFit();
    const bounds = circuitDrawnBounds(st.activeCircuit(), st.chipLib, theme);
    if (!bounds) {
      setViewport(DEFAULT_VIEW);
      return;
    }
    const cw = canvas.clientWidth || canvas.width;
    const ch = canvas.clientHeight || canvas.height;
    const inset = quickPanelInset(canvas, cw, ch);
    const fit = fitViewport(
      bounds,
      cw - inset.left,
      ch - inset.top,
      2 * theme.gridSchematic,
      MIN_ZOOM,
      Math.min(MAX_ZOOM, DEFAULT_ZOOM * 2),
    );
    setViewport({
      ...fit,
      panX: fit.panX - inset.left / fit.zoom,
      panY: fit.panY - inset.top / fit.zoom,
    });
  };

  useEffect(() => {
    themeRef.current = schematicTheme();
    setChecksTheme(themeRef.current);
    const sync = () => {
      themeRef.current = schematicTheme();
      setChecksTheme(themeRef.current);
      drawRef.current();
    };
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class'],
    });
    const size = () => {
      const c = canvasRef.current;
      const box = containerRef.current;
      // A box hidden mid-layout reads 0 x 0; keep the last backing store rather than an empty one.
      if (c && box && box.clientWidth > 0 && box.clientHeight > 0) {
        const dpr = window.devicePixelRatio || 1;
        c.width = Math.round(box.clientWidth * dpr);
        c.height = Math.round(box.clientHeight * dpr);
        drawRef.current();
        fitHoldRef.current.canvasResized(() => fitRef.current());
      }
    };
    const ro = new ResizeObserver(size);
    if (containerRef.current) ro.observe(containerRef.current);
    // Re-size the backing store when the devicePixelRatio changes (monitor
    // move, browser zoom); each match is one-shot, so re-arm per change.
    let mq: MediaQueryList | null = null;
    const watchDpr = () => {
      mq?.removeEventListener('change', onDprChange);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq.addEventListener('change', onDprChange);
    };
    const onDprChange = () => {
      size();
      watchDpr();
    };
    watchDpr();
    return () => {
      obs.disconnect();
      ro.disconnect();
      mq?.removeEventListener('change', onDprChange);
    };
  }, []);

  // Continuous run: advance sim time by the wall time each frame took, at the board's speed.
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    let carry = 0;
    const tick = (now: number) => {
      const step = frameAdvance(store.getState().board.runSpeed, now - last, carry);
      last = now;
      carry = step.carry;
      store.getState().pump(step.ps);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running, store]);

  // On a phone the dock takes its height from the board's bottom edge, and with the top-left kept
  // a 120px canvas showed none of the circuit. Keeps the zoom and the centred world point.
  useEffect(() => {
    const panel = wavePanelRef.current;
    if (!compact || !panel) return;
    dockHeightRef.current = panel.offsetHeight;
    const ro = new ResizeObserver(() => {
      const lostPx = panel.offsetHeight - dockHeightRef.current;
      dockHeightRef.current = panel.offsetHeight;
      fitHoldRef.current.dockResized(lostPx, (px) =>
        setViewport((vp) => keepCentreOnHeightLoss(vp, px)),
      );
    });
    ro.observe(panel);
    return () => ro.disconnect();
  }, [compact, viewOnly]);

  const fitRef = useRef(fitView);
  fitRef.current = fitView;

  // Capture phase: a gesture the canvas stops still counts as the person taking the camera.
  useEffect(() => {
    const release = () => fitHoldRef.current.release();
    const opts = { capture: true, passive: true };
    window.addEventListener('pointerdown', release, opts);
    window.addEventListener('keydown', release, opts);
    window.addEventListener('wheel', release, opts);
    return () => {
      window.removeEventListener('pointerdown', release, opts);
      window.removeEventListener('keydown', release, opts);
      window.removeEventListener('wheel', release, opts);
    };
  }, []);

  // A turned phone gets a fresh fit, or a portrait-framed board sits below the short canvas. Keyed
  // on the shell, not on resizes: once the hold is released, a panel or the soft keyboard keeps the
  // instructor's camera.
  const landscapeShell = useLandscape() && compact;
  const lastShell = useRef(landscapeShell);
  useEffect(() => {
    if (lastShell.current === landscapeShell) return;
    lastShell.current = landscapeShell;
    fitRef.current();
  }, [landscapeShell]);

  // A different tab is a different circuit: fit it instead of keeping the
  // previous tab's viewport.
  useEffect(() => {
    fitRef.current();
  }, [activeTabId]);

  // An explicit Home request (opening a bundled example, which ships no
  // meaningful camera). Skipped on the first render, where the tab effect
  // above has already fitted.
  const fitRequest = useCircuitStore((s) => s.fitRequest);
  const lastFit = useRef(fitRequest);
  useEffect(() => {
    if (lastFit.current === fitRequest) return;
    lastFit.current = fitRequest;
    fitRef.current();
  }, [fitRequest]);

  useEffect(() => {
    if (bbFront || !fitPendingRef.current) return;
    fitPendingRef.current = false;
    fitRef.current();
  }, [bbFront]);

  const revealAbove = useCircuitStore((s) => s.revealAbove);
  useEffect(() => {
    const canvas = canvasRef.current;
    const theme = themeRef.current;
    if (!revealAbove || !canvas || !theme) return;
    const rect = canvas.getBoundingClientRect();
    const { top } = quickPanelInset(canvas, rect.width, rect.height);
    const bottom = Math.min(rect.height, revealAbove.aboveY - rect.top);
    if (bottom - top <= 0) return;
    const st = store.getState();
    const bounds = circuitDrawnBounds(st.activeCircuit(), st.chipLib, theme);
    if (!bounds) return;
    const vp = viewportRef.current;
    const tl = worldToScreen(vp, { x: bounds.x, y: bounds.y });
    const br = worldToScreen(vp, { x: bounds.x + bounds.w, y: bounds.y + bounds.h });
    if (tl.x >= 0 && tl.y >= top && br.x <= rect.width && br.y <= bottom) return;
    // Capped at the current zoom: a reveal only ever pulls back, never jumps in.
    const margin = 2 * theme.gridSchematic;
    const fit = fitViewport(bounds, rect.width, bottom - top, margin, MIN_ZOOM, vp.zoom);
    setViewport({ ...fit, panY: fit.panY - top / fit.zoom });
  }, [revealAbove]);

  // The lesson's panels take the canvas's edges while the camera keeps its top-left, which
  // pushed a fitted board's right side out of view.
  const runnerOpen = useLessonStore((s) => s.lesson !== null);
  const lessonChrome = runnerOpen ? 'runner' : editingLesson ? 'editor' : null;
  const lastLessonChrome = useRef(lessonChrome);
  useEffect(() => {
    if (lastLessonChrome.current === lessonChrome) return;
    lastLessonChrome.current = lessonChrome;
    if (lessonChrome) fitRef.current();
  }, [lessonChrome]);

  const updateGhostPose = () => {
    const cur = ghostRef.current.current?.proposal;
    if (!cur) return;
    const pose = ghostPoseRef.current;
    ghostRef.current.update({ ...cur, rot: pose.rot, mirror: pose.mirror });
    drawRef.current();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A dialog is up: it owns the keyboard, buttons and all.
      if (modalKeysHeld()) return;
      // The breadboard tab in front has its own key handler.
      if (useBreadboardStore.getState().front) return;
      if (handleLessonKey(e)) return;
      if (handleLessonEditorKey(e)) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (keyBelongsElsewhere(e)) return;
      const s = store.getState();
      s.clearTransientError();
      // AltGr arrives as Ctrl+Alt, and is how `[` and `]` are typed on many layouts.
      const plainOrAltGr = !e.metaKey && (!e.ctrlKey || e.altKey);
      if (plainOrAltGr && (e.key === ']' || e.key === '[') && s.mode !== 'bubble') {
        if (s.powered && s.board.sequence) {
          e.preventDefault();
          s.stepSequence(e.key === ']' ? 1 : -1);
        }
        return;
      }
      if (playLockRef.current) {
        if (e.key === 'Home') {
          e.preventDefault();
          fitRef.current();
        } else if (e.key === ' ') {
          e.preventDefault();
          reportBlockedRef.current('lesson-power');
        } else if (e.key === '.') {
          s.gateStep();
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          reportBlockedRef.current('lesson-play');
        }
        return;
      }
      // View-only: same strict top-of-handler delegation bubble mode uses. Only
      // the keys that drive the board rather than change it survive.
      if (viewOnlyRef.current) {
        if (e.key === 'Home') {
          e.preventDefault();
          fitRef.current();
        } else if (e.key === ' ') {
          e.preventDefault();
          s.power();
        } else if (e.key === '.') {
          s.gateStep();
        }
        return;
      }
      // Bubble-push mode: ALL keyboard input routes to the push controller
      // before any editor branch below can see it (the M4.2 Ctrl+click
      // lesson: an unguarded earlier branch silently intercepting events).
      if (s.mode === 'bubble') {
        handleBubbleKey(e);
        return;
      }
      if (e.key === 'b' || e.key === 'B') {
        s.enterBubbleMode();
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        fitRef.current();
      } else if (e.key === ' ') {
        e.preventDefault();
        s.power();
      } else if (e.key === '.') {
        s.gateStep();
        return;
      }
      const nudge = NUDGE_DIRECTION[e.key];
      if (nudge) {
        // Left alone when it can't apply, so a focused control still gets its arrows.
        const pending =
          dragRef.current ||
          wireDragRef.current ||
          wiringRef.current ||
          lassoRef.current ||
          cutRef.current ||
          smartConnectRef.current ||
          duplicateRef.current ||
          document.querySelector('.menubar__popup');
        const theme = themeRef.current;
        if (e.ctrlKey || e.metaKey || e.altKey || s.selection.size === 0) return;
        if (pending || !theme || !isNudgeTarget(e.target as KeyTarget | null)) return;
        e.preventDefault();
        const step = theme.gridSchematic * (e.shiftKey ? NUDGE_COARSE_STEPS : 1);
        s.nudgeSelection(nudge.x * step, nudge.y * step, resolveWireEnd, componentPins);
        return;
      }
      // Keys act on the hovered item when one is under the cursor, else the
      // selection (KiCad precedence).
      const hoverIds = keyTargets(hoverItemRef.current, s.selection);
      if (e.key === 'Delete' || e.key === 'Backspace') {
        s.deleteSelection(hoverIds, resolveWireEnd);
        hoverItemRef.current = null;
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'x' || e.key === 'X')) {
        e.preventDefault();
        cutSelection(hoverIds);
        hoverItemRef.current = null;
      } else if (e.key === 'r' || e.key === 'R') {
        if (s.tool.kind === 'place') {
          const pose = ghostPoseRef.current;
          pose.rot = ((pose.rot + 90) % 360) as NonNullable<Component['rot']>;
          updateGhostPose();
        } else if (e.shiftKey) {
          const sel = s.selection.size > 0 ? s.selection : (hoverIds ?? new Set<string>());
          applyGroupRotateFromSelection(sel);
        } else {
          const sel = hoverIds ?? s.selection;
          rotateSelectionIndividually(sel);
        }
      } else if (e.key === 'm' || e.key === 'M') {
        if (s.tool.kind === 'place') {
          ghostPoseRef.current.mirror = !ghostPoseRef.current.mirror;
          updateGhostPose();
        } else s.mirrorSelection(hoverIds);
      } else if (e.key === 'n' || e.key === 'N') {
        // Bubble<->NOT convert works outside bubble mode too (a literal 'not'
        // becomes a bare inline bubble marker and back).
        s.convertBubble(hoverIds, convertReanchor, bubbleGeom());
      } else if (e.key === 'w' || e.key === 'W') {
        // P2.3: hovering a free pin starts the wire immediately, no extra
        // click needed -- same shape a Select-mode pin press already produces.
        const theme = themeRef.current;
        const circuit = s.activeCircuit();
        const pinHit =
          theme && !s.powered
            ? nearestFree(
                collectPinTargets(circuit.components, circuit.wires, theme, s.chipLib),
                lastMouseWorldRef.current,
                hitScale(theme),
                MIN_HIT_RADIUS,
              )
            : undefined;
        // Always arm the wire tool, even when a hovered pin also starts the
        // wire immediately below -- onPointerDown checks tool.kind === 'place'
        // before it ever looks at a pending wiringRef, so pressing W while
        // still in place mode (e.g. right after placing something the mouse
        // is still hovering) silently dropped the pending wire on the next
        // click and placed another copy instead.
        s.setTool({ kind: 'wire' });
        if (pinHit) {
          setWiringStart(pinHit);
          wireBendsRef.current = [];
          setHoverPin(pinHit.worldPos);
        }
      } else if (e.key === 'j' || e.key === 'J') {
        // P2.3: hovering a wire crossing places the (now dual-splitting, per
        // P0.1) junction immediately instead of only arming the tool.
        const theme = themeRef.current;
        const before = s.activeCircuit().junctions.length;
        if (theme) s.addJunction(lastMouseWorldRef.current, theme.gridSchematic, resolveWireEnd);
        if (!theme || s.activeCircuit().junctions.length === before)
          s.setTool({ kind: 'junction' });
      } else if (e.key === 'l' || e.key === 'L') {
        s.setTool({ kind: 'lasso' });
      } else if ((e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey) {
        // Plain C enters the wire-cut tool; Ctrl/Cmd+C is reserved for copy.
        s.setTool({ kind: 'cut' });
      } else if (e.key === 'f' || e.key === 'F') {
        const targetId = hoverItemRef.current;
        const isComponent = targetId && s.activeCircuit().components.some((c) => c.id === targetId);
        if (isComponent && s.selection.size > 0) {
          const pairs = computeSmartConnect(targetId, 0);
          if (pairs.length > 0) {
            setSmartConnect({ targetId, rotation: 0, pairs });
            drawRef.current();
          } else {
            store.setState({ error: smartConnectFailureReason(targetId, s.selection) });
          }
        } else if (!targetId && s.selection.size > 1) {
          // P1.5: no hover target -- resolve source/target roles from the
          // selection alone.
          const pairs = computeSmartConnect(undefined, 0);
          if (pairs.length > 0) {
            setSmartConnect({ targetId: undefined, rotation: 0, pairs });
            drawRef.current();
          } else {
            store.setState({ error: smartConnectFailureReason(undefined, s.selection) });
          }
        }
      } else if (e.key === 'd' || e.key === 'D') {
        // P2.3: falls back to the hovered item when nothing is selected,
        // mirroring the Del/Ctrl+X/R/M hover-scoped pattern above.
        const dupSel = s.selection.size > 0 ? s.selection : hoverIds;
        if (e.shiftKey) startDuplicate(dupSel);
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) {
        copySelection(hoverIds);
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'v' || e.key === 'V')) {
        pasteClipboard();
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'g' || e.key === 'G')) {
        // Ctrl+G / Ctrl+Shift+G, not a bare letter: the single-key grammar is
        // spoken for by the tools, and grouping is the same pair everywhere.
        e.preventDefault();
        if (e.shiftKey) requestUngroupRef.current();
        else void s.groupSelection();
      } else if (e.key === 'Enter' && smartConnectRef.current) {
        commitSmartConnect();
      } else if (e.key === 'Enter' && duplicateRef.current) {
        const dup = duplicateRef.current;
        duplicateRef.current = null;
        s.commitDuplicate(dup.base, dup.offset);
        drawRef.current();
      } else if ((e.key === 'Enter' || e.key === 'F2') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const target = soleSelectedNetLabel(s.activeCircuit(), s.selection);
        if (target) {
          e.preventDefault();
          openRenameForRef.current(target);
        }
      } else if (e.key === 'Escape') {
        const nothingToCancel =
          !wiringRef.current &&
          !lassoRef.current &&
          !cutRef.current &&
          !smartConnectRef.current &&
          !duplicateRef.current &&
          // A toolbar or menu popup closes on this same Esc, in capture, but is still mounted.
          !document.querySelector('.menubar__popup') &&
          s.activeTabId === 'board' &&
          s.tool.kind === 'select' &&
          s.selection.size === 0;
        cancelPending();
        if (nothingToCancel) useOnboardingStore.getState().idleEscape();
      } else if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
        // Plain `=`/`-` adjust pin count; `+`/`_` adjust width. On a US
        // keyboard `+` is Shift+`=` and `_` is Shift+`-`, so e.shiftKey can't
        // be read reliably off the `+`/`_` glyphs themselves -- it's only a
        // secondary signal for non-US layouts where a shifted `=`/`-` might
        // not produce the `+`/`_` glyph at all.
        const isWidthKey =
          e.key === '+' || e.key === '_' || (e.shiftKey && (e.key === '=' || e.key === '-'));
        const delta = (e.key === '-' || e.key === '_' ? -1 : 1) as 1 | -1;
        if (s.tool.kind === 'place') {
          // Adjust a pending placement ghost's size-like param -- same kinds
          // and clamps as the on-board shortcut below, just mutating the
          // tool/ghost instead of a placed component (nothing to rewire yet).
          const kind = s.tool.componentKind;
          const p = s.tool.params;
          let next: Record<string, ParamValue> | null = null;
          if (isWidthKey) {
            if (isWidthCapable(kind, (p ?? {}) as Params)) {
              const cur = Number(p?.['width'] ?? 1);
              const v = clampWidth(cur + delta, MAX_WIDTH);
              if (v !== cur) next = { width: v };
            }
          } else if (VARIABLE_ARITY_GATES.has(kind)) {
            const cur = Number(p?.['inputs'] ?? 2);
            const v = Math.min(8, Math.max(2, cur + delta));
            if (v !== cur) next = { inputs: v };
          } else if (
            kind === 'mux' ||
            kind === 'demux' ||
            kind === 'decoder' ||
            kind === 'encoder'
          ) {
            const key = kind === 'mux' || kind === 'demux' ? 'selectBits' : 'addressBits';
            const cur = Number(p?.[key] ?? 2);
            const v = Math.min(4, Math.max(1, cur + delta));
            if (v !== cur) next = { [key]: v };
          }
          if (!next) return;
          s.setTool({ ...s.tool, params: { ...p, ...next } });
          const g = ghostRef.current.current?.proposal;
          if (g) {
            ghostRef.current.update({ ...g, params: { ...g.params, ...next } });
            drawRef.current();
          }
        } else {
          // Selection wins; hover is only the fallback when nothing is
          // selected (Task 3) -- opposite of R/M/Del's hover-first
          // precedence just above, deliberately, per the owner's decision.
          const targetIds =
            s.selection.size > 0
              ? [...s.selection]
              : hoverItemRef.current
                ? [hoverItemRef.current]
                : [];
          if (targetIds.length === 0) return;
          const circuit = s.activeCircuit();
          const specs: { id: string; params: Record<string, ParamValue> }[] = [];
          for (const id of targetIds) {
            const comp = circuit.components.find((c) => c.id === id);
            if (!comp) continue;
            const params = (comp.params ?? {}) as Params;
            if (isWidthKey) {
              if (!isWidthCapable(comp.kind, params)) continue; // silently skip, no error/flash
              const cur = Number(params['width'] ?? 1);
              const v = clampWidth(cur + delta, MAX_WIDTH);
              if (v !== cur) specs.push({ id, params: { width: v } });
            } else {
              const key = VARIABLE_ARITY_GATES.has(comp.kind)
                ? 'inputs'
                : comp.kind === 'mux' || comp.kind === 'demux'
                  ? 'selectBits'
                  : comp.kind === 'decoder' || comp.kind === 'encoder'
                    ? 'addressBits'
                    : null;
              if (!key) continue;
              const cur = Number(params[key] ?? 2);
              const v = clampParamValue(comp.kind, key, cur + delta);
              if (v !== null && v !== cur) specs.push({ id, params: { [key]: v } });
            }
          }
          if (specs.length > 0) s.setComponentParamsBatch(specs);
        }
      } else if (historyKey(e)) {
        e.preventDefault();
        if (historyKey(e) === 'redo') s.redo();
        else s.undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [store]);

  const toWorld = (e: React.PointerEvent): Vec2 => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return screenToWorld(viewportRef.current, {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
  };

  const beginPan = (e: React.PointerEvent) => {
    panMovedRef.current = false;
    const vp = viewportRef.current;
    panRef.current = {
      startClient: { x: e.clientX, y: e.clientY },
      startPan: { x: vp.panX, y: vp.panY },
    };
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  // M4.5: the duplicate/paste ghost's offset formula -- top-left of the
  // copied group's own (unmoved) bounding box, so the ghost's group top-left
  // lands exactly at the grid-snapped cursor, matching the place tool's
  // ghost exactly for a single component.
  const groupTopLeft = (base: Circuit): Vec2 => {
    const xs = [...base.components.map((c) => c.pos.x), ...base.junctions.map((j) => j.pos.x)];
    const ys = [...base.components.map((c) => c.pos.y), ...base.junctions.map((j) => j.pos.y)];
    if (xs.length === 0) return { x: 0, y: 0 };
    return { x: Math.min(...xs), y: Math.min(...ys) };
  };
  const computeDupOffset = (base: Circuit, cursorWorld: Vec2, grid: number): Vec2 => {
    const gtl = groupTopLeft(base);
    const snapped = {
      x: Math.round(cursorWorld.x / grid) * grid,
      y: Math.round(cursorWorld.y / grid) * grid,
    };
    return { x: snapped.x - gtl.x, y: snapped.y - gtl.y };
  };

  const resolveWireEnd = (end: WireEnd): Vec2 | undefined => {
    const st = store.getState();
    const theme = themeRef.current!;
    if (end.kind === 'pin')
      return componentGeometry(st.activeCircuit().components, st.chipLib, theme)
        .get(end.component)
        ?.pins.get(end.pin);
    if (end.kind === 'junction')
      return st.activeCircuit().junctions.find((j) => j.id === end.junction)?.pos;
    return end.pos; // 'free' and 'tap' both carry their own click point
  };

  /** Which way a wiring gesture's start pin leaves its body, for the ghost. A
   *  free or on-wire start has no body and so no direction to honour. */
  const startPinSide = (from: WiringStart): Side | undefined => {
    if (!('componentId' in from)) return undefined;
    const st = store.getState();
    const comp = st.activeCircuit().components.find((c) => c.id === from.componentId);
    if (!comp) return undefined;
    const def = comp.defId ? st.chipLib.get(comp.defId) : undefined;
    return pinExitSide(from.worldPos, symbolBounds(comp, themeRef.current!, def).bounds);
  };

  /** Same, for the pin under the cursor, which the scene only knows as a
   *  point. Walked rather than threaded through hover state because it is
   *  only ever asked while a wire is actually in flight. */
  const sideAtPin = (pt: Vec2): Side | undefined => {
    const st = store.getState();
    const theme = themeRef.current!;
    for (const c of st.activeCircuit().components) {
      const def = c.defId ? st.chipLib.get(c.defId) : undefined;
      const geo = symbolBounds(c, theme, def);
      for (const q of geo.pins.values())
        if (q.x === pt.x && q.y === pt.y) return pinExitSide(pt, geo.bounds);
    }
    return undefined;
  };

  // --- Bubble-push mode (M5 fold-in) ---

  // Live pin geometry for the transform core (A4: spliced markers land on
  // the actual wire span, not a gate's own pos).
  const bubbleGeom = (): TransformGeom => ({
    resolvePin: (componentId, pin) => {
      const st = store.getState();
      const comp = st.activeCircuit().components.find((c) => c.id === componentId);
      if (!comp) return undefined;
      const def = comp.defId ? st.chipLib.get(comp.defId) : undefined;
      return symbolBounds(comp, themeRef.current!, def).pins.get(pin);
    },
    grid: themeRef.current!.gridSchematic,
    anchorNot: (mid, spanA, spanB) => {
      // Same math as insert-on-wire: shift the top-left pos so the NOT's pin
      // centerline rides the wire line instead of hanging half a body below.
      const theme = themeRef.current!;
      const pins = symbolBounds(
        { id: '__not', kind: 'buf', pos: { x: 0, y: 0 }, params: { outputBubble: true } },
        theme,
      ).pins;
      const pinIn = pins.get('a');
      const pinOut = pins.get('y');
      return pinIn && pinOut
        ? alignSplicePos(mid, spanA, spanB, pinIn, pinOut, theme.gridSchematic)
        : mid;
    },
    // The on-screen route, so a spliced NOT rides the wire's real leg (the
    // straight a->b span misplaces it on any elbowed/detoured wire).
    routeWire: (wireId) => computeRoutes().get(wireId),
  });

  interface WorldAnchor {
    pin: string;
    side: 'input' | 'output';
    center: Vec2;
    r: number;
  }

  // World-space bubble anchors for a (base-form) gate, via the shared glyph
  // module's own accessor -- draw and hit-test share one geometry (A3).
  const gateAnchorsWorld = (c: Component): WorldAnchor[] => {
    // A wide (width>1) gate never exposes a bubble anchor at all -- no drag
    // can start on/land on it, and it never becomes a Tab-focus stop.
    if (!isBubbleEligibleGate(c)) return [];
    const theme = themeRef.current!;
    const params = (c.params ?? {}) as NonNullable<Parameters<typeof primitivePins>[1]>;
    const placement = { pos: c.pos, rot: c.rot, mirror: c.mirror };
    const input = { kind: c.kind, params, pins: primitivePins(c.kind, params) };
    if (isBareBubble(input)) {
      const geo = bareBubbleGeometry(theme);
      const g = theme.gridSchematic;
      const t = transformGeometry(
        { bounds: geo.bounds, pins: new Map([['y', { x: g, y: g }]]) },
        placement,
      );
      // Both anchors share the marker's single visual bubble; bubbledAnchors'
      // state filter keeps whichever side actually carries the inversion, so
      // an input-form marker (bubble pushed to its own 'a') stays draggable.
      const center = t.pins.get('y')!;
      return [
        { pin: 'y', side: 'output', center, r: g / 2 },
        { pin: 'a', side: 'input', center, r: g / 2 },
      ];
    }
    const layout = gateLayout(c.kind as GateKind, input, theme);
    const anchors = bubbleAnchors(layout);
    const t = transformGeometry(
      { bounds: layout.bounds, pins: new Map(anchors.map((a) => [a.pin, a.center])) },
      placement,
    );
    return anchors.map((a) => ({
      pin: a.pin,
      side: a.pin === layout.outputName ? 'output' : 'input',
      center: t.pins.get(a.pin)!,
      r: a.r,
    }));
  };

  const gateCenterWorld = (c: Component): Vec2 => {
    const b = symbolBounds(c, themeRef.current!).bounds;
    return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  };

  // Anchors currently carrying a bubble -- the only grabbable ones.
  const bubbledAnchors = (c: Component): WorldAnchor[] => {
    const inputs = getInputBubbles(c);
    return gateAnchorsWorld(c).filter((a) =>
      a.side === 'output' ? getOutputBubble(c) : inputs.has(a.pin),
    );
  };

  /** Announces a gesture the current mode refuses. Always flashes the thing
   *  that was refused and always buzzes (throttled); says why only when the
   *  policy allows, so hammering the gesture cannot stack or nag. */
  const reportBlocked = (reason: BlockedReason, ids: Iterable<string> = [], sayWhy = true) => {
    const idSet = new Set(ids);
    if (idSet.size > 0) {
      blockedRef.current = { ids: idSet, start: performance.now() };
      if (blockedRafRef.current === null) {
        const tick = () => {
          const b = blockedRef.current;
          if (!b || warnPulse(performance.now() - b.start) <= 0) {
            blockedRef.current = null;
            blockedRafRef.current = null;
            draw();
            return;
          }
          draw();
          blockedRafRef.current = requestAnimationFrame(tick);
        };
        blockedRafRef.current = requestAnimationFrame(tick);
      }
    }
    hapticRef.current();
    if (!sayWhy || !noticePolicyRef.current.shouldAnnounce(reason, Date.now())) return;
    announce(blockedText(reason));
  };

  const reportBlockedRef = useRef(reportBlocked);
  reportBlockedRef.current = reportBlocked;

  /** A refused click with a tool armed also disarms it, or every tap after it is refused too. */
  const refuseTool = (reason: BlockedReason) => {
    reportBlocked(reason);
    store.getState().setTool({ kind: 'select' });
  };

  /** Rebuilds a linked group from the machine the strip found for it; one undo step. */
  const updateFromDiagram = (groupId: string) => {
    if (buildBlockReason) return reportBlocked(buildBlockReason);
    const row = fsmRowsRef.current.find((r) => r.groupId === groupId);
    if (!row || (row.status.kind !== 'stale' && row.status.kind !== 'sync')) return;
    const result = store
      .getState()
      .updateFsmGroup(groupId, row.status.source.machine, schematicTheme());
    if (!result.ok) return announce(`Update from diagram: ${result.reason}`);
    setFsmReport(result.report);
  };
  const updateFromDiagramRef = useRef(updateFromDiagram);
  updateFromDiagramRef.current = updateFromDiagram;

  // Ungrouping a generated group cuts its link, and Update from diagram stops reaching its parts.
  const requestUngroup = () => {
    const s = store.getState();
    const circuit = s.activeCircuit();
    const touched = new Set(
      circuit.components.filter((c) => s.selection.has(c.id) && c.group).map((c) => c.group!),
    );
    const linked = (circuit.groups ?? []).flatMap((g) =>
      touched.has(g.id) && g.fsm ? [g.fsm.machineName] : [],
    );
    if (linked.length === 0) s.ungroupSelection();
    else setUnlinkAsk(linked);
  };
  const requestUngroupRef = useRef(requestUngroup);
  requestUngroupRef.current = requestUngroup;

  const announce = (text: string) => {
    setNotice(text);
    if (noticeTimerRef.current !== null) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, NOTICE_LINGER_MS);
  };

  const bubbleFocusOverlay = ():
    | { kind: 'point'; pos: Vec2 }
    | { kind: 'wire'; wireId: string }
    | { kind: 'rect'; rect: { x: number; y: number; w: number; h: number } }
    | undefined => {
    const f = store.getState().bubbleFocus;
    if (!f) return undefined;
    if (f.kind === 'wire') return { kind: 'wire', wireId: f.wireId };
    const comp = store
      .getState()
      .activeCircuit()
      .components.find((c) => c.id === f.component);
    if (!comp) return undefined;
    if (f.kind === 'body')
      return { kind: 'rect', rect: symbolBounds(comp, themeRef.current!).bounds };
    const anchor = gateAnchorsWorld(comp).find((a) => a.pin === f.pin && a.side === f.side);
    return anchor ? { kind: 'point', pos: anchor.center } : undefined;
  };

  const clearBubbleReject = () => {
    if (bubbleRejectTimerRef.current) {
      clearTimeout(bubbleRejectTimerRef.current);
      bubbleRejectTimerRef.current = null;
    }
  };

  // True when the gate carries a cancelling inversion at that terminal: an
  // input bubble on `pin`, or -- for its 'a' input -- the whole gate being a
  // bare NOT/marker (buf + output bubble only).
  const cancelsAt = (c: Component, pin: string): boolean => {
    if (!isBubbleEligibleGate(c)) return false;
    if (getInputBubbles(c).has(pin)) return true;
    return pin === 'a' && c.kind === 'buf' && getOutputBubble(c) && getInputBubbles(c).size === 0;
  };

  const buildPushMove = (drag: BubbleDragState, dir: 'toward' | 'away'): PushMove | null => {
    if (drag.body && dir === 'toward') {
      // Body dragged at its upstream driver: absorb when the inverter is the
      // driver's sole consumer, else the junction merge. Pre-test the merge:
      // an identity relocation must show NO preview, not a naive red-flash.
      const c = store.getState().activeCircuit();
      if (absorbInverterIntoDriver(c, drag.gateId))
        return { kind: 'absorbInverter', inverterId: drag.gateId };
      return mergeInversionsUpstream(c, { inverter: drag.gateId })
        ? { kind: 'mergeUpstream', from: { inverter: drag.gateId } }
        : null;
    }
    if (dir === 'toward') {
      if (drag.side === 'output') {
        // A standalone inverter's own bubble dragged back against an
        // inverted upstream driver cancels both units right away (only a
        // full NOT receiving a bubble stages the double-negation); a plain
        // upstream keeps the staging push through the body.
        const c = store.getState().activeCircuit();
        const src = c.components.find((x) => x.id === drag.gateId);
        if (src && isStandaloneInverter(src)) {
          const feeders = connectedPins(c, { component: drag.gateId, pin: 'a' });
          const d = feeders.find((p) => p.pin === 'y');
          const dc = d ? c.components.find((x) => x.id === d.component) : undefined;
          const upstreamInverted =
            !!dc &&
            isBubbleEligibleGate(dc) &&
            (getOutputBubble(normalizeGateComponent(dc)) || isStandaloneInverter(dc));
          if (upstreamInverted && absorbInverterIntoDriver(c, drag.gateId))
            return { kind: 'absorbInverter', inverterId: drag.gateId };
        }
        return { kind: 'outputBackward', gateId: drag.gateId };
      }
      return { kind: 'inputsForward', gateId: drag.gateId };
    }
    // Away along the wire. Cancellation is an explicit gesture: dragging a
    // bubble onto a facing bubble annihilates the pair; otherwise an output
    // bubble relocates across fan-out as before, and an input bubble has
    // nowhere to go.
    const circuit = store.getState().activeCircuit();
    if (drag.side === 'output') {
      const consumers = connectedPins(circuit, { component: drag.gateId, pin: 'y' });
      if (consumers.length === 1) {
        const t = consumers[0]!;
        const tc = circuit.components.find((c) => c.id === t.component);
        if (tc && cancelsAt(tc, t.pin))
          return { kind: 'annihilate', driverId: drag.gateId, consumer: t };
      }
      // Identity guard: a lone inverter relocating toward a SINGLE non-gate
      // consumer would just mint another NOT; show no preview at all (same
      // feel as dragDirection 'none'). With 2+ consumers the push duplicates
      // the inverter per branch. The transform-level null is the backstop.
      const src = circuit.components.find((c) => c.id === drag.gateId);
      const anyGateConsumer = consumers.some(({ component }) => {
        const cc = circuit.components.find((c) => c.id === component);
        return !!cc && isBubbleEligibleGate(cc);
      });
      if (src && isStandaloneInverter(src) && !anyGateConsumer && consumers.length === 1)
        return null;
      return { kind: 'outputAcrossFanout', gateId: drag.gateId };
    }
    const feeders = connectedPins(circuit, { component: drag.gateId, pin: drag.pin });
    const driver = feeders.find((p) => p.pin === 'y');
    if (driver) {
      const dc = circuit.components.find((c) => c.id === driver.component);
      const consumers = connectedPins(circuit, { component: driver.component, pin: 'y' });
      // True pairwise cancel only when this pin is the bubbled driver's sole
      // consumer -- with fan-out the driver's bubble belongs to every branch
      // and cancelling it here would strand the siblings (red-flash lock).
      if (dc && isBubbleEligibleGate(dc) && getOutputBubble(dc) && consumers.length === 1)
        return {
          kind: 'annihilate',
          driverId: driver.component,
          consumer: { component: drag.gateId, pin: drag.pin },
        };
      const comp = circuit.components.find((c) => c.id === drag.gateId);
      const bufForm = !!comp && normalizeGateComponent(comp).kind === 'buf';
      // A standalone inverter's input bubble dragged toward the driver acts
      // on the WHOLE unit, same as a body drag: absorb into a gate driver,
      // else merge; an identity relocation shows no preview at all.
      if (bufForm) {
        if (absorbInverterIntoDriver(circuit, drag.gateId))
          return { kind: 'absorbInverter', inverterId: drag.gateId };
        return mergeInversionsUpstream(circuit, { inverter: drag.gateId })
          ? { kind: 'mergeUpstream', from: { inverter: drag.gateId } }
          : null;
      }
      // Short drag onto the pin's own wire re-materializes the bubble as a
      // NOT there; a drag reaching the fan-out pole (junction or driver pin)
      // resolves the whole net via the junction merge. Keyboard has no drag
      // distance and always merges.
      const pole = inputFanPole({ component: drag.gateId, pin: drag.pin });
      const nearPole =
        drag.keyboard ||
        !pole ||
        Math.hypot(drag.cursor.x - pole.x, drag.cursor.y - pole.y) <
          Math.hypot(drag.cursor.x - drag.anchor.x, drag.cursor.y - drag.anchor.y);
      if (!nearPole)
        return { kind: 'materializeNot', at: { component: drag.gateId, pin: drag.pin } };
    }
    // Re-merge a fan-out split into one NOT upstream (or cancel into an
    // inverted driver); a failure red-flashes via the naive attempt.
    return { kind: 'mergeUpstream', from: { component: drag.gateId, pin: drag.pin } };
  };

  const isBareMarker = (c: Component): boolean =>
    c.kind === 'buf' && c.params?.['bubbleOnly'] === true;

  // Keeps the world 'a' pin fixed across a NOT<->bare-marker convert: the two
  // glyphs differ in size, so an unadjusted pos leaves the marker floating
  // off the wire line instead of sitting at the old input.
  const convertReanchor = (
    before: Component,
    after: Component,
  ): { x: number; y: number } | undefined => {
    const theme = themeRef.current;
    if (!theme) return undefined;
    const a0 = symbolBounds(before, theme).pins.get('a');
    const a1 = symbolBounds(after, theme).pins.get('a');
    return a0 && a1
      ? { x: after.pos.x + (a0.x - a1.x), y: after.pos.y + (a0.y - a1.y) }
      : undefined;
  };

  // The fan-out pole an input-side backward drag is heading for: the far end
  // of the pin's own wire (a junction dot, or the driver pin itself).
  const inputFanPole = (at: { component: string; pin: string }): Vec2 | undefined => {
    const circuit = store.getState().activeCircuit();
    const isAt = (e: Wire['a']) =>
      e.kind === 'pin' && e.component === at.component && e.pin === at.pin;
    const w = circuit.wires.find((w) => isAt(w.a) || isAt(w.b));
    if (!w) return undefined;
    return resolveWireEnd(isAt(w.a) ? w.b : w.a);
  };

  /** Nearest bubble anchor to `world` within a fat 12px screen-space target,
   *  shared by the press that starts a bubble drag and the hover that decides
   *  whether the cursor should offer one at all. */
  const nearestBubbleAnchor = (
    world: Vec2,
  ): { comp: Component; a: WorldAnchor; d: number } | undefined => {
    const radius = MIN_HIT_RADIUS / viewportRef.current.zoom;
    let best: { comp: Component; a: WorldAnchor; d: number } | undefined;
    for (const c of store.getState().activeCircuit().components) {
      for (const a of bubbledAnchors(c)) {
        const d = Math.hypot(a.center.x - world.x, a.center.y - world.y);
        if (d <= Math.max(radius, a.r * 2) && (!best || d < best.d)) best = { comp: c, a, d };
      }
    }
    return best;
  };

  const onBubblePointerDown = (e: React.PointerEvent) => {
    if (e.shiftKey) {
      beginPan(e);
      return;
    }
    const world = toWorld(e);
    const st = store.getState();
    clearBubbleReject();
    if (st.bubblePreview && !st.bubblePreview.result.legal) st.clearBubblePreview();
    if (st.bubblePairMode) {
      const wh = wireAt(world);
      if (wh)
        st.commitBubbleMove({ kind: 'pairInsert', wireId: wh.wire.id, pos: world }, bubbleGeom());
      return;
    }
    const best = nearestBubbleAnchor(world);
    if (best) {
      bubbleDragRef.current = {
        gateId: best.comp.id,
        pin: best.a.pin,
        side: best.a.side,
        anchor: best.a.center,
        // A bare marker's bubble IS its center, so direction against the body
        // center never resolves; its 'toward' pole is upstream along the wire.
        gateCenter: isBareMarker(best.comp)
          ? (inverterTowardPole(best.comp.id) ?? gateCenterWorld(best.comp))
          : gateCenterWorld(best.comp),
        awayPole: isBareMarker(best.comp)
          ? inputFanPole({ component: best.comp.id, pin: 'y' })
          : undefined,
        cursor: world,
        d: best.a.r,
      };
      st.setBubbleFocus({
        kind: 'terminal',
        component: best.comp.id,
        pin: best.a.pin,
        side: best.a.side,
      });
      (e.target as Element).setPointerCapture(e.pointerId);
      return;
    }
    // No bubble anchor hit: a standalone inverter's whole body is a second,
    // bigger handle (bubble anchors keep hit precedence over bodies).
    for (const c of st.activeCircuit().components) {
      if (!isStandaloneInverter(c)) continue;
      const bb = symbolBounds(c, themeRef.current!).bounds;
      if (world.x < bb.x || world.x > bb.x + bb.w || world.y < bb.y || world.y > bb.y + bb.h)
        continue;
      const driverCenter = inverterTowardPole(c.id);
      if (!driverCenter) continue;
      bubbleDragRef.current = {
        gateId: c.id,
        pin: 'y',
        side: 'output',
        anchor: gateCenterWorld(c),
        gateCenter: driverCenter,
        awayPole: inputFanPole({ component: c.id, pin: 'y' }),
        cursor: world,
        d: MIN_HIT_RADIUS / viewportRef.current.zoom,
        body: true,
      };
      st.setBubbleFocus({ kind: 'body', component: c.id });
      (e.target as Element).setPointerCapture(e.pointerId);
      return;
    }
    st.setBubbleFocus(null);
    // Nothing bubble-shaped was hit, and bubble mode swallows every other
    // editing gesture at the top of onPointerDown -- so a press on a real
    // component here is a refused edit, which used to do nothing at all.
    const pressed = topComponentAt(world);
    if (pressed) reportBlocked('bubble-edit', [pressed.id]);
  };

  // Upstream gate-family driver's body center for a standalone inverter --
  // the 'toward' pole of a body drag.
  const inverterDriverCenter = (id: string): Vec2 | undefined => {
    const circuit = store.getState().activeCircuit();
    const feeders = connectedPins(circuit, { component: id, pin: 'a' });
    const d = feeders.find((p) => {
      if (p.pin !== 'y') return false;
      const dc = circuit.components.find((c) => c.id === p.component);
      return !!dc && isBubbleEligibleGate(dc);
    });
    const dc = d ? circuit.components.find((c) => c.id === d.component) : undefined;
    return dc ? gateCenterWorld(dc) : undefined;
  };

  // 'Toward' pole for arming a body drag: the gate-family driver's center
  // when one exists, else the near end of the inverter's own input wire (a
  // junction, a switch pin, ...) -- a NOT fed by a non-gate must still be
  // draggable AWAY; the toward move just resolves to null there.
  const inverterTowardPole = (id: string): Vec2 | undefined => {
    const direct = inverterDriverCenter(id);
    if (direct) return direct;
    return inputFanPole({ component: id, pin: 'a' });
  };

  const onBubblePointerMove = (e: React.PointerEvent) => {
    const world = toWorld(e);
    const drag = bubbleDragRef.current;
    if (!drag) {
      // Hover tracking so N (bubble<->NOT) can act on the gate under the cursor.
      hoverItemRef.current = topComponentAt(world)?.id ?? null;
      return;
    }
    drag.cursor = world;
    const st = store.getState();
    const dir = dragDirectionPoles(drag.anchor, drag.gateCenter, drag.awayPole, world);
    const move = dir === 'none' ? null : buildPushMove(drag, dir);
    const cur = st.bubblePreview;
    if (move) {
      if (!cur || JSON.stringify(cur.move) !== JSON.stringify(move))
        st.previewBubbleMove(move, bubbleGeom());
    } else if (cur) {
      st.clearBubblePreview();
    }
    draw();
  };

  const onBubblePointerUp = () => {
    const drag = bubbleDragRef.current;
    if (!drag) return;
    bubbleDragRef.current = null;
    const st = store.getState();
    const pv = st.bubblePreview;
    if (pv && pv.result.legal) {
      st.commitBubbleMove(pv.move, bubbleGeom());
    } else if (pv) {
      // Failed drag: the red ghost + differing rows decay after ~1.5s (spec).
      clearBubbleReject();
      bubbleRejectTimerRef.current = setTimeout(() => {
        bubbleRejectTimerRef.current = null;
        store.getState().clearBubblePreview();
      }, 1500);
    }
    draw();
  };

  const handleBubbleKey = (e: KeyboardEvent) => {
    const s = store.getState();
    if (historyKey(e)) {
      e.preventDefault();
      if (historyKey(e) === 'redo') s.redo();
      else s.undo();
    } else if (e.key === 'Home') {
      e.preventDefault();
      fitRef.current();
    } else if (e.key === 'b' || e.key === 'B') {
      s.exitBubbleMode();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      s.setBubbleFocus(nextFocus(s.board, s.bubbleFocus, e.shiftKey ? -1 : 1, s.bubblePairMode));
    } else if (e.key === 'Escape') {
      clearBubbleReject();
      s.clearBubblePreview();
      s.setBubbleFocus(null);
    } else if (e.key === 'n' || e.key === 'N') {
      const f = s.bubbleFocus;
      const id = hoverItemRef.current ?? (f && f.kind === 'terminal' ? f.component : undefined);
      if (id) s.convertBubble(new Set([id]), convertReanchor, bubbleGeom());
    } else if (e.key === 'Enter') {
      const pv = s.bubblePreview;
      if (pv && pv.result.legal) {
        clearBubbleReject();
        s.commitBubbleMove(pv.move, bubbleGeom());
        return;
      }
      const f = s.bubbleFocus;
      if (f && f.kind === 'wire' && s.bubblePairMode) {
        const w = s.board.wires.find((x) => x.id === f.wireId);
        const a = w && resolveWireEnd(w.a);
        const b = w && resolveWireEnd(w.b);
        if (!w || !a || !b) return;
        s.commitBubbleMove(
          {
            kind: 'pairInsert',
            wireId: f.wireId,
            pos: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
          },
          bubbleGeom(),
        );
      }
    } else if (e.key.startsWith('Arrow')) {
      // Arrow toward the gate previews the push, exactly like a hover-drag;
      // the opposite arrow relocates an output bubble across fan-out.
      const f = s.bubbleFocus;
      if (!f || f.kind === 'wire') return;
      e.preventDefault();
      const comp = s.board.components.find((c) => c.id === f.component);
      if (!comp) return;
      if (f.kind === 'body') {
        // Arrow toward the upstream driver previews absorb; the opposite
        // arrow previews the away move, same as a body drag.
        const bodyCenter = gateCenterWorld(comp);
        const driverCenter = inverterTowardPole(comp.id);
        if (!driverCenter) return;
        const toward = nearestArrowKey(bodyCenter, driverCenter);
        if (!toward) return;
        const key = e.key as ArrowKey;
        const pseudoDrag: BubbleDragState = {
          gateId: comp.id,
          pin: 'y',
          side: 'output',
          anchor: bodyCenter,
          gateCenter: driverCenter,
          cursor: bodyCenter,
          d: MIN_HIT_RADIUS,
          body: true,
          keyboard: true,
        };
        const move =
          key === toward
            ? buildPushMove(pseudoDrag, 'toward')
            : key === oppositeArrow(toward)
              ? buildPushMove(pseudoDrag, 'away')
              : null;
        if (move) {
          clearBubbleReject();
          s.previewBubbleMove(move, bubbleGeom());
        }
        return;
      }
      const anchor = gateAnchorsWorld(comp).find((a) => a.pin === f.pin && a.side === f.side);
      if (!anchor) return;
      const pole = isBareMarker(comp)
        ? (inverterTowardPole(comp.id) ?? gateCenterWorld(comp))
        : gateCenterWorld(comp);
      const toward = nearestArrowKey(anchor.center, pole);
      if (!toward) return;
      const key = e.key as ArrowKey;
      const pseudoDrag: BubbleDragState = {
        gateId: comp.id,
        pin: f.pin,
        side: f.side,
        anchor: anchor.center,
        gateCenter: pole,
        cursor: anchor.center,
        d: anchor.r,
        keyboard: true,
      };
      const move =
        key === toward
          ? buildPushMove(pseudoDrag, 'toward')
          : key === oppositeArrow(toward)
            ? buildPushMove(pseudoDrag, 'away')
            : null;
      if (move) {
        clearBubbleReject();
        s.previewBubbleMove(move, bubbleGeom());
      }
    }
  };

  // M4.5: single source of truth for every wire's on-screen route, shared by
  // every hit-test below -- read through the same cache as the draw loop,
  // keyed on the live store's arrays, so it can never drift from what
  // editorScene.ts's draw loop rendered from the exact same inputs (the
  // M4.2 follow-up "route-consistency bug": a private per-call route here
  // used to check a different, invisible path than the one on screen).
  const componentBoundsMap = (): Map<string, Rect> => {
    const st = store.getState();
    return circuitBounds(st.activeCircuit().components, st.chipLib, themeRef.current!);
  };

  const computeRoutes = (): ReadonlyMap<string, Vec2[]> => {
    const st = store.getState();
    const theme = themeRef.current!;
    return circuitRoutes(st.activeCircuit(), st.chipLib, theme, theme.gridSchematic);
  };

  /** A handle's screen budget in world units. A finger gets the touch floor
   *  for every handle, not only pins, or a missed tap clears the selection. */
  const handleRadius = (basePx: number): number =>
    hitRadius(basePx, {
      zoom: viewportRef.current.zoom,
      presentation: themeRef.current?.presentation ?? false,
      touch: coarseRef.current,
    });

  const nearest = <T extends { d: number }>(hits: readonly T[]): T | undefined =>
    hits.reduce<T | undefined>((best, h) => (!best || h.d < best.d ? h : best), undefined);

  /** Each wire's nearest segment within reach of the press. */
  const wireHitsAt = (world: Vec2): { wire: Wire; seg: number; d: number }[] => {
    const st = store.getState();
    // Tight on a mouse (not a fat point-target): must not swallow a parallel
    // wire one grid unit over. Nearest still wins under a finger's wider reach.
    const radius = handleRadius(WIRE_BODY_HIT_RADIUS);
    const routes = computeRoutes();
    const hits: { wire: Wire; seg: number; d: number }[] = [];
    for (const wire of st.activeCircuit().wires) {
      const pts = routes.get(wire.id);
      if (!pts) continue;
      let best: { wire: Wire; seg: number; d: number } | undefined;
      for (let i = 0; i < pts.length - 1; i++) {
        const proj = projectOntoSegment(world, pts[i]!, pts[i + 1]!);
        const d = Math.hypot(proj.x - world.x, proj.y - world.y);
        if (d <= radius && (!best || d < best.d)) best = { wire, seg: i, d };
      }
      if (best) hits.push(best);
    }
    return hits;
  };

  const wireAt = (world: Vec2) => nearest(wireHitsAt(world));

  const beginWireDrag = (wire: Wire, seg: number, world: Vec2) => {
    const a = resolveWireEnd(wire.a);
    const b = resolveWireEnd(wire.b);
    if (!a || !b) return;
    const pts = computeRoutes().get(wire.id);
    if (!pts) return;
    const s0 = pts[seg]!;
    const s1 = pts[seg + 1]!;
    if (s0.x !== s1.x && s0.y !== s1.y) return; // diagonal segments don't drag
    const axis: 'h' | 'v' = s0.y === s1.y ? 'h' : 'v';
    const bends = pts.slice(1, -1).map((p) => ({ ...p }));
    let i = seg;
    // Endpoint-adjacent segments gain a bend at the endpoint so the endpoint
    // itself stays attached to its pin while the segment slides.
    if (i === 0) {
      bends.unshift({ ...pts[0]! });
      i = 1;
    }
    if (seg + 1 === pts.length - 1) bends.push({ ...pts[pts.length - 1]! });
    wireDragRef.current = {
      mode: 'segment',
      wireId: wire.id,
      bends,
      origBends: bends.map((p) => ({ ...p })),
      orig: [{ ...bends[i - 1]! }, { ...bends[i]! }],
      bi0: i - 1,
      pinA: { ...a },
      pinB: { ...b },
      axis,
      startWorld: world,
      moved: false,
    };
  };

  // Interior-vertex hit-test for a true corner drag (M4.3), checked before
  // the segment case in select mode -- clicking near a bend should grab the
  // corner itself, not the nearer of its two adjacent segments.
  const cornerHitsAt = (
    world: Vec2,
  ): { wire: Wire; idx: number; displayPts: Vec2[]; d: number }[] => {
    const st = store.getState();
    const radius = handleRadius(MIN_HIT_RADIUS);
    const routes = computeRoutes();
    const hits: { wire: Wire; idx: number; displayPts: Vec2[]; d: number }[] = [];
    for (const wire of st.activeCircuit().wires) {
      const pts = routes.get(wire.id);
      if (!pts) continue;
      let best: { wire: Wire; idx: number; displayPts: Vec2[]; d: number } | undefined;
      for (let i = 1; i < pts.length - 1; i++) {
        const d = Math.hypot(pts[i]!.x - world.x, pts[i]!.y - world.y);
        if (d <= radius && (!best || d < best.d)) best = { wire, idx: i, displayPts: pts, d };
      }
      if (best) hits.push(best);
    }
    return hits;
  };

  const beginCornerDrag = (wire: Wire, idx: number, displayPts: Vec2[]) => {
    wireDragRef.current = {
      mode: 'corner',
      wireId: wire.id,
      bends: displayPts.slice(1, -1).map((p) => ({ ...p })),
      displayPts: displayPts.map((p) => ({ ...p })),
      cornerIdx: idx,
      moved: false,
    };
  };

  /**
   * Everything a press here could mean, in the order it means it: a
   * zero-length wire's dot right under the press, then the parts (topmost
   * first), then the wire handles, nearest first (rankHandles). The mouse
   * press, the touch tap and click cycling all read this one list, so they
   * agree on what "the thing under here" is.
   */
  const candidatesAt = (
    world: Vec2,
  ): { ids: string[]; components: Component[]; handles: Grab[] } => {
    const wires = store.getState().activeCircuit().wires;
    const attached = (jid: string) =>
      wires
        .filter(
          (w) =>
            (w.a.kind === 'junction' && w.a.junction === jid) ||
            (w.b.kind === 'junction' && w.b.junction === jid),
        )
        .map((w) => w.id);
    const routes = computeRoutes();
    const zeroLength = (w: Wire) => {
      const pts = routes.get(w.id);
      return !!pts && pts.every((p) => p.x === pts[0]!.x && p.y === pts[0]!.y);
    };
    const handles: Grab[] = [];
    const j = junctionAt(world);
    if (j)
      handles.push({
        kind: 'junction',
        id: j.id,
        wireIds: attached(j.id),
        d: Math.hypot(j.pos.x - world.x, j.pos.y - world.y),
        junction: j,
      });
    const fe = freeEndAt(world);
    if (fe) handles.push({ kind: 'freeEnd', id: fe.wire.id, wireIds: [fe.wire.id], ...fe });
    const bl = busLabelHitAt(world);
    if (bl) handles.push({ kind: 'busLabel', id: bl.wire.id, wireIds: [bl.wire.id], ...bl });
    for (const c of cornerHitsAt(world))
      handles.push({ kind: 'corner', id: c.wire.id, wireIds: [c.wire.id], ...c });
    for (const s of wireHitsAt(world))
      handles.push({
        kind: zeroLength(s.wire) ? 'dot' : 'segment',
        id: s.wire.id,
        wireIds: [s.wire.id],
        ...s,
      });
    const ranked = rankHandles(handles);
    // The dot sits on two pins and inside a body's edge, so only a press
    // right on it reaches it first; anywhere else the click cycle does.
    const tight = WIRE_BODY_HIT_RADIUS / Math.max(viewportRef.current.zoom, 0.01);
    const dots = ranked.filter((h) => h.kind === 'dot' && h.d <= tight).map((h) => h.id);
    const components = componentsAt(world);
    const ids = [...new Set([...dots, ...components.map((c) => c.id), ...ranked.map((h) => h.id)])];
    return { ids, components, handles: ranked };
  };

  /** The id a plain press here selects when nothing is selected yet. */
  const handleIdAt = (world: Vec2): string | undefined => candidatesAt(world).ids[0];

  /** A zero-length wire's dot right under the press, which outranks the pins it sits on. */
  const pressIsOnDot = (world: Vec2): boolean => {
    const { ids, handles } = candidatesAt(world);
    return handles.some((h) => h.kind === 'dot' && h.id === ids[0]);
  };

  /** A cycle belongs to one spot: the pointer leaving it, or any edit, ends it. */
  const leaveCycleBeyond = (at: { clientX: number; clientY: number }, slop: number) => {
    const cycle = clickCycleRef.current;
    if (cycle && Math.hypot(at.clientX - cycle.at.x, at.clientY - cycle.at.y) > slop)
      clickCycleRef.current = null;
  };

  /**
   * A plain click or tap: the same spot again moves on to the next thing
   * there. A mouse press has already selected by the time its click lands;
   * a tap selects here (`picks`). Selection only, so no undo step.
   */
  const cycleClick = (world: Vec2, screen: Vec2, picks: boolean) => {
    const st = store.getState();
    const { ids } = candidatesAt(world);
    const cycle = clickCycleRef.current;
    const slop = picks ? TAP_CYCLE_SLOP_PX : CLICK_SLOP_PX;
    let id: string | undefined;
    if (cycle && continuesCycle(cycle, screen, slop, st.selection)) {
      id = nextCandidate(ids, cycle.id);
      if (id) st.setSelection(new Set([id]));
    } else if (picks) {
      id = keptCandidate(ids, st.selection) ?? ids[0];
      st.setSelection(id ? new Set([id]) : new Set());
    } else if (st.selection.size === 1) {
      id = [...st.selection][0];
    }
    clickCycleRef.current = id && ids.includes(id) ? { at: screen, id } : null;
    // The click changed the selection without a move, so the hover pick follows it here.
    if (hoverItemRef.current !== null)
      hoverItemRef.current = hoverPick(ids, store.getState().selection) ?? null;
    draw();
  };

  /** The drawn border rects, or undefined when the board has no groups. */
  const currentGroupRects = (): { circuit: Circuit; rects: Map<string, Rect> } | undefined => {
    const st = store.getState();
    const theme = themeRef.current;
    const circuit = st.activeCircuit();
    if (!theme || !circuit.groups?.length) return undefined;
    const geo = componentGeometry(circuit.components, st.chipLib, theme);
    // The drawn routes, as the scene frames them, so a click meets the border on screen.
    const rects = groupRects(
      circuit,
      groupMemberBounds(circuit, (id) => geo.get(id), theme),
      theme.gridSchematic,
      computeRoutes(),
    );
    return { circuit, rects };
  };

  /** Group a part dropped here should join: whatever border encloses the
   *  point. A part placed after the group was made is otherwise a stray
   *  inside its own border, moving with nothing. */
  const groupForDropAt = (world: Vec2): string | undefined => {
    const g = currentGroupRects();
    return g && g.circuit.groups ? groupContaining(g.circuit.groups, g.rects, world) : undefined;
  };

  /** The border stroke and the name only. The interior belongs to whatever is
   *  drawn there, and to the lasso where nothing is. */
  const groupHandleHitAt = (world: Vec2): { id: string; rect: Rect } | undefined => {
    const theme = themeRef.current;
    const found = currentGroupRects();
    if (!theme || !found) return undefined;
    const { circuit, rects } = found;
    if (!circuit.groups) return undefined;
    const ctx = canvasRef.current?.getContext('2d');
    const id = groupHandleAt(
      {
        groups: circuit.groups,
        rects,
        tol: handleRadius(MIN_HIT_RADIUS),
        nameBox: (group, rect) => {
          const name = oneLine(group.name);
          let width = name.length * theme.glyphText * 0.6;
          if (ctx) {
            ctx.save();
            ctx.font = `${theme.glyphText}px ${theme.fonts.mono}`;
            width = ctx.measureText(name).width;
            ctx.restore();
          }
          return groupNameBox(group, rect, width, theme);
        },
      },
      world,
    );
    const rect = id ? rects.get(id) : undefined;
    return id && rect ? { id, rect } : undefined;
  };

  const componentContains = (c: Component, world: Vec2): boolean => {
    const st = store.getState();
    const theme = themeRef.current!;
    const def = c.defId ? st.chipLib.get(c.defId) : undefined;
    const geo = symbolBounds(c, theme, def);
    if (!rectContains(geo.bounds, world)) return false;
    if (!GATE_SHAPE_KINDS.has(c.kind)) return true;
    const params = (c.params as Record<string, ParamValue>) ?? {};
    const input = { kind: c.kind, params, pins: primitivePins(c.kind, params) };
    if (isBareBubble(input)) return true; // 2G square marker, bbox is already tight
    const layout = gateLayout(c.kind as GateKind, input, theme);
    const placement = { pos: c.pos, rot: c.rot, mirror: c.mirror };
    const localPt = worldToLocal(world, layout.bounds, placement);
    // Inside the bbox but outside the actual curve (e.g. an AND gate's
    // rounded corner gap): keep looking, don't claim the click -- it falls
    // through to whatever's actually drawn there (usually a wire).
    return gateContainsLocalPoint(layout, localPt, layout.bubble);
  };

  const topComponentAt = (world: Vec2): Component | undefined => {
    const components = store.getState().activeCircuit().components;
    for (let i = components.length - 1; i >= 0; i--)
      if (componentContains(components[i]!, world)) return components[i];
    return undefined;
  };

  /** Every part under the point, topmost first. */
  const componentsAt = (world: Vec2): Component[] =>
    store
      .getState()
      .activeCircuit()
      .components.filter((c) => componentContains(c, world))
      .reverse();

  const junctionAt = (world: Vec2): Junction | undefined => {
    const st = store.getState();
    const radius = handleRadius(MIN_HIT_RADIUS);
    let best: { j: Junction; d: number } | undefined;
    for (const j of st.activeCircuit().junctions) {
      const d = Math.hypot(j.pos.x - world.x, j.pos.y - world.y);
      if (d <= radius && (!best || d < best.d)) best = { j, d };
    }
    return best?.j;
  };

  // B3b: a wire's own dangling free end (no component/junction owns it) --
  // no hit-test existed for these at all before, so a free end could never
  // be dragged; the hollow marker (editorScene.ts) had to be reconnected by
  // redrawing a whole new wire onto it instead.
  const freeEndAt = (world: Vec2): { wire: Wire; end: 'a' | 'b'; d: number } | undefined => {
    const st = store.getState();
    const radius = handleRadius(MIN_HIT_RADIUS);
    let best: { wire: Wire; end: 'a' | 'b'; d: number } | undefined;
    for (const w of st.activeCircuit().wires) {
      for (const end of ['a', 'b'] as const) {
        const e = w[end];
        if (e.kind !== 'free') continue;
        const d = Math.hypot(e.pos.x - world.x, e.pos.y - world.y);
        if (d <= radius && (!best || d < best.d)) best = { wire: w, end, d };
      }
    }
    return best;
  };

  // A bus wire's own width badge, grabbable by either the slash or the number.
  // Only wires that actually draw one are candidates, so a 1-bit wire has no
  // invisible target sitting on it.
  const busLabelHitAt = (world: Vec2): { wire: Wire; d: number } | undefined => {
    const st = store.getState();
    const circuit = st.activeCircuit();
    const theme = themeRef.current!;
    const radius = handleRadius(MIN_HIT_RADIUS);
    const routes = computeRoutes();
    const display = wireDisplayInfo(circuit, st.chipLib);
    let best: { wire: Wire; d: number } | undefined;
    const marked = busMarkedWires(
      circuit.wires,
      (id) => routes.get(id),
      (w) => (display.get(w.id)?.width ?? 1) > 1,
      theme.gridSchematic,
    );
    for (const wire of circuit.wires) {
      const pts = routes.get(wire.id);
      if (!pts || pts.length < 2) continue;
      if (!marked.has(wire.id)) continue;
      for (const p of busLabelHitPoints(pts, wire.busLabelT, theme.gridSchematic)) {
        const d = Math.hypot(p.x - world.x, p.y - world.y);
        if (d <= radius && (!best || d < best.d)) best = { wire, d };
      }
    }
    return best;
  };

  // Direction of the pin a wire end attaches to, when resolvable (used to
  // orient insert-on-wire so the spliced component's in/out match signal flow).
  const wireEndDir = (end: WireEnd): PinDir | undefined => {
    if (end.kind !== 'pin') return undefined;
    const st = store.getState();
    const comp = st.activeCircuit().components.find((c) => c.id === end.component);
    if (!comp) return undefined;
    if (comp.kind === 'chip') {
      const def = comp.defId ? st.chipLib.get(comp.defId) : undefined;
      return def?.pins.find((p) => p.name === end.pin)?.dir;
    }
    if (!hasPrimitive(comp.kind)) return undefined;
    return getPrimitive(comp.kind)
      .pins(comp.params ?? {})
      .find((p) => p.name === end.pin)?.dir;
  };
  const endDrives = (end: WireEnd): boolean => {
    const dir = wireEndDir(end);
    return dir !== undefined && isOutputSlot(dir);
  };
  // A spliced part's plain output would join the second driver and fight it.
  const splicesInto = (wire: Wire): boolean => !(endDrives(wire.a) && endDrives(wire.b));

  // Every free pin a component contributes, in VISUAL reading order (4a): top
  // to bottom, then left to right -- not raw pin-declaration `order`, which
  // assumes a fixed layout that breaks the moment a gate is rotated 90/270
  // (its declared a/b order no longer matches which pin is visually left vs.
  // right). worldPos already reflects the component's actual rendered
  // rotation/mirror, so sorting by it is orientation-correct for any pose.
  const visualPinSort = (a: PinTarget, b: PinTarget): number =>
    a.worldPos.y - b.worldPos.y || a.worldPos.x - b.worldPos.x;
  const componentBody = (id: string): Rect | undefined => {
    const st = store.getState();
    const c = st.activeCircuit().components.find((x) => x.id === id);
    if (!c) return undefined;
    return symbolBounds(c, themeRef.current!, c.defId ? st.chipLib.get(c.defId) : undefined).bounds;
  };
  const componentCenter = (id: string): Vec2 | undefined => {
    const b = componentBody(id);
    return b && { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  };
  // `toward` admits the component's bidirectional pins that face it: they read
  // from, or drive, whatever lies on their side. A wired one may fan out further
  // but never takes a second wire as a target.
  const facingInouts = (
    targets: PinTarget[],
    componentId: string,
    toward: Vec2 | undefined,
    asTarget: boolean,
  ): PinTarget[] => {
    if (!toward) return [];
    const body = componentBody(componentId);
    if (!body) return [];
    const wired = asTarget ? wiredPinKeys(store.getState().activeCircuit().wires) : undefined;
    return targets.filter(
      (t) =>
        t.componentId === componentId &&
        t.dir === 'inout' &&
        !wired?.has(occupancyKey(t.componentId, t.pinName)) &&
        inoutFaces(t, body, toward),
    );
  };
  const freeOutPins = (targets: PinTarget[], componentId: string, toward?: Vec2): PinTarget[] =>
    [
      ...targets.filter((t) => t.componentId === componentId && t.dir === 'out'),
      ...facingInouts(targets, componentId, toward, false),
    ].sort(visualPinSort);
  const freeInPins = (targets: PinTarget[], componentId: string, toward?: Vec2): PinTarget[] =>
    [
      ...targets.filter((t) => t.componentId === componentId && t.dir === 'in'),
      ...facingInouts(targets, componentId, toward, true),
    ].sort(visualPinSort);
  const meanPoint = (points: readonly (Vec2 | undefined)[]): Vec2 | undefined => {
    const ps = points.filter((p): p is Vec2 => p !== undefined);
    if (ps.length === 0) return undefined;
    return {
      x: ps.reduce((a, p) => a + p.x, 0) / ps.length,
      y: ps.reduce((a, p) => a + p.y, 0) / ps.length,
    };
  };

  // Spatial priority for smart-connect matching: closest column (on `axis`)
  // to `ref` wins first (a switch column feeding a gate/mux several rows tall
  // should match top-to-bottom *within its own column*, not get interleaved
  // with an unrelated component that happens to share a coordinate on the
  // other axis), ties broken by ascending position on the other axis. `ref`
  // is the thing this group is wiring *to* -- the hovered target's position
  // for the hover case, or the opposite role group's mean position for the
  // no-hover multi-select case. `axis` is 'x' for a horizontal flow (default)
  // and 'y' for a vertical one (4a: a rotated gate whose free input pins
  // spread across x rather than y) -- orderByCloseness itself stays agnostic,
  // callers derive the axis from the target pins' own spread.
  const orderByCloseness = (comps: Component[], ref: number, axis: 'x' | 'y' = 'x'): Component[] =>
    [...comps].sort((a, b) => {
      const pa = axis === 'x' ? a.pos.x : a.pos.y;
      const pb = axis === 'x' ? b.pos.x : b.pos.y;
      const da = Math.abs(pa - ref);
      const db = Math.abs(pb - ref);
      if (da !== db) return da - db;
      return axis === 'x' ? a.pos.y - b.pos.y : a.pos.x - b.pos.x;
    });
  // Flow axis for a group of already-visually-sorted pins: vertical when the
  // pins spread further in x than in y (e.g. a 90-rotated gate's inputs,
  // which face up/down and so sit side-by-side), horizontal otherwise.
  const spreadAxis = (pins: readonly PinTarget[]): 'x' | 'y' => {
    if (pins.length === 0) return 'x';
    const xs = pins.map((p) => p.worldPos.x);
    const ys = pins.map((p) => p.worldPos.y);
    const spreadX = Math.max(...xs) - Math.min(...xs);
    const spreadY = Math.max(...ys) - Math.min(...ys);
    return spreadX > spreadY ? 'y' : 'x';
  };

  // Sources: every selected component (except the target itself) contributes
  // all its free output pins, ordered by pin `order`; components are visited
  // by x-distance-then-y closeness to what they're wiring to.
  //
  // `targetId` undefined (P1.5): no hover -- resolve from the selection alone.
  // Partition selected components by which free pins they actually have: a
  // pure-out component is a source, a pure-in component is a target, and a
  // component with both (e.g. a packaged full-adder) contributes to *both*
  // pools, resolved by the same role/order matching as the hover case --
  // not treated as an ambiguous blocker. A selection with no pure source
  // and no pure target at all (nothing to anchor the split) fails
  // gracefully: no pairs, no partial/garbled wiring.
  const computeSmartConnect = (
    targetId: string | undefined,
    rotation: number,
  ): { source: PinTarget; target: PinTarget }[] => {
    const st = store.getState();
    const theme = themeRef.current!;
    const circuit = st.activeCircuit();
    const targets = collectPinTargets(circuit.components, circuit.wires, theme, st.chipLib);
    const availTargets = smartConnectTargets(targets, circuit.wires);
    // Top-level In ports are pure labels (no driver emitted at compile), so
    // wiring one onto an ALREADY-driven gate input just names that net --
    // when every source is an In label, the wired-input exclusion is lifted
    // for the target side. Gate-to-gate pairing keeps the exclusion (a real
    // second driver).
    const isInPort = (id: string) => circuit.components.find((c) => c.id === id)?.kind === 'inport';
    // A target pin already carrying an In/Out label's wire -- the "next open
    // pin" default skips these first (each label logically wants its own
    // pin), same rule for any single-pin/bus source cycling onto a
    // multi-pin target, not just In-label sources specifically.
    const isLabelClaimed = (t: PinTarget): boolean =>
      circuit.wires.some((w) => {
        for (const end of [w.a, w.b] as const) {
          if (end.kind !== 'pin' || end.component !== t.componentId || end.pin !== t.pinName)
            continue;
          const other = end === w.a ? w.b : w.a;
          return other.kind === 'pin' && isInPort(other.component);
        }
        return false;
      });
    // A single source against a multi-pin target group is a "pick one of N"
    // choice (smartConnectSingleSource), not the permutation smartConnect()
    // does for equal/larger source groups -- pairByPermutation caps rotation
    // at min(srcs.length, tgts.length), so a lone source could never reach
    // past the first-sorted candidate no matter how far you scrolled.
    const connect = (
      sources: readonly PinTarget[],
      targetPins: readonly PinTarget[],
    ): { source: PinTarget; target: PinTarget }[] => {
      if (sources.length === 1 && targetPins.length > 1) {
        const pair = smartConnectSingleSource(sources[0]!, targetPins, rotation, isLabelClaimed);
        return pair ? [pair] : [];
      }
      return smartConnect(sources, targetPins, rotation).pairs;
    };

    if (targetId === undefined) {
      // 4b: chain-staged matching -- a switch/gate/LED selection with no hover
      // target resolves stage by stage (source -> middle -> ... -> sink), not
      // as one flat pool, so an intervening gate/chip's inputs fill before a
      // direct switch-to-LED connection is even considered.
      // Every component, not just the selected ones: smartConnectChainWithin
      // resolves inside the selection first and only widens to the board when
      // that finds nothing (a switch column whose gate is unselected).
      const chainComps: ChainComp[] = circuit.components.map((c) => {
        const def = c.defId ? st.chipLib.get(c.defId) : undefined;
        const b = symbolBounds(c, theme, def).bounds;
        return {
          id: c.id,
          pos: c.pos,
          center: { x: b.x + b.w / 2, y: b.y + b.h / 2 },
          bounds: b,
          hasAnyInputPinSpec: resolveComponentPins(c, def).some((p) => p.dir === 'in'),
          freeIns: freeInPins(availTargets, c.id),
          freeOuts: freeOutPins(availTargets, c.id),
          isInPort: c.kind === 'inport',
          wiredIns: freeInPins(targets, c.id).filter((p) => !p.free),
          inouts: availTargets.filter((t) => t.componentId === c.id && t.dir === 'inout'),
          wiredInouts: wiredPinKeys(circuit.wires),
        };
      });
      return smartConnectChainWithin(chainComps, st.selection, rotation).pairs;
    }

    // Hover case: classify by what's actually free on each side (P1.4).
    // Default is hover = target, selection = sources (today's shape);
    // reversed when the hovered component is unambiguously the source (zero
    // free inputs, at least one free output) OR when it has free outputs but
    // the selection itself cannot supply any (no free outputs of its own but
    // has free inputs) -- the latter closes the case where the hovered part
    // has BOTH directions free (mux, decoder, demux, encoder, a gate) and the
    // selection is a pure sink (an LED, or a gate whose only free pin is an
    // input): the old one-sided test asked only "can the hovered thing be a
    // sink?" and never "can the selection even be a source?", so it fell
    // through to the default branch, which builds zero sources from a
    // sink-only selection and silently produces no pairs. A hovered
    // component with both (or neither) direction free, and a selection that
    // can also supply an output, still falls through to the default -- the
    // ghost preview lets the user see (and reject) a wrong guess.
    const hoveredComp = circuit.components.find((c) => c.id === targetId);
    const selectionIds = [...st.selection].filter((id) => id !== targetId);
    // When every selected source is an In-label, the hovered target's inputs
    // must be read from the full (unfiltered) pool too -- an In-label never
    // counts as a real second driver, so an already-wired input still has
    // capacity. Computed up front: `hoveredFreeIns` (and thus
    // `hoveredIsSource` below) otherwise reads an already-labeled input as
    // fully occupied, making the target look like a pure-source device and
    // flipping the inferred direction backwards before the label-aware
    // fallback at the bottom of this function ever gets a chance to run.
    const labelSources = selectionIds.length > 0 && selectionIds.every(isInPort);
    const hoveredCenter = componentCenter(targetId);
    const selectionCenter = meanPoint(selectionIds.map(componentCenter));
    const selectionOuts = selectionIds.flatMap((id) =>
      freeOutPins(availTargets, id, hoveredCenter),
    );
    const selectionIns = selectionIds.flatMap((id) => freeInPins(availTargets, id, hoveredCenter));
    // smartConnect() itself re-filters every target/source by its own `.free`
    // flag (a plain per-pin occupancy bit, no notion of who's asking) -- an
    // exempted pin pulled in from the wider `targets` pool still reads as
    // occupied there and gets silently dropped, so it must be marked free
    // here at the source, not just made reachable. `labelExempt` (also used
    // by manual wire-dragging) covers BOTH directions -- source is a label,
    // or the pin's existing occupant is one -- so a single real-driver
    // source (a switch) can also cycle onto an already-labeled-only input,
    // not just another label onto an already-driven one.
    const singleSourceId = selectionIds.length === 1 ? selectionIds[0] : undefined;
    const hoveredFreeIns = freeInPins(targets, targetId, selectionCenter)
      .filter(
        (t) =>
          t.free ||
          labelSources ||
          (singleSourceId !== undefined &&
            labelExempt(circuit.components, circuit.wires, targets, singleSourceId, t)),
      )
      .map((t) => (t.free ? t : { ...t, free: true }));
    const hoveredFreeOuts = freeOutPins(availTargets, targetId, selectionCenter);
    let hoveredIsSource =
      (hoveredFreeIns.length === 0 && hoveredFreeOuts.length > 0) ||
      (hoveredFreeOuts.length > 0 && selectionOuts.length === 0 && selectionIns.length > 0);
    // Both the hovered part and the (single) selected part can have BOTH
    // directions free at once (decoder/encoder/mux/demux/a gate placed
    // facing each other) -- neither branch above fires, so this used to
    // silently fall through to the hover=target/selection=source default
    // regardless of which side's pins actually face the other, wiring
    // whichever unrelated pins that default happened to pick (e.g. an
    // encoder's own output onto a decoder's own input) instead of the pins
    // the user visually lined up. Break the tie geometrically: prefer
    // whichever direction has its source's output pin and the other side's
    // input group mutually facing each other (outputAlignedWithInputs,
    // already used by the no-hover chain path for the same purpose).
    if (
      !hoveredIsSource &&
      hoveredFreeIns.length > 0 &&
      hoveredFreeOuts.length > 0 &&
      selectionOuts.length > 0 &&
      selectionIns.length > 0 &&
      selectionIds.length === 1 &&
      hoveredComp
    ) {
      const selComp = circuit.components.find((c) => c.id === selectionIds[0]);
      if (selComp) {
        const bodyOf = (c: Component) =>
          symbolBounds(c, theme, c.defId ? st.chipLib.get(c.defId) : undefined).bounds;
        const hovBody = bodyOf(hoveredComp);
        const selBody = bodyOf(selComp);
        const hoveredAsSourceAligned = outputAlignedWithInputs(
          hoveredFreeOuts[0]!.worldPos,
          hovBody,
          selectionIns.map((p) => p.worldPos),
          selBody,
        );
        const selectionAsSourceAligned = outputAlignedWithInputs(
          selectionOuts[0]!.worldPos,
          selBody,
          hoveredFreeIns.map((p) => p.worldPos),
          hovBody,
        );
        if (hoveredAsSourceAligned && !selectionAsSourceAligned) hoveredIsSource = true;
      }
    }
    if (hoveredIsSource) {
      // 4a: axis comes from the hovered SOURCE's own free output pins' spread.
      const sources = hoveredFreeOuts;
      const axis = spreadAxis(sources);
      const ref = axis === 'x' ? (hoveredComp?.pos.x ?? 0) : (hoveredComp?.pos.y ?? 0);
      const selectionComps = orderByCloseness(
        circuit.components.filter((c) => st.selection.has(c.id) && c.id !== targetId),
        ref,
        axis,
      );
      // Same two-directional labelExempt widening as hoveredFreeIns above --
      // the hovered part is the single source here, so it's always the
      // `from` side regardless of how many target components are selected.
      const targetPins = selectionComps
        .flatMap((c) => freeInPins(targets, c.id, hoveredCenter))
        .filter(
          (t) => t.free || labelExempt(circuit.components, circuit.wires, targets, targetId, t),
        )
        .map((t) => (t.free ? t : { ...t, free: true }));
      return connect(sources, targetPins);
    }
    // 4a: axis comes from the hovered TARGET's own free input pins' spread --
    // a rotated gate's inputs facing up/down spread in x, not y. `hoveredFreeIns`
    // already reads from the label-aware pool when labelSources is true.
    const targetPins = hoveredFreeIns;
    const axis = spreadAxis(targetPins);
    const ref = axis === 'x' ? (hoveredComp?.pos.x ?? 0) : (hoveredComp?.pos.y ?? 0);
    const selectionComps = orderByCloseness(
      circuit.components.filter((c) => st.selection.has(c.id) && c.id !== targetId),
      ref,
      axis,
    );
    const sources = selectionComps.flatMap((c) => freeOutPins(availTargets, c.id, hoveredCenter));
    return connect(sources, targetPins);
  };

  // F produced zero pairs and gave no other feedback -- a silent no-op reads
  // as "nothing happened," not "here's why." Not a full re-derivation of
  // computeSmartConnect's own role/direction logic (that's already run and
  // failed); just a width-focused diagnostic, since a width mismatch is the
  // single most common and most legible reason to name specifically.
  const smartConnectFailureReason = (
    targetId: string | undefined,
    selection: ReadonlySet<string>,
  ): string => {
    const st = store.getState();
    const theme = themeRef.current!;
    const circuit = st.activeCircuit();
    const targets = collectPinTargets(circuit.components, circuit.wires, theme, st.chipLib);
    const selIds = [...selection].filter((id) => id !== targetId);
    const widthsOf = (ids: readonly string[]) =>
      new Set(targets.filter((t) => ids.includes(t.componentId)).map((t) => t.width));
    const hoveredWidths = targetId ? widthsOf([targetId]) : widthsOf(selIds.slice(0, 0));
    const selectionWidths = widthsOf(selIds);
    if (targetId && hoveredWidths.size > 0 && selectionWidths.size > 0) {
      const overlap = [...hoveredWidths].some((w) => selectionWidths.has(w));
      if (!overlap) {
        return `smart-connect: incompatible pin width (${[...selectionWidths].join('/')} vs ${[...hoveredWidths].join('/')})`;
      }
    }
    return 'smart-connect: no compatible pins to connect';
  };

  // Touching containment (KiCad/Blender box-select default): anything whose
  // bounds overlap the lasso rect at all is selected, not just fully-enclosed items.
  const idsInRect = (rect: Rect): Set<string> => {
    const st = store.getState();
    const theme = themeRef.current!;
    const circuit = st.activeCircuit();
    const ids = new Set<string>();
    for (const c of circuit.components) {
      const def = c.defId ? st.chipLib.get(c.defId) : undefined;
      if (rectsIntersect(rect, symbolBounds(c, theme, def).bounds)) ids.add(c.id);
    }
    const routes = computeRoutes();
    for (const w of circuit.wires) {
      const pts = routes.get(w.id);
      if (!pts) continue;
      // The wire's actual drawn path, not its bounding box -- a box would
      // falsely catch the empty space inside an L-shaped wire's corner.
      if (polylineIntersectsRect(pts, rect)) ids.add(w.id);
    }
    // P1.2: junctions had no rect-containment check at all, so a lasso
    // touching a dot silently skipped it (and any group move/delete after).
    // Same fat radius junctionAt already hit-tests a single click against, in
    // world units (idsInRect's rect is already world-space).
    for (const j of circuit.junctions) {
      const bounds: Rect = {
        x: j.pos.x - MIN_HIT_RADIUS,
        y: j.pos.y - MIN_HIT_RADIUS,
        w: MIN_HIT_RADIUS * 2,
        h: MIN_HIT_RADIUS * 2,
      };
      if (rectsIntersect(rect, bounds)) ids.add(j.id);
    }
    return ids;
  };

  /** Same touching containment as the rectangle: crossed by the path counts,
   *  not only fully enclosed. */
  const idsInPolygon = (poly: readonly Vec2[]): Set<string> => {
    const st = store.getState();
    const theme = themeRef.current!;
    const circuit = st.activeCircuit();
    const ids = new Set<string>();
    for (const c of circuit.components) {
      const def = c.defId ? st.chipLib.get(c.defId) : undefined;
      if (rectIntersectsPolygon(symbolBounds(c, theme, def).bounds, poly)) ids.add(c.id);
    }
    const routes = computeRoutes();
    for (const w of circuit.wires) {
      const pts = routes.get(w.id);
      if (pts && polylineIntersectsPolygon(pts, poly)) ids.add(w.id);
    }
    for (const j of circuit.junctions) if (pointInPolygon(j.pos, poly)) ids.add(j.id);
    return ids;
  };

  // Insert-on-wire detection (Item 2, Bug B): shared by the place tool, a
  // component drag, and a duplicate/paste commit -- any component landing on
  // a wire splices, regardless of how it got there. Cursor-based hit-test
  // (cursor-nearest-segment, or -- when the cursor missed every wire's fat
  // radius but the component's own drawn body still overlaps a wire, the
  // common "cursor in an L-wire's empty corner" case -- body-overlap) only
  // DETECTS which wire/segment; the returned `dropPos` is always the
  // pending component's own ghost-body CENTER projected onto that segment
  // (M4.5) -- the cursor is a click affordance, not where the component
  // visually is, so projecting the cursor left the spliced component
  // noticeably off the ghost the user actually saw.
  const detectSplice = (
    world: Vec2,
    comp: {
      kind: ComponentKind;
      params?: Record<string, ParamValue>;
      rot?: Component['rot'];
      mirror?: boolean;
    },
    opts?: { altKey?: boolean },
  ): { wire: Wire; seg: number; dropPos: Vec2; segA: Vec2; segB: Vec2 } | undefined => {
    if (opts?.altKey || comp.kind === 'chip') return undefined;
    const spec = splicePins(comp.kind, comp.params ?? {});
    if (!spec) return undefined;
    const theme = themeRef.current!;
    const grid = theme.gridSchematic;
    const snapped = { x: Math.round(world.x / grid) * grid, y: Math.round(world.y / grid) * grid };
    const bodyBounds = symbolBounds(
      {
        id: '__drop',
        kind: comp.kind,
        pos: snapped,
        rot: comp.rot ?? 0,
        mirror: comp.mirror ?? false,
        ...(comp.params ? { params: comp.params } : {}),
      },
      theme,
    ).bounds;
    const refPoint = { x: bodyBounds.x + bodyBounds.w / 2, y: bodyBounds.y + bodyBounds.h / 2 };
    const wh = wireAt(world);
    if (wh) {
      const pts = computeRoutes().get(wh.wire.id);
      const segA = pts?.[wh.seg];
      const segB = pts?.[wh.seg + 1];
      if (!segA || !segB || !splicesInto(wh.wire)) return undefined;
      return {
        wire: wh.wire,
        seg: wh.seg,
        dropPos: projectOntoSegment(refPoint, segA, segB),
        segA,
        segB,
      };
    }
    const circuit = store.getState().activeCircuit();
    const routes = computeRoutes();
    const found = findSpliceWire(refPoint, bodyBounds, circuit.wires, (w) => routes.get(w.id));
    if (!found) return undefined;
    const wire = circuit.wires.find((w) => w.id === found.wireId);
    if (!wire || !splicesInto(wire)) return undefined;
    return {
      wire,
      seg: found.seg,
      dropPos: projectOntoSegment(refPoint, found.segA, found.segB),
      segA: found.segA,
      segB: found.segB,
    };
  };

  // Commits a detected splice: resolves upstream/downstream flow, aligns the
  // component's placement pos onto the wire's pin geometry (Bug A), and calls
  // the store. `rot: 'auto'` reproduces the place tool's today-unchanged
  // auto-orientation heuristic; a fixed rot (drag/duplicate) keeps the
  // component's own orientation, never auto-rotating something the user
  // already posed. `componentId` present = move-and-splice an existing
  // component instead of minting a new one.
  /** Optional-property spread for insertOnWire's `group` under
   *  exactOptionalPropertyTypes: the key is absent, never undefined. */
  const spliceGroup = (pos: Vec2): { group?: string } => {
    const group = groupForDropAt(pos);
    return group ? { group } : {};
  };

  const commitSplice = (
    hit: { wire: Wire; seg: number; dropPos: Vec2; segA: Vec2; segB: Vec2 },
    spec: SplicePins,
    kind: ComponentKind,
    params: Record<string, ParamValue> | undefined,
    rot: Component['rot'] | 'auto',
    mirror: boolean | undefined,
    componentId?: string,
    label?: string,
  ) => {
    const st = store.getState();
    const theme = themeRef.current!;
    const grid = theme.gridSchematic;
    const aUpstream =
      endDrives(hit.wire.a) || (wireEndDir(hit.wire.a) === undefined && !endDrives(hit.wire.b));
    const upstreamEnd = aUpstream ? hit.wire.a : hit.wire.b;
    const downstreamEnd = aUpstream ? hit.wire.b : hit.wire.a;
    const resolvedRot: NonNullable<Component['rot']> =
      rot === 'auto'
        ? (() => {
            const upPt = resolveWireEnd(upstreamEnd);
            const downPt = resolveWireEnd(downstreamEnd);
            const dx = upPt && downPt ? downPt.x - upPt.x : 1;
            const dy = upPt && downPt ? downPt.y - upPt.y : 0;
            return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 0 : 180) : dy >= 0 ? 90 : 270;
          })()
        : (rot ?? 0);
    const throwaway: Component = {
      id: '__drop',
      kind,
      pos: { x: 0, y: 0 },
      rot: resolvedRot,
      ...(mirror ? { mirror } : {}),
      ...(params ? { params } : {}),
    };
    const pinPositions = symbolBounds(throwaway, theme).pins;
    const pinIn = pinPositions.get(spec.inName);
    const pinOut = pinPositions.get(spec.outName);
    const pos =
      pinIn && pinOut
        ? alignSplicePos(hit.dropPos, hit.segA, hit.segB, pinIn, pinOut, grid)
        : {
            x: Math.round(hit.dropPos.x / grid) * grid,
            y: Math.round(hit.dropPos.y / grid) * grid,
          };
    st.insertOnWire({
      kind,
      ...(params ? { params } : {}),
      wireId: hit.wire.id,
      pos,
      grid,
      inName: spec.inName,
      outName: spec.outName,
      upstreamEnd,
      downstreamEnd,
      rot: resolvedRot,
      ...(mirror ? { mirror } : {}),
      ...(label ? { label } : {}),
      ...(componentId ? { componentId } : {}),
      ...(componentId ? {} : spliceGroup(pos)),
    });
  };

  // Drag commit (Bug B): a single unwired 1-in/1-out component dropped onto a
  // wire splices in place (one undo step, keeps its own pos/rot) instead of
  // just moving; returns whether it handled the commit so the caller falls
  // back to a plain moveSelection on a miss. M4.5: detection/projection use
  // the dropped component's own ghost-body CENTER, not the raw cursor --
  // same rationale as detectSplice.
  const trySpliceOnDrag = (sel: Set<string>, dx: number, dy: number): boolean => {
    if (sel.size !== 1) return false;
    const id = [...sel][0]!;
    const st = store.getState();
    const circuit = st.activeCircuit();
    const comp = circuit.components.find((c) => c.id === id);
    if (!comp) return false; // a lone dragged junction, not a component
    const spec = splicePins(comp.kind, comp.params ?? {});
    if (!spec) return false;
    const pinWired = (pin: string) =>
      circuit.wires.some(
        (w) =>
          (w.a.kind === 'pin' && w.a.component === id && w.a.pin === pin) ||
          (w.b.kind === 'pin' && w.b.component === id && w.b.pin === pin),
      );
    if (pinWired(spec.inName) || pinWired(spec.outName)) return false;
    const theme = themeRef.current!;
    const dropped = { x: comp.pos.x + dx, y: comp.pos.y + dy };
    const bodyBounds = symbolBounds({ ...comp, pos: dropped }, theme).bounds;
    const refPoint = { x: bodyBounds.x + bodyBounds.w / 2, y: bodyBounds.y + bodyBounds.h / 2 };
    const routes = computeRoutes();
    const found = findSpliceWire(refPoint, bodyBounds, circuit.wires, (w) => routes.get(w.id));
    if (!found) return false;
    const wire = circuit.wires.find((w) => w.id === found.wireId);
    if (!wire) return false;
    const hit = {
      wire,
      seg: found.seg,
      dropPos: projectOntoSegment(refPoint, found.segA, found.segB),
      segA: found.segA,
      segB: found.segB,
    };
    commitSplice(hit, spec, comp.kind, comp.params, comp.rot ?? 0, comp.mirror, comp.id);
    return true;
  };

  // Shift+R: rotates the whole selection (components + junctions + wires) as
  // one rigid body about the union bounding box's center, snapped to grid.
  // Wires fully inside the selection (or whose id is itself selected) have
  // their bend points and any free end rotated exactly (no snap -- a wire
  // line needn't be grid-aligned); a wire with only one end inside is left
  // alone, since its connection survives by pin reference and the display
  // route re-elbows on its own.
  // A single-pin part (In/Out label, 1-bit switch, button, 1-bit LED,
  // probe) hinges on its own pin's world position instead of its body
  // centre -- the owner's live-QA call: these read as a device dangling off
  // one wire, so the wire-attach point staying fixed reads more naturally
  // than the body's geometric centre. Gated by width===1 for toggle/led
  // (a multi-bit bank has more than one pin, so it falls back to centre);
  // Ports, buttons and probes are always effectively single-pin.
  const SINGLE_PIN_KIND: Partial<Record<string, string>> = {
    inport: 'y',
    outport: 'a',
    toggle: 'y',
    button: 'y',
    led: 'a',
    probe: 'a',
  };
  const rotationPivot = (c: Component, pins: Map<string, Vec2>): Vec2 | undefined => {
    const pin = SINGLE_PIN_KIND[c.kind];
    if (!pin) return undefined;
    if ((c.kind === 'toggle' || c.kind === 'led') && Number(c.params?.['width'] ?? 1) !== 1)
      return undefined;
    return pins.get(pin);
  };

  // `R`: rotate each selected/hovered component individually about its own
  // body centre (Task 8). Bounds are resolved here, not in the store, per
  // applyGroupRotate's caller-resolved-bounds contract.
  // Arms the duplicate ghost, which then follows the pointer and commits on
  // the next click or Enter. Shared by Shift+D and the touch action bar so
  // both produce the same one-undo-step stamp.
  const startDuplicate = (ids: Set<string> | undefined) => {
    if (!ids || ids.size === 0) return;
    const st_ = store.getState();
    const base = extractInternalSelection(st_.activeCircuit(), ids);
    if (base.components.length === 0 && base.junctions.length === 0) return;
    const grid = themeRef.current?.gridSchematic ?? 1;
    duplicateRef.current = {
      base,
      // A finger leaves no pointer where the copy should go: on touch
      // lastMouseWorldRef is wherever it last landed, usually the action bar's
      // own tap, which is why the ghost appeared somewhere arbitrary. Offset it
      // from the original instead and let the drop tap place it.
      offset: coarse
        ? { x: grid * 2, y: grid * 2 }
        : computeDupOffset(base, lastMouseWorldRef.current, grid),
      stamp: true,
    };
    drawRef.current();
  };

  const rotateSelectionIndividually = (sel: Set<string>) => {
    if (sel.size === 0) return;
    const st = store.getState();
    const theme = themeRef.current!;
    const circuit = st.activeCircuit();
    const items = circuit.components
      .filter((c) => sel.has(c.id))
      .map((c) => {
        const def = c.defId ? st.chipLib.get(c.defId) : undefined;
        const sb = symbolBounds(c, theme, def);
        const pivot = rotationPivot(c, sb.pins);
        return { id: c.id, bounds: sb.bounds, rot: c.rot ?? 0, ...(pivot ? { pivot } : {}) };
      });
    st.rotateSelection(items, theme.gridSchematic);
  };

  const applyGroupRotateFromSelection = (sel: Set<string>) => {
    const st = store.getState();
    const theme = themeRef.current!;
    const circuit = st.activeCircuit();
    const grid = theme.gridSchematic;
    const comps = circuit.components.filter((c) => sel.has(c.id));
    const juncs = circuit.junctions.filter((j) => sel.has(j.id));
    const endIn = (end: WireEnd) =>
      (end.kind === 'pin' && sel.has(end.component)) ||
      (end.kind === 'junction' && sel.has(end.junction));
    const selWires = circuit.wires.filter((w) => sel.has(w.id) || (endIn(w.a) && endIn(w.b)));
    if (comps.length === 0 && juncs.length === 0 && selWires.length === 0) return;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const grow = (p: Vec2) => {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    };
    const compBounds = new Map<string, ReturnType<typeof symbolBounds>['bounds']>();
    for (const c of comps) {
      const def = c.defId ? st.chipLib.get(c.defId) : undefined;
      const b = symbolBounds(c, theme, def).bounds;
      compBounds.set(c.id, b);
      grow({ x: b.x, y: b.y });
      grow({ x: b.x + b.w, y: b.y + b.h });
    }
    for (const j of juncs) grow(j.pos);
    for (const w of selWires) {
      const a = resolveWireEnd(w.a);
      const b = resolveWireEnd(w.b);
      if (a) grow(a);
      if (b) grow(b);
      for (const p of w.points) grow(p);
    }
    if (!Number.isFinite(minX)) return;
    // halfSnap, not Math.round: a plain rounded center re-derived fresh each
    // turn from the (already-transformed) union bbox is exactly the same
    // asymmetric-tie-breaking bug that caused Task 8's individual-rotate
    // drift, just at the group level -- halfSnap's consistent direction is
    // what makes the pivot itself repeat identically turn after turn.
    const pivot = {
      x: minX + halfSnap(maxX - minX, grid),
      y: minY + halfSnap(maxY - minY, grid),
    };

    const rotateItems = comps.map((c) => ({
      id: c.id,
      bounds: compBounds.get(c.id)!,
      rot: c.rot ?? 0,
    }));
    const { items: rotated, correction } = groupRotate(rotateItems, pivot, grid);
    const addCorrection = (p: Vec2) => ({ x: p.x + correction.x, y: p.y + correction.y });
    const components = rotated.map((r) => ({ ...r, pos: addCorrection(r.pos) }));
    const junctions = juncs.map((j) => ({
      id: j.id,
      pos: addCorrection(rotatePointSnapped(j.pos, pivot, grid)),
    }));
    const wires = selWires.map((w) => ({
      id: w.id,
      points: w.points.map((p) => addCorrection(rotatePointAround(p, pivot))),
      ...(w.a.kind === 'free'
        ? { a: { kind: 'free' as const, pos: addCorrection(rotatePointAround(w.a.pos, pivot)) } }
        : {}),
      ...(w.b.kind === 'free'
        ? { b: { kind: 'free' as const, pos: addCorrection(rotatePointAround(w.b.pos, pivot)) } }
        : {}),
    }));
    st.applyGroupRotate({ components, junctions, wires });
  };

  // Align/Distribute toolbar: applies a caller-resolved per-component delta
  // map (wireGeom's alignDeltas/distributeDeltas) to component positions and
  // stretches every touched wire's bends. Unlike Shift+R's rigid group
  // rotate, different components can move by different deltas here, so a
  // wire between two selected (and possibly differently-moved) components
  // has each of its ends stretched independently -- two sequential
  // single-end stretchWirePoints calls rather than one rigid-delta call.
  const applyGroupTranslate = (deltas: Map<string, Vec2>) => {
    if (deltas.size === 0) return;
    const st = store.getState();
    const circuit = st.activeCircuit();
    const components = circuit.components
      .filter((c) => deltas.has(c.id))
      .map((c) => {
        const d = deltas.get(c.id)!;
        return { id: c.id, pos: { x: c.pos.x + d.x, y: c.pos.y + d.y } };
      });
    const wires: { id: string; points: Vec2[] }[] = [];
    for (const w of circuit.wires) {
      const deltaFor = (end: WireEnd) =>
        end.kind === 'pin' ? deltas.get(end.component) : undefined;
      const da = deltaFor(w.a);
      const db = deltaFor(w.b);
      if (!da && !db) continue;
      const aOld = resolveWireEnd(w.a);
      const bOld = resolveWireEnd(w.b);
      if (!aOld || !bOld) continue;
      let points = w.points;
      if (da) points = stretchWirePoints(points, aOld, bOld, true, false, da);
      const aNew = da ? { x: aOld.x + da.x, y: aOld.y + da.y } : aOld;
      if (db) points = stretchWirePoints(points, aNew, bOld, false, true, db);
      wires.push({ id: w.id, points });
    }
    st.applyGroupMove({ components, wires });
  };

  const componentBounds = (sel: Set<string>) => {
    const st = store.getState();
    const theme = themeRef.current!;
    const circuit = st.activeCircuit();
    return circuit.components
      .filter((c) => sel.has(c.id))
      .map((c) => {
        const def = c.defId ? st.chipLib.get(c.defId) : undefined;
        return { id: c.id, bounds: symbolBounds(c, theme, def).bounds };
      });
  };

  const applyAlignFromSelection = (sel: Set<string>, mode: AlignMode) => {
    const theme = themeRef.current!;
    applyGroupTranslate(alignDeltas(componentBounds(sel), mode, theme.gridSchematic));
  };

  const applyDistributeFromSelection = (sel: Set<string>, axis: DistributeAxis) => {
    const theme = themeRef.current!;
    applyGroupTranslate(distributeDeltas(componentBounds(sel), axis, theme.gridSchematic));
  };

  const applyPackFromSelection = (sel: Set<string>, axis: DistributeAxis) => {
    const theme = themeRef.current!;
    applyGroupTranslate(packDeltas(componentBounds(sel), axis, theme.gridSchematic));
  };

  const tidyWiring = (sel: Set<string>) => {
    if (tidyingRef.current) return;
    const theme = themeRef.current!;
    const st = store.getState();
    const components = st.activeCircuit().components.map((c) => {
      const def = c.defId ? st.chipLib.get(c.defId) : undefined;
      const { bounds, pins } = symbolBounds(c, theme, def);
      const dirs = new Map(resolveComponentPins(c, def).map((p) => [p.name, p.dir]));
      const routable = new Map<string, RoutablePin>();
      for (const [name, pos] of pins) {
        const dir = dirs.get(name);
        if (dir) routable.set(name, { pos, dir });
      }
      return { id: c.id, bounds, pins: routable };
    });
    const basis = st.tidyBasis();
    const run = routeInBackground({
      components,
      wires: basis.wires,
      junctions: basis.junctions,
      grid: theme.gridSchematic,
      ...(sel.size > 0 ? { only: sel } : {}),
    });
    tidyingRef.current = run;
    setTidying(run);
    const settle = () => {
      if (tidyingRef.current !== run) return;
      tidyingRef.current = null;
      setTidying(null);
    };
    const editLocked = () => {
      const lesson = useLessonEditorStore.getState();
      return (
        viewOnlyRef.current ||
        playLockRef.current ||
        store.getState().mode === 'bubble' ||
        (lesson.draft !== null && !lesson.playing)
      );
    };
    const lockedAtStart = editLocked();
    run.result.then(
      (result) => {
        if (tidyingRef.current !== run) return;
        settle();
        if (!result) return;
        const outcome =
          !lockedAtStart && editLocked() ? 'stale' : store.getState().applyTidy(basis, result);
        if (outcome === 'stale') announce('Board changed, Tidy wiring cancelled.');
        // Rerouted wires get new ids, so an open wire-colour popup would edit nothing.
        if (outcome === 'applied') setStyleEdit(null);
      },
      (err: unknown) => {
        settle();
        throw err;
      },
    );
  };

  const cancelTidy = () => {
    tidyingRef.current?.cancel();
    tidyingRef.current = null;
    setTidying(null);
  };

  // Two-finger pinch: zoom about the midpoint and pan with it, the touch
  // equivalent of the wheel handler's Ctrl+wheel and Shift+wheel. Two fingers
  // are never an editing gesture, so this runs ahead of every other branch.
  const beginPinch = (dist: number, cx: number, cy: number) => {
    pinchRef.current = { dist, mid: { x: cx, y: cy }, vp: viewportRef.current };
  };

  const updatePinch = (now: Extract<Intent, { kind: 'pinch' }>) => {
    const start = pinchRef.current;
    if (!start || start.dist === 0) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dist = now.dist;
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, start.vp.zoom * (dist / start.dist)));
    const rect = canvas.getBoundingClientRect();
    // The world point under the gesture's starting midpoint stays under the
    // current midpoint: that is both the zoom anchor and the pan.
    const anchor = screenToWorld(start.vp, {
      x: start.mid.x - rect.left,
      y: start.mid.y - rect.top,
    });
    const mid = { x: now.cx - rect.left, y: now.cy - rect.top };
    setViewport({ panX: anchor.x - mid.x / zoom, panY: anchor.y - mid.y / zoom, zoom });
  };

  // Long press = the precise/alternate variant of a tap. Its one job today is
  // the parameter overlay, which the mouse reaches by double-clicking.
  const onLongPress = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const world = screenToWorld(viewportRef.current, {
      x: clientX - rect.left,
      y: clientY - rect.top,
    });
    const c = topComponentAt(world);
    const locked: BlockedReason | null = playLockRef.current
      ? 'lesson-play'
      : lessonLockRef.current
        ? 'lesson-edit'
        : viewOnlyRef.current
          ? 'view-only'
          : mode === 'bubble'
            ? 'bubble-edit'
            : null;
    if (locked) {
      // A hold on empty board is only a pan that paused, not a refused edit.
      if (c) reportBlocked(locked, [c.id]);
      return;
    }
    if (c) store.getState().setSelection(new Set([c.id]));
    openParamsAt(clientX, clientY, false);
  };

  /** How much bigger a hit target is than its drawn glyph. Presentation
   *  enlarges everything for a TV; a finger needs a 44px target whatever the
   *  glyph measures. The two multiply. */
  /** Multiplier the nearest-pin helpers apply to LOOSE_HIT_RADIUS. A hit
   *  budget belongs to the input device and the screen, never to the drawing,
   *  so it is a fixed number of SCREEN pixels converted to world units here.
   *  Without the zoom term the touch budget was 44 world units -- five and a
   *  half grid squares -- at every zoom, so a press well beside a pin still
   *  wired to it, and zooming in only made the swallowed area larger. */
  const hitScale = (t: { presentation: boolean }): number => {
    const px = loosePinRadius(coarseRef.current) * (t.presentation ? 1.4 : 1);
    return px / LOOSE_HIT_RADIUS / Math.max(viewportRef.current.zoom, 0.01);
  };

  // One click, one part. Placement used to stay armed after every drop, so a
  // single click was really "place, and now you are holding another one",
  // which then needed Esc to put down. Continuous placement is now opt-in:
  // Ctrl+click with the ghost up (desktop), or a long press on the palette
  // item (touch), which latches `repeat`.
  const endPlacement = (e: { ctrlKey?: boolean; metaKey?: boolean }) => {
    const st = store.getState();
    const t = st.tool;
    if (t.kind !== 'place') return;
    if (t.repeat) return;
    if (e.ctrlKey || e.metaKey) {
      st.setTool({ ...t, repeat: true });
      return;
    }
    st.setTool({ kind: 'select' });
  };

  /** Press a momentary button under the cursor; true when one was pressed. */
  const tryButtonPress = (e: React.PointerEvent): boolean => {
    if (!powered || e.button !== 0) return false;
    const world = toWorld(e);
    const st = store.getState();
    const circuit = st.activeCircuit();
    const hit = circuit.components.find((c) => c.kind === 'button' && buttonHit(c, world));
    if (!hit) return false;
    const group =
      st.selection.has(hit.id) && st.selection.size > 1
        ? circuit.components.filter((c) => c.kind === 'button' && st.selection.has(c.id))
        : [hit];
    for (const c of group) {
      st.setButtonHeld(c.id, true, prefix);
      heldButtonsRef.current.add(c.id);
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    return true;
  };

  // Mirrors smartConnectRef into render state. A pending proposal has to be
  // visible as chrome, not only as ghost wires on the canvas: the wheel that
  // cycles the pairing and the Enter that accepts it are both unreachable
  // from a touchscreen.
  const setSmartConnect = (next: SmartConnectState | null) => {
    smartConnectRef.current = next;
    setConnectPairs(next ? next.pairs.length : 0);
  };

  const cycleSmartConnect = (delta: 1 | -1) => {
    const sc = smartConnectRef.current;
    if (!sc) return;
    sc.rotation += delta;
    sc.pairs = computeSmartConnect(sc.targetId, sc.rotation);
    setConnectPairs(sc.pairs.length);
    drawRef.current();
  };

  const commitSmartConnect = () => {
    const sc = smartConnectRef.current;
    if (!sc) return;
    setSmartConnect(null);
    store.getState().addWires(
      sc.pairs.map(({ source, target }) => ({
        a: { kind: 'pin', component: source.componentId, pin: source.pinName },
        b: { kind: 'pin', component: target.componentId, pin: target.pinName },
      })),
    );
    drawRef.current();
  };

  // Smart connect from the selection alone, with no hovered target: the path
  // `F` takes when the pointer is over empty canvas, and the only one a finger
  // can reach, since a finger cannot hover. Proposing is all it does -- the
  // proposal is committed by tapping the board or pressing Enter, exactly as
  // the key-driven one is.
  const proposeSmartConnect = () => {
    const s = store.getState();
    if (s.selection.size < 2) return;
    const pairs = computeSmartConnect(undefined, 0);
    if (pairs.length === 0) {
      store.setState({ error: smartConnectFailureReason(undefined, s.selection) });
      return;
    }
    setSmartConnect({ targetId: undefined, rotation: 0, pairs });
    drawRef.current();
  };

  // Picking any other tool abandons a half-drawn wire. It used to survive the
  // switch, leaving a ghost and a pin marker that only Esc cleared, and a
  // phone has no Esc.
  useEffect(() => {
    if (wiringRef.current && wiringToolRef.current !== tool.kind) discardWire();
  }, [tool.kind]);

  /** Throw away the wire being drawn, bends and all. Distinct from Esc, which
   *  finishes it as a free end: a control labelled Cancel must not leave a
   *  wire behind. The tool stays armed, since cancelling one wire is usually
   *  the prelude to drawing a better one. */
  const discardWire = () => {
    setWiringStart(null);
    wireBendsRef.current = [];
    setHoverPin(undefined);
    drawRef.current();
  };

  // Back on a phone throws the wire away, like the toolbar's Cancel.
  useBackLayer(coarse && wiring ? discardWire : null);
  // And closes a param editor unsaved, as Esc does.
  useBackLayer(coarse && paramEdit ? () => cancelParamEdit() : null);
  useBackLayer(coarse && styleEdit ? () => setStyleEdit(null) : null);
  useBackLayer(coarse && clockEdit ? () => setClockEdit(null) : null);
  useBackLayer(coarse && patternEdit ? () => setPatternEdit(null) : null);
  useBackLayer(coarse && renaming ? () => setRenaming(null) : null);

  /** Abandon whatever gesture is half-finished: a wire being drawn, a lasso,
   *  a cut, a suggestion, a duplicate ghost. Shared by Esc and by a press
   *  outside the canvas, which is the only way to reach it on a touchscreen. */
  const cancelPending = () => {
    const s = store.getState();

    // P1.6: Esc is the only way to end a wire as a free end -- an
    // empty-grid click during drawing now adds a bend and continues
    // instead. If any bends were placed, commit up to the last one as a
    // free-ended wire; with none yet, there's nothing to commit (matches
    // the old cancel-only behavior).
    const from = wiringRef.current;
    const bends = wireBendsRef.current;
    if (from && bends.length > 0) {
      const last = bends[bends.length - 1]!;
      if (isOnWireStart(from)) {
        // B4: the start may still need its own junction resolution, so
        // this goes through wireFromStart too, with the far end forced
        // free (matching the non-onWire branch's Esc behavior exactly --
        // no hit-test on `last`, always a plain free end).
        s.wireFromStart(
          from.worldPos,
          { kind: 'free', pos: last },
          themeRef.current?.gridSchematic ?? 1,
          resolveWireEnd,
          bends.slice(0, -1),
        );
      } else {
        const a: WireEnd = isFreeStart(from)
          ? { kind: 'free', pos: from.worldPos }
          : { kind: 'pin', component: from.componentId, pin: from.pinName };
        s.addWire(a, { kind: 'free', pos: last }, bends.slice(0, -1));
      }
    }
    setWiringStart(null);
    wireBendsRef.current = [];
    lassoRef.current = null;
    cutRef.current = null;
    setSmartConnect(null);
    duplicateRef.current = null;
    ghostRef.current.cancel();
    setHoverPin(undefined);
    s.setTool({ kind: 'select' });
    s.setSelection(new Set());
  };

  // Powering on abandons anything half-drawn. The tool reset in powerOn stops
  // a NEW wire starting; this clears one that was already in flight, whose
  // ghost otherwise hung over a board that could no longer accept it.
  useEffect(() => {
    // Deliberately keyed on `powered` alone: cancelPending is rebuilt every
    // render, and depending on it would abandon a wire on any render at all.
    if (powered) cancelPending();
  }, [powered]);

  const onPointerDown = (e: React.PointerEvent) => {
    keepRenameFocusRef.current = false;
    grabPressRef.current = null;
    leaveCycleBeyond(e, e.pointerType === 'touch' ? TAP_CYCLE_SLOP_PX : CLICK_SLOP_PX);
    store.getState().clearTransientError();
    // A press elsewhere on the canvas is done picking, as with any popover.
    if (styleEditRef.current) commitStyleEdit();
    suppressClickRef.current = false;
    if (e.pointerType === 'touch') {
      reduceGesture(gestureRef.current, {
        kind: 'down',
        point: { id: e.pointerId, x: e.clientX, y: e.clientY },
        t: e.timeStamp,
      });
      const pts = gestureRef.current.points;
      if (pts.length === 2) {
        panRef.current = null;
        lassoRef.current = null;
        // A second finger makes it a pinch: the first finger's drag is a preview
        // committed only on lift, so dropping it here cancels it.
        dragRef.current = null;
        wireDragRef.current = null;
        freeEndDragRef.current = null;
        busLabelDragRef.current = null;
        cutRef.current = null;
        holdRef.current = null;
        liftedRef.current = null;
        draw();
        window.clearTimeout(longPressTimer.current);
        const [a, b] = pts;
        if (a && b) beginPinch(Math.hypot(a.x - b.x, a.y - b.y), (a.x + b.x) / 2, (a.y + b.y) / 2);
        return;
      }
      // A hold lifts what is under the finger for a drag; one with nothing to
      // lift is the plain long press, the touch stand-in for Shift.
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = window.setTimeout(() => {
        const intent = reduceGesture(gestureRef.current, {
          kind: 'tick',
          t: e.timeStamp + LONG_PRESS_MS,
        });
        if (intent.kind !== 'longPress') return;
        if (liftHold()) {
          liftedRef.current = { x: intent.x, y: intent.y };
          draw();
        } else onLongPress(intent.x, intent.y);
      }, LONG_PRESS_MS);
    }
    if (e.button === 1) {
      // Middle-button drag pans in any tool mode.
      e.preventDefault();
      beginPan(e);
      return;
    }
    // View-only: no editing gesture below is reachable. Driving the board is
    // not editing, so a momentary button still presses (and a switch still
    // toggles, via onCanvasClick); anything else pans.
    if (viewOnlyRef.current || lessonLockRef.current || playLockRef.current) {
      if (!lessonLockRef.current && tryButtonPress(e)) return;
      if (e.button === 0) beginPan(e);
      return;
    }
    // Bubble-push mode: strict top-of-handler delegation -- every editing
    // gesture below is locked out while the mode is active.
    if (mode === 'bubble') {
      onBubblePointerDown(e);
      return;
    }
    // The lasso tool: a marquee from wherever the press lands, over anything.
    // Placed above the touch-pan rule because it is the answer to the question
    // that rule creates -- with a bare drag reserved for panning, a finger has
    // no other way to select several things at once.
    if (e.button === 0 && store.getState().tool.kind === 'lasso') {
      window.clearTimeout(longPressTimer.current);
      const st = store.getState();
      const world = toWorld(e);
      if (!e.ctrlKey) st.setSelection(new Set());
      lassoRef.current = {
        start: world,
        current: world,
        base: e.ctrlKey ? new Set(st.selection) : new Set(),
        path: lassoFreehandRef.current ? [world] : [],
      };
      (e.target as Element).setPointerCapture(e.pointerId);
      return;
    }
    // The touch grammar's one rule: a bare finger drag ALWAYS pans, and moving
    // takes a hold first (liftHold), so a selected group cannot swallow a pan.
    // ...but a pending ghost outranks it. Every bare touch press pans, so a
    // duplicate raised from the action bar could never be put down: the press
    // that resolves a proposal is not a navigation gesture. The resolution
    // paths below recompute against this exact drop point, which is what makes
    // "tap where it should go" work without a hover to aim with.
    if (
      e.pointerType === 'touch' &&
      store.getState().tool.kind === 'select' &&
      !smartConnectRef.current &&
      !duplicateRef.current
    ) {
      if (tryButtonPress(e)) return;
      holdRef.current = { pointerId: e.pointerId, target: e.target as Element, world: toWorld(e) };
      beginPan(e);
      return;
    }
    // Momentary button press-and-hold: takes precedence over the normal
    // select/lasso path so a button's circle is always pressable while
    // powered, even under the select tool. Pressing a button that's part of
    // a multi-item selection (2+) drives every selected button together.
    if (powered && e.button === 0) {
      const world = toWorld(e);
      const st = store.getState();
      const circuit = st.activeCircuit();
      const hit = circuit.components.find((c) => c.kind === 'button' && buttonHit(c, world));
      if (hit) {
        const group =
          st.selection.has(hit.id) && st.selection.size > 1
            ? circuit.components.filter((c) => c.kind === 'button' && st.selection.has(c.id))
            : [hit];
        for (const c of group) {
          st.setButtonHeld(c.id, true, prefix);
          heldButtonsRef.current.add(c.id);
        }
        // No explicit draw() here: setButtonHeld already bumps `rev`, which
        // the redraw effect below picks up -- a synchronous draw() on top of
        // that doubles the repaint cost per tap and is what made rapid
        // tapping feel buffered/delayed.
        (e.target as Element).setPointerCapture(e.pointerId);
        return;
      }
    }
    if (smartConnectRef.current) {
      // Any click commits the smart-connect preview (Enter does the same).
      commitSmartConnect();
      return;
    }
    const dup = duplicateRef.current;
    if (dup) {
      // Any click commits the duplicate ghost (Enter does the same). Item 1:
      // Shift+D's stamp mode keeps the ghost live after the commit; Ctrl+V
      // stays single-shot. Item 2 Bug B: a lone duplicated/pasted component
      // dropped on a wire splices in (as a fresh component -- duplicates
      // always mint new ids), same as a fresh palette placement or a drag.
      const dropWorld = toWorld(e);
      // Recompute against this exact drop position (the click's own pointer
      // event carries no prior onPointerMove) rather than trusting whatever
      // the last move happened to leave.
      dup.offset = computeDupOffset(dup.base, dropWorld, themeRef.current!.gridSchematic);
      let spliced = false;
      if (dup.base.components.length === 1 && dup.base.junctions.length === 0) {
        const base = dup.base.components[0]!;
        const spec = base.kind !== 'chip' ? splicePins(base.kind, base.params ?? {}) : undefined;
        if (spec) {
          const hit = detectSplice(
            dropWorld,
            {
              kind: base.kind,
              ...(base.params ? { params: base.params } : {}),
              ...(base.rot ? { rot: base.rot } : {}),
              ...(base.mirror ? { mirror: base.mirror } : {}),
            },
            { altKey: e.altKey },
          );
          if (hit) {
            commitSplice(
              hit,
              spec,
              base.kind,
              base.params,
              base.rot ?? 0,
              base.mirror,
              undefined,
              base.label,
            );
            spliced = true;
          }
        }
      }
      if (!spliced) store.getState().commitDuplicate(dup.base, dup.offset);
      // Same rule as a palette placement: one drop unless Ctrl says keep
      // going. `stamp` no longer means "repeat forever" on its own.
      if (!(dup.stamp && (e.ctrlKey || e.metaKey))) duplicateRef.current = null;
      draw();
      return;
    }
    const world = toWorld(e);
    const st = store.getState();
    const theme = themeRef.current!;
    const grid = theme.gridSchematic;

    if (tool.kind === 'place') {
      // Placing into a running sim would edit the board out from under it.
      if (powered) return refuseTool('powered-place');
      // Insert-on-wire: dropping a 1-in/1-out primitive onto a wire splices it
      // in (Alt suppresses). Multi-pin/chip placements never auto-splice.
      // `rot: 'auto'` picks the nearest cardinal direction along the wire's
      // resolved flow; electrical wiring is correct regardless of rotation.
      const hit = detectSplice(
        world,
        {
          kind: tool.componentKind,
          ...(tool.params ? { params: tool.params } : {}),
          rot: ghostPoseRef.current.rot,
          mirror: ghostPoseRef.current.mirror,
        },
        { altKey: e.altKey },
      );
      if (hit) {
        const spec = splicePins(tool.componentKind, tool.params ?? {})!;
        commitSplice(
          hit,
          spec,
          tool.componentKind,
          tool.params,
          'auto',
          ghostPoseRef.current.mirror,
        );
        endPlacement(e);
        return;
      }
      const placedId = st.place(
        tool.componentKind,
        e.pointerType === 'touch' ? originCentredOn(world, tool) : world,
        grid,
        tool.params,
        ghostPoseRef.current,
        tool.defId,
        componentPins,
        groupForDropAt(world),
      );
      endPlacement(e);
      // A net label without a name joins nothing, so naming it is the next step.
      const placed = placedId
        ? store
            .getState()
            .activeCircuit()
            .components.find((c) => c.id === placedId)
        : undefined;
      if (placed?.kind === 'netlabel') {
        // The press placed it; held on, its long press would reopen the field over the name.
        window.clearTimeout(longPressTimer.current);
        keepRenameFocusRef.current = true;
        openRenameFor(placed);
      }
      return;
    }
    if (tool.kind === 'junction') {
      if (powered) return refuseTool('powered-wire');
      st.addJunction(world, grid, resolveWireEnd);
      return;
    }
    if (tool.kind === 'cut') {
      if (powered) return refuseTool('powered-wire');
      cutRef.current = { path: [world], flagged: new Set() };
      (e.target as Element).setPointerCapture(e.pointerId);
      return;
    }
    const circuit = st.activeCircuit();
    const targets = collectPinTargets(circuit.components, circuit.wires, theme, st.chipLib);
    const from = wiringRef.current;
    // Output pins are always free, so without this a wire or part under one
    // could never be clicked into a selection cycle.
    const backOnStart =
      !!from &&
      tool.kind === 'select' &&
      e.pointerType !== 'touch' &&
      wireBendsRef.current.length === 0 &&
      tapsWireStart(from, targets, world, grid, hitScale(theme));
    const screen = { x: e.clientX, y: e.clientY };
    const cycling =
      backOnStart || continuesCycle(clickCycleRef.current, screen, CLICK_SLOP_PX, st.selection);
    if (from && (e.ctrlKey || backOnStart)) {
      // Ctrl held means "toggle selection," unambiguously (same precedent as
      // the pinHit guard below) -- a leftover pending wire must not swallow
      // the click into wire-completion logic. Discard it silently (like Esc
      // with no bends placed) and fall through to the normal hit-test/toggle
      // path instead of returning.
      setWiringStart(null);
      wireBendsRef.current = [];
      setHoverPin(undefined);
    } else if (
      from &&
      e.pointerType === 'touch' &&
      tapsWireStart(from, targets, world, grid, hitScale(theme))
    ) {
      // The touch stand-in for Esc with nothing placed: no wire is left behind.
      discardWire();
      return;
    } else if (from) {
      // A wire is pending (started from the Wire tool or a Select-mode pin
      // press): this click completes or drops it, whatever the tool.
      let end =
        isFreeStart(from) || isOnWireStart(from)
          ? nearestFree(targets, world, hitScale(theme))
          : nearestCompatiblePin(targets, world, from, hitScale(theme), (t) =>
              labelExempt(circuit.components, circuit.wires, targets, from.componentId, t),
            );
      // A pin's loose (2x) snap radius otherwise makes any junction sitting
      // close to it practically unreachable -- whichever is actually nearer
      // the cursor wins; a closer junction defers to the junction-connect
      // path below (falls through as if the pin click had missed).
      if (end) {
        const j = junctionAt(world);
        if (j) {
          const jDist = Math.hypot(j.pos.x - world.x, j.pos.y - world.y);
          const pinDist = Math.hypot(end.worldPos.x - world.x, end.worldPos.y - world.y);
          if (jDist < pinDist) end = undefined;
        }
      }
      if (isOnWireStart(from)) {
        // B4: the START was recorded sitting on an existing wire's body/
        // junction -- resolve (or re-resolve, if the board moved since
        // pointer-down) that connection in the same commit as the far end,
        // via wireFromStart (symmetric with connectToJunction, which already
        // does this for the END).
        const bSpec: WireEnd | { pos: Vec2 } = end
          ? { kind: 'pin', component: end.componentId, pin: end.pinName }
          : { pos: world };
        const result = st.wireFromStart(
          from.worldPos,
          bSpec,
          grid,
          resolveWireEnd,
          wireBendsRef.current,
        );
        if (result === 'connected') {
          setWiringStart(null);
          wireBendsRef.current = [];
          setHoverPin(undefined);
          return;
        }
        // Rejected (e.g. a label conflict): leave the pending wire exactly as
        // it was, same as the plain-start path below -- don't plant a bend.
        if (result === 'rejected') return;
        // Same guard as the plain-start path below: a pin sits right at the
        // click but was incompatible -- don't plant a bend on top of it.
        if (nearestAnyPin(targets, world, hitScale(theme))) return;
        // Neither a pin nor a wire/junction at the far end: P1.6 bend-add,
        // same as the plain free-start path below.
        const pos = { x: Math.round(world.x / grid) * grid, y: Math.round(world.y / grid) * grid };
        wireBendsRef.current = [...wireBendsRef.current, pos];
        draw();
        return;
      }
      const a: WireEnd = isFreeStart(from)
        ? { kind: 'free', pos: from.worldPos }
        : { kind: 'pin', component: from.componentId, pin: from.pinName };
      if (end) {
        const added = st.addWire(
          a,
          { kind: 'pin', component: end.componentId, pin: end.pinName },
          wireBendsRef.current,
        );
        // Rejected (e.g. an In/Out label direction conflict): leave the
        // pending wire armed, exactly as if this click never landed, instead
        // of dropping a wire that only *looks* uncommitted.
        if (!added) return;
        setWiringStart(null);
        wireBendsRef.current = [];
        setHoverPin(undefined);
        return;
      }
      // Wire-body hit-test runs before the incompatible-pin guard below, so a
      // click near a pin but on a wire still hits the wire.
      //
      // Dropping onto a wider bus wire's body from a known-width pin pulls off
      // a tap instead of a same-width junction (only when `from` started at a
      // real pin -- a free-start has no width to size the tap's range from).
      if (!isFreeStart(from)) {
        const tapResult = st.connectToTap(
          a,
          world,
          grid,
          resolveWireEnd,
          from.width,
          wireBendsRef.current,
        );
        if (tapResult === 'connected') {
          setWiringStart(null);
          wireBendsRef.current = [];
          setHoverPin(undefined);
          return;
        }
        // Rejected (e.g. an In/Out label direction conflict on the tapped
        // net): leave the pending wire exactly as it was, no bend planted.
        if (tapResult === 'rejected') return;
      }
      // No pin/tap match: dropping onto an existing wire's body joins at a
      // real junction (splitting that wire) instead of a dangling free end.
      const junctionResult = st.connectToJunction(
        a,
        world,
        grid,
        resolveWireEnd,
        wireBendsRef.current,
      );
      if (junctionResult === 'connected') {
        setWiringStart(null);
        wireBendsRef.current = [];
        setHoverPin(undefined);
        return;
      }
      // Rejected (a wire body sat right there, but joining it is illegal --
      // e.g. an In label's net reaching a gate output through that wire):
      // leave the pending wire exactly as it was, don't plant a bend on top
      // of the rejected wire.
      if (junctionResult === 'rejected') return;
      // A pin sits right where the click landed but wasn't offered as `end`
      // and no wire body caught it either (incompatible width/direction --
      // e.g. an In label's own output pin clicked against a gate output, both
      // `dir: 'out'`) -- treat this as a miss on that pin, not an empty
      // click, so it doesn't fall through to P1.6's bend-add and silently
      // plant a bend on top of the rejected pin.
      if (nearestAnyPin(targets, world, hitScale(theme))) return;
      // P1.6: empty-grid click adds a bend and keeps drawing from there,
      // instead of ending the wire with a free end -- only Esc does that now.
      const pos = { x: Math.round(world.x / grid) * grid, y: Math.round(world.y / grid) * grid };
      wireBendsRef.current = [...wireBendsRef.current, pos];
      draw();
      return;
    }
    if (tool.kind === 'wire') {
      // Belt and braces with the tool reset in powerOn: a wire started while
      // the sim owns the board could never commit, and would strand a ghost
      // that only Esc clears, which a phone has not got.
      if (powered) return refuseTool('powered-wire');
      const pin = nearestFree(targets, world, hitScale(theme));
      if (pin) {
        setWiringStart(pin);
      } else {
        // B4: starting a wire on top of an existing wire/junction must
        // connect, same as ending on one already does -- record the
        // hit-tested snapped point now (so the ghost previews from exactly
        // on the wire) but don't mutate the board until commit (wireFromStart
        // at completion), so Esc still leaves no trace.
        const j = junctionAt(world);
        const wh = j ? undefined : wireAt(world);
        if (j) {
          setWiringStart({ kind: 'onWire', worldPos: j.pos });
        } else if (wh) {
          const pts = computeRoutes().get(wh.wire.id);
          const snapped = pts ? projectOntoSegment(world, pts[wh.seg]!, pts[wh.seg + 1]!) : world;
          setWiringStart({ kind: 'onWire', worldPos: snapped });
        } else {
          setWiringStart({
            kind: 'freeStart',
            worldPos: {
              x: Math.round(world.x / grid) * grid,
              y: Math.round(world.y / grid) * grid,
            },
          });
        }
      }
      wireBendsRef.current = [];
      return;
    }

    // select: a free pin's fat target starts a wire (KiCad model); the
    // component body still selects/drags. Ctrl held means "toggle selection,"
    // unambiguously -- skip the pin check entirely so Ctrl+click never starts
    // a wire even when it lands within a nearby pin's (larger) loose radius
    // (P1.1: this pin check ran unconditionally before the ctrl-toggle branch
    // below, so Ctrl+click near a pin -- most of a compact gate's body --
    // never reached it).
    // A pin's touch target is larger than a switch's whole body, so while the
    // sim owns the board this path turned "tap the switch to drive it" into
    // "start a wire from its output" -- a wire that could never commit.
    let pinHit =
      e.ctrlKey || powered || cycling || pressIsOnDot(world)
        ? undefined
        : nearestFree(targets, world, hitScale(theme), MIN_HIT_RADIUS);
    // A bare marker's whole 2G body sits inside its pins' loose radius, so a
    // pin press here would make the marker impossible to grab -- fall through
    // to the body drag instead, UNLESS the click lands within a tight radius
    // of the pin's exact point, which still starts a wire (the wire tool / W
    // always wire marker pins regardless). Probe/busdisplay tags share the
    // same small-body geometry and the same treatment.
    if (pinHit) {
      const pc = circuit.components.find((c) => c.id === pinHit!.componentId);
      if (pc && (isBareMarker(pc) || pc.kind === 'probe' || pc.kind === 'busdisplay')) {
        const tightRadius = WIRE_BODY_HIT_RADIUS / viewportRef.current.zoom;
        const d = Math.hypot(pinHit.worldPos.x - world.x, pinHit.worldPos.y - world.y);
        if (d > tightRadius) pinHit = undefined;
      }
    }
    // A junction sitting close to a pin (a common layout right after placing
    // one) is otherwise permanently unpickable once dropped there -- the
    // pin's own loose radius always wins first, so a junction closer to the
    // cursor than the pin gets first refusal instead (falls through to the
    // node hit-test below, same as any other junction pick-up).
    if (pinHit) {
      const j = junctionAt(world);
      if (j) {
        const jDist = Math.hypot(j.pos.x - world.x, j.pos.y - world.y);
        const pinDist = Math.hypot(pinHit.worldPos.x - world.x, pinHit.worldPos.y - world.y);
        if (jDist < pinDist) pinHit = undefined;
      }
    }
    if (pinHit) {
      setWiringStart(pinHit);
      wireBendsRef.current = [];
      setHoverPin(pinHit.worldPos);
      return;
    }
    if (grabAt(world, e.pointerId, e.target as Element, e) !== 'none') {
      if (!e.ctrlKey) grabPressRef.current = screen;
      return;
    }
    // Empty canvas: a drag lasso-selects (decision-8), Shift+drag pans, the
    // trackpad's binding with no middle button (P2.4).
    if (e.shiftKey) {
      beginPan(e);
      return;
    }
    if (!e.ctrlKey) st.setSelection(new Set());
    lassoRef.current = {
      start: world,
      current: world,
      base: e.ctrlKey ? new Set(st.selection) : new Set(),
      path: lassoFreehandRef.current ? [world] : [],
    };
    (e.target as Element).setPointerCapture(e.pointerId);
  };

  /** A touch hold under the select tool picks up what the finger is on, ends
   *  the pan it started as, and says so by a buzz and the selection box.
   *  Powered lifts too: a move keeps the topology, as on desktop. */
  const liftHold = (): boolean => {
    const hold = holdRef.current;
    if (
      !hold ||
      store.getState().tool.kind !== 'select' ||
      wiringRef.current ||
      smartConnectRef.current ||
      duplicateRef.current
    )
      return false;
    if (
      grabAt(hold.world, hold.pointerId, hold.target, { ctrlKey: false, altKey: false }) === 'none'
    )
      return false;
    // Undo the pan's sub-slop drift, or the drag starts off the finger.
    const pan = panRef.current;
    if (pan) setViewport({ ...viewportRef.current, panX: pan.startPan.x, panY: pan.startPan.y });
    panRef.current = null;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function')
      navigator.vibrate(LIFT_BUZZ_MS);
    draw();
    return true;
  };

  /**
   * Selects what sits at `world` and arms its drag: a part, bend, junction,
   * free end, bus label or wire segment, else a group's border or name. The
   * mouse press and the touch lift share it so both pick the same thing.
   */
  const grabAt = (
    world: Vec2,
    pointerId: number,
    target: Element,
    keys: { ctrlKey: boolean; altKey: boolean },
  ): 'grabbed' | 'none' => {
    const st = store.getState();
    // B3a and nearest-wins live in candidatesAt/rankHandles. A selected
    // candidate keeps the press, so a selected wire under a body stays
    // grabbable; Ctrl toggles what a fresh press would pick.
    const cands = candidatesAt(world);
    const hitId =
      (keys.ctrlKey ? undefined : keptCandidate(cands.ids, st.selection)) ?? cands.ids[0];
    if (hitId) {
      if (keys.ctrlKey) {
        // Ctrl+click toggles membership without starting a drag (decision-8).
        // No drag begins here, so unlike every other selection path this one
        // never lands in onPointerUp's dx=0/dy=0 `else draw()` fallback --
        // setSelection() doesn't bump `rev`, and the canvas redraw effect
        // only watches [rev, hoverPin, viewport, tool, powered, activeTabId],
        // so the toggle would otherwise stay invisible until some unrelated
        // later interaction happened to trigger a draw (e.g. a lasso release,
        // which always calls draw() -- the "needs a second click outside"
        // symptom this was reported as).
        const next = new Set(st.selection);
        if (next.has(hitId)) next.delete(hitId);
        else next.add(hitId);
        st.setSelection(next);
        draw();
        return 'grabbed';
      }
      const sel = st.selection.has(hitId) ? st.selection : new Set([hitId]);
      st.setSelection(sel);
      const handle = cands.components.some((c) => c.id === hitId)
        ? undefined
        : cands.handles.find((h) => h.id === hitId);
      if (!handle) {
        dragRef.current = { ids: sel, last: world, dx: 0, dy: 0, detach: keys.altKey };
        target.setPointerCapture(pointerId);
      } else if (handle.kind === 'corner') {
        beginCornerDrag(handle.wire, handle.idx, handle.displayPts);
        target.setPointerCapture(pointerId);
      } else if (handle.kind === 'junction') {
        // Junctions aren't components; reuse the drag machinery (moveSelection
        // already translates selected junction positions too). Detach doesn't
        // apply -- a dragged junction just moves, wires follow it live.
        dragRef.current = { ids: sel, last: world, dx: 0, dy: 0, detach: false };
        target.setPointerCapture(pointerId);
      } else if (handle.kind === 'freeEnd') {
        // Dragging a wire end is the one wiring gesture still reachable while
        // powered, and releasing it on a pin would re-attach the wire: a real
        // topology change, which used to drop power without warning. Refuse the
        // gesture instead, so wiring never powers the board off behind you.
        // Read now: a touch hold lifts from a timer, after a render that may predate power.
        if (st.powered) {
          reportBlocked('powered-wire', [handle.wire.id]);
          return 'grabbed';
        }
        const endPos = handle.wire[handle.end];
        freeEndDragRef.current = {
          wireId: handle.wire.id,
          end: handle.end,
          pos: endPos.kind === 'free' ? { ...endPos.pos } : { ...world },
          moved: false,
        };
        target.setPointerCapture(pointerId);
      } else if (handle.kind === 'busLabel') {
        busLabelDragRef.current = {
          wireId: handle.wire.id,
          t: handle.wire.busLabelT ?? 0.5,
          moved: false,
        };
        target.setPointerCapture(pointerId);
      } else if (handle.kind === 'segment') {
        beginWireDrag(handle.wire, handle.seg, world);
        target.setPointerCapture(pointerId);
      } else {
        // A dot has no segment to slide; it is selected for Delete only.
        draw();
      }
      return 'grabbed';
    }
    // Grabbing a group's border or its name takes the whole group: its own
    // components, its descendants', and the junctions the border encloses.
    // Tested after the components, so a part sitting on the border still wins.
    const gh = groupHandleHitAt(world);
    if (gh) {
      const members = groupMemberIds(st.activeCircuit(), gh.id, gh.rect);
      if (members.size > 0) {
        const sel = keys.ctrlKey ? new Set([...st.selection, ...members]) : members;
        st.setSelection(sel);
        dragRef.current = { ids: sel, last: world, dx: 0, dy: 0, detach: keys.altKey };
        target.setPointerCapture(pointerId);
        draw();
        return 'grabbed';
      }
    }
    return 'none';
  };

  const onPointerMove = (e: React.PointerEvent) => {
    // A finger slides within a tap; only a mouse leaving the spot ends a cycle here.
    if (e.pointerType !== 'touch') leaveCycleBeyond(e, CLICK_SLOP_PX);
    if (e.pointerType === 'touch') {
      const intent = reduceGesture(gestureRef.current, {
        kind: 'move',
        point: { id: e.pointerId, x: e.clientX, y: e.clientY },
        t: e.timeStamp,
      });
      if (intent.kind === 'pinch') {
        window.clearTimeout(longPressTimer.current);
        updatePinch(intent);
        return;
      }
      if (intent.kind === 'pan') window.clearTimeout(longPressTimer.current);
    }
    lastMouseWorldRef.current = toWorld(e);
    const pan = panRef.current;
    if (pan) {
      if (Math.hypot(e.clientX - pan.startClient.x, e.clientY - pan.startClient.y) > TAP_SLOP)
        panMovedRef.current = true;
      const vp = viewportRef.current;
      setViewport({
        panX: pan.startPan.x - (e.clientX - pan.startClient.x) / vp.zoom,
        panY: pan.startPan.y - (e.clientY - pan.startClient.y) / vp.zoom,
        zoom: vp.zoom,
      });
      return;
    }
    if (mode === 'bubble') {
      onBubblePointerMove(e);
      return;
    }
    const world = toWorld(e);
    const theme = themeRef.current!;
    const dup = duplicateRef.current;
    if (dup) {
      dup.offset = computeDupOffset(dup.base, world, theme.gridSchematic);
      draw();
      return;
    }
    const cut = cutRef.current;
    if (cut) {
      cut.path.push(world);
      const st = store.getState();
      cut.flagged = wiresCrossedBy(
        cut.path,
        st.activeCircuit().wires.filter((w) => resolveWireEnd(w.a) && resolveWireEnd(w.b)),
        (end) => resolveWireEnd(end)!,
      );
      draw();
      return;
    }
    const lasso = lassoRef.current;
    if (lasso) {
      lasso.current = world;
      if (lassoFreehandRef.current) lasso.path.push(world);
      draw();
      return;
    }
    const fd = freeEndDragRef.current;
    if (fd) {
      const grid = theme.gridSchematic;
      const pos = { x: Math.round(world.x / grid) * grid, y: Math.round(world.y / grid) * grid };
      fd.moved = fd.moved || pos.x !== fd.pos.x || pos.y !== fd.pos.y;
      fd.pos = pos;
      draw();
      return;
    }
    const bd = busLabelDragRef.current;
    if (bd) {
      // Resolved against the SAME routes the scene draws, so the label tracks
      // the visible path even where it detours around an obstacle.
      const pts = computeRoutes().get(bd.wireId);
      if (pts) {
        const t = tAlongPolyline(pts, world);
        bd.moved = bd.moved || Math.abs(t - bd.t) > 1e-6;
        bd.t = t;
        draw();
      }
      return;
    }
    const wd = wireDragRef.current;
    if (wd) {
      const grid = theme.gridSchematic;
      if (wd.mode === 'corner') {
        // M4.3: true KiCad corner drag -- the vertex follows the cursor on
        // both axes; endpoints are untouched, each adjacent leg re-elbows.
        const target = {
          x: Math.round(world.x / grid) * grid,
          y: Math.round(world.y / grid) * grid,
        };
        const full = dragCorner(wd.displayPts, wd.cornerIdx, target);
        wd.bends = full.slice(1, -1);
        const orig = wd.displayPts[wd.cornerIdx]!;
        wd.moved = wd.moved || target.x !== orig.x || target.y !== orig.y;
        draw();
        return;
      }
      // Segment drag slides perpendicular to itself only (KiCad); the
      // along-axis drag component is ignored.
      const primaryRaw = wd.axis === 'h' ? world.y - wd.startWorld.y : world.x - wd.startWorld.x;
      const primary = Math.round(primaryRaw / grid) * grid;
      const [o0, o1] = wd.orig;
      wd.bends[wd.bi0] =
        wd.axis === 'h' ? { x: o0.x, y: o0.y + primary } : { x: o0.x + primary, y: o0.y };
      wd.bends[wd.bi0 + 1] =
        wd.axis === 'h' ? { x: o1.x, y: o1.y + primary } : { x: o1.x + primary, y: o1.y };
      wd.bends.length = wd.origBends.length;
      for (let k = 0; k < wd.origBends.length; k++)
        if (k !== wd.bi0 && k !== wd.bi0 + 1) wd.bends[k] = wd.origBends[k]!;
      wd.moved = wd.moved || primary !== 0;
      draw();
      return;
    }
    const drag = dragRef.current;
    if (drag) {
      drag.dx += world.x - drag.last.x;
      drag.dy += world.y - drag.last.y;
      drag.last = world;
      draw();
      return;
    }
    if (tool.kind === 'place') {
      // Translucent ghost of the pending component follows the snapped cursor.
      const g = theme.gridSchematic;
      const pose = ghostPoseRef.current;
      ghostRef.current.update({
        id: '__ghost',
        kind: tool.componentKind,
        // Tag glyphs (probe/busdisplay) render label ?? id -- keep the
        // internal ghost id off the canvas.
        ...(tool.componentKind === 'probe' || tool.componentKind === 'busdisplay'
          ? { label: tool.componentKind }
          : {}),
        pos: { x: Math.round(world.x / g) * g, y: Math.round(world.y / g) * g },
        rot: pose.rot,
        mirror: pose.mirror,
        ...(tool.params ? { params: tool.params } : {}),
        // P0.6 (M4.2): the actual root cause of the ghost's ChipDef-resolve
        // throw -- a "My chips" ghost never carried `defId` at all (not a
        // chipLib-timing race), so `isChipInstance` was always true with no
        // def to resolve. `geometryInput`/`resolveComponentPins` now degrade
        // to a placeholder box regardless, but this restores the ghost's
        // actual pins/box whenever the def *is* resolvable.
        ...(tool.defId ? { defId: tool.defId } : {}),
      });
      draw();
      return;
    }
    if (tool.kind === 'wire' || wiringRef.current) {
      const st = store.getState();
      const circuit = st.activeCircuit();
      const targets = collectPinTargets(circuit.components, circuit.wires, theme, st.chipLib);
      const from = wiringRef.current;
      const snap = from
        ? isFreeStart(from) || isOnWireStart(from)
          ? nearestFree(targets, world, hitScale(theme))
          : nearestCompatiblePin(targets, world, from, hitScale(theme), (t) =>
              labelExempt(circuit.components, circuit.wires, targets, from.componentId, t),
            )
        : nearestFree(targets, world, hitScale(theme));
      // A free end lands on the grid, the way a placed bend already does, so
      // the ghost does not trail half a step off the route it will commit to.
      const g = theme.gridSchematic;
      setHoverPin(
        snap
          ? snap.worldPos
          : from
            ? { x: Math.round(world.x / g) * g, y: Math.round(world.y / g) * g }
            : undefined,
      );
      return;
    }
    if (tool.kind === 'select') {
      // Track the hovered item so Del/R/M can act on it without a selection.
      // The press's own candidate order, so hover and click never disagree.
      hoverItemRef.current = hoverPick(candidatesAt(world).ids, store.getState().selection) ?? null;
      // Hover is a ref, so nothing repaints on its own: the peer-label
      // highlight needs an explicit draw, but only when the hovered LABEL
      // actually changes -- redrawing on every mouse move would be a
      // per-frame full repaint for a highlight almost nobody is looking at.
      const hoveredLabelName = (() => {
        const id = hoverItemRef.current;
        if (!id) return null;
        const c = store
          .getState()
          .activeCircuit()
          .components.find((x) => x.id === id);
        return c?.kind === 'netlabel' ? (c.label ?? '').trim() || null : null;
      })();
      if (hoveredLabelName !== hoverLabelNameRef.current) {
        hoverLabelNameRef.current = hoveredLabelName;
        draw();
      }
      // Schematic wire hover -> waveform track highlight (panel open + powered).
      const st = store.getState();
      if (st.waveformOpen && st.powered && activeTab.kind === 'board') {
        const hitWire = wireAt(world)?.wire;
        let trackPath: string | null = null;
        const compiled = st.simCompiled();
        const read = hitWire && wireDisplayInfo(st.board, st.chipLib).get(hitWire.id)?.readPin;
        const net = read ? st.netOfPin(read.component, read.pin) : undefined;
        if (compiled && net !== undefined)
          trackPath = trackPathOfNet(st.board, compiled, net) ?? null;
        st.setHoverTrack(trackPath);
      }
    }
  };

  const onPointerUp = (e?: React.PointerEvent) => {
    if (e && e.pointerType === 'touch') {
      window.clearTimeout(longPressTimer.current);
      const lifted = liftedRef.current;
      holdRef.current = null;
      liftedRef.current = null;
      if (lifted) {
        suppressClickRef.current = true;
        draw();
        const point = gestureRef.current.points.find((p) => p.id === e.pointerId);
        // Held and let go in place: the long press it would have been. A cancel
        // only drops the lift.
        if (point && !point.moved) {
          dragRef.current = null;
          wireDragRef.current = null;
          freeEndDragRef.current = null;
          busLabelDragRef.current = null;
          if (e.type !== 'pointercancel') onLongPress(lifted.x, lifted.y);
        }
      }
      reduceGesture(gestureRef.current, { kind: 'up', id: e.pointerId, t: e.timeStamp });
      // One finger lifted: end the pinch rather than reinterpreting the
      // remaining finger's position as a drag from where the pinch started.
      if (gestureRef.current.points.length < 2) pinchRef.current = null;
      // A hover cue has no way to expire on touch: the finger lifts and no
      // further move ever arrives to move or clear it, so the pin ghost sat
      // there for good. A wire in flight falls back to ending at its last tap.
      setHoverPin(undefined);
    }
    panRef.current = null;
    if (heldButtonsRef.current.size > 0) {
      const st = store.getState();
      for (const id of heldButtonsRef.current) st.setButtonHeld(id, false, prefix);
      heldButtonsRef.current.clear();
      // setButtonHeld's rev bump drives the redraw effect; see the matching
      // note in onPointerDown.
      return;
    }
    if (mode === 'bubble') {
      onBubblePointerUp();
      return;
    }
    const cut = cutRef.current;
    if (cut) {
      cutRef.current = null;
      store.getState().deleteWires(cut.flagged);
      draw();
      return;
    }
    const lasso = lassoRef.current;
    if (lasso) {
      lassoRef.current = null;
      const ids =
        lasso.path.length > 2
          ? idsInPolygon(lasso.path)
          : idsInRect(rectFromPoints(lasso.start, lasso.current));
      const st = store.getState();
      st.setSelection(new Set([...lasso.base, ...ids]));
      // What you do with a selection is move it, and under the lasso tool that
      // drag would draw another marquee. A drag that drew one hands the tool
      // back; a tap that drew nothing keeps it armed, so a mis-tap does not
      // disarm it.
      const drew = lasso.start.x !== lasso.current.x || lasso.start.y !== lasso.current.y;
      if (drew && st.tool.kind === 'lasso') st.setTool({ kind: 'select' });
      draw();
      return;
    }
    const fd = freeEndDragRef.current;
    if (fd) {
      freeEndDragRef.current = null;
      if (fd.moved) {
        // Landing on a pin converts the end in place; junction/wire-body
        // landings materialize inside the store (same rules as drawing).
        const st = store.getState();
        const theme = themeRef.current!;
        const circuit = st.activeCircuit();
        const pin = nearestFree(
          collectPinTargets(circuit.components, circuit.wires, theme, st.chipLib),
          fd.pos,
          hitScale(theme),
        );
        st.moveFreeEnd(fd.wireId, fd.end, fd.pos, {
          grid: theme.gridSchematic,
          resolveEnd: resolveWireEnd,
          ...(pin ? { pinEnd: { kind: 'pin', component: pin.componentId, pin: pin.pinName } } : {}),
        });
      } else draw();
      return;
    }
    const bd = busLabelDragRef.current;
    if (bd) {
      busLabelDragRef.current = null;
      if (bd.moved) store.getState().setBusLabelT(bd.wireId, bd.t);
      else draw();
      return;
    }
    const wd = wireDragRef.current;
    if (wd) {
      wireDragRef.current = null;
      if (wd.moved) {
        // M4.3: normalize against the wire's real (fixed) endpoints on
        // commit for both modes -- drops a bend that ended up collinear/
        // coincident with a neighbor or an endpoint (e.g. a corner dragged
        // back onto a straight line).
        const [endA, endB]: [Vec2, Vec2] =
          wd.mode === 'corner'
            ? [wd.displayPts[0]!, wd.displayPts[wd.displayPts.length - 1]!]
            : [wd.pinA, wd.pinB];
        const normalized = normalizeBends([endA, ...wd.bends, endB]).slice(1, -1);
        store.getState().setWirePoints(wd.wireId, normalized);
      } else draw();
      return;
    }
    const drag = dragRef.current;
    if (drag) {
      const grid = themeRef.current!.gridSchematic;
      const dx = Math.round(drag.dx / grid) * grid;
      const dy = Math.round(drag.dy / grid) * grid;
      const sel = drag.ids;
      // Powered, a drag only moves: detaching or splicing would rewire the running board.
      const live = store.getState().powered;
      const detach = drag.detach && !live;
      dragRef.current = null;
      if (dx || dy) {
        if (detach) {
          const st = store.getState();
          const ends: { wireId: string; end: 'a' | 'b'; pos: Vec2 }[] = [];
          for (const w of st.activeCircuit().wires) {
            if (w.a.kind === 'pin' && sel.has(w.a.component)) {
              const p = resolveWireEnd(w.a);
              if (p) ends.push({ wireId: w.id, end: 'a', pos: p });
            }
            if (w.b.kind === 'pin' && sel.has(w.b.component)) {
              const p = resolveWireEnd(w.b);
              if (p) ends.push({ wireId: w.id, end: 'b', pos: p });
            }
          }
          st.moveSelectionDetached(dx, dy, ends);
        } else if (live || !trySpliceOnDrag(sel, dx, dy)) {
          // Bug B: dragging an existing unwired 1-in/1-out component onto a
          // wire splices it in, one undo step, in place of a plain move.
          store.getState().moveSelection(dx, dy, resolveWireEnd, componentPins);
        }
      } else draw();
    }
  };

  /** The origin that puts a part's body centre at `at`. A finger has no ghost to aim with, and a
   *  top-left anchor ran a DIP down under the action bar. */
  const originCentredOn = (at: Vec2, tool: Extract<Tool, { kind: 'place' }>): Vec2 => {
    const pose = ghostPoseRef.current;
    const def = tool.defId ? store.getState().chipLib.get(tool.defId) : undefined;
    const probe: Component = {
      id: '__ghost',
      kind: tool.componentKind,
      pos: at,
      rot: pose.rot,
      mirror: pose.mirror,
      ...(tool.params ? { params: tool.params } : {}),
      ...(tool.defId ? { defId: tool.defId } : {}),
    };
    const { bounds } = symbolBounds(probe, themeRef.current!, def);
    return { x: 2 * at.x - (bounds.x + bounds.w / 2), y: 2 * at.y - (bounds.y + bounds.h / 2) };
  };

  // Resolve which DIP-bank cell a click landed on, in the component's local
  // space (worldToLocal handles rot/mirror); width-1 toggles always toggle
  // bit 0 (dipCellIndexAt only applies to the width>1 glyph).
  const dipBankBitAt = (c: Component, world: Vec2): number => {
    const width = Number(c.params?.['width'] ?? 1);
    if (width <= 1) return 0;
    const theme = themeRef.current!;
    const params = (c.params as Record<string, ParamValue>) ?? {};
    const local = buildLocalGeometry(
      { kind: c.kind, params, pins: primitivePins(c.kind, params) },
      theme,
    );
    const placement = { pos: c.pos, rot: c.rot, mirror: c.mirror };
    const localPt = worldToLocal(world, local.bounds, placement);
    const l = dipBankLayout(theme.gridSchematic, width, ['y']);
    return dipCellIndexAt(l, localPt.y) ?? 0;
  };

  // A key pressed after the pointer left must not act on the last part it hovered.
  const onCanvasPointerLeave = () => {
    if (hoverItemRef.current === null) return;
    hoverItemRef.current = null;
    draw();
  };
  const leaveRef = useRef(onCanvasPointerLeave);
  leaveRef.current = onCanvasPointerLeave;

  // A Board swapped out or behind a maximised area gets no pointerleave, and kept its hover.
  const boardShown = useWorkspaceStore((s) => !editingLesson || s.shown('board'));
  useEffect(() => {
    if (!boardShown) leaveRef.current();
  }, [boardShown]);

  const onCanvasClick = (e: React.MouseEvent) => {
    // Click a switch to drive it while powered. Ports are ChipDef
    // boundary pins, not sources -- they never respond to a click (P0.3:
    // reverted click-to-toggle, see toggleInput's comment). `button` is
    // momentary and handled in onPointerDown/Up instead (press-and-hold).
    if (mode === 'bubble') return;
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const rect = canvasRef.current!.getBoundingClientRect();
    const world = screenToWorld(viewportRef.current, {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    });
    if (lessonLockRef.current) {
      if (!panMovedRef.current) pickLessonPartsAt(world);
      return;
    }
    const c = topComponentAt(world);
    // A tap selects. View-only needs it to name what you are looking at, and
    // touch editing needs it because a bare finger drag now pans rather than
    // starting a selection drag -- so tapping is the only way to pick the
    // handle that a subsequent drag moves. It selects any handle, not just a
    // component: tapping a wire used to clear the selection, which left no way
    // to pick one up at all. Powered still selects (moving is allowed then), and
    // a tapped switch also drives below.
    const tapSelects = viewOnlyRef.current || (coarseRef.current && !playLockRef.current);
    const screen = { x: e.clientX, y: e.clientY };
    if (tapSelects && !panMovedRef.current) {
      cycleClick(world, screen, true);
    } else if (!coarseRef.current) {
      const press = grabPressRef.current;
      grabPressRef.current = null;
      // detail 2 is a double click, which opens the editor rather than cycling.
      const sameSpot =
        !!press && Math.hypot(press.x - screen.x, press.y - screen.y) <= CLICK_SLOP_PX;
      if (sameSpot && e.detail <= 1 && !e.ctrlKey && !e.metaKey) cycleClick(world, screen, false);
    }
    if (!powered) return;
    if (c && c.kind === 'toggle') {
      store.getState().toggleInput(c.id, dipBankBitAt(c, world), prefix);
    } else if (c && c.kind === 'spdt') {
      store.getState().flipSpdt(c.id, prefix);
    }
  };

  /** Pick on board: a part, or a group's parts by its border; never a chip's insides. */
  const pickLessonPartsAt = (world: Vec2) => {
    const ed = useLessonEditorStore.getState();
    if (!ed.pick) return;
    if (activeTab.kind !== 'board') {
      store.setState({ error: 'lesson: Highlight the chip on the board tab, not its insides' });
      return;
    }
    const c = topComponentAt(world);
    if (c) {
      ed.togglePick([c.id]);
      return;
    }
    const group = groupHandleHitAt(world);
    if (!group) return;
    const circuit = store.getState().activeCircuit();
    const members = groupMemberIds(circuit, group.id, group.rect);
    ed.togglePick(circuit.components.filter((m) => members.has(m.id)).map((m) => m.id));
  };

  // The button's click target is its circular cap, not the square housing
  // around it -- resolve to local space the same way dipBankBitAt does.
  const buttonHit = (c: Component, world: Vec2): boolean => {
    const theme = themeRef.current!;
    const params = (c.params as Record<string, ParamValue>) ?? {};
    const local = buildLocalGeometry(
      { kind: c.kind, params, pins: primitivePins(c.kind, params) },
      theme,
    );
    const placement = { pos: c.pos, rot: c.rot, mirror: c.mirror };
    const localPt = worldToLocal(world, local.bounds, placement);
    const cap = buttonCapCircle(buttonLayout(theme.gridSchematic, 'y'));
    return Math.hypot(localPt.x - cap.cx, localPt.y - cap.cy) <= cap.r;
  };

  // A component's own bounds in screen space at popup-open time, for the
  // clamp-into-canvas layout effect below.
  const anchorFromBounds = (bounds: Rect): PopupAnchor => {
    const tl = worldToScreen(viewportRef.current, { x: bounds.x, y: bounds.y });
    const br = worldToScreen(viewportRef.current, {
      x: bounds.x + bounds.w,
      y: bounds.y + bounds.h,
    });
    return { compLeft: tl.x, compTop: tl.y, compRight: br.x, compBottom: br.y };
  };

  const onCanvasDoubleClick = (e: React.MouseEvent) =>
    openParamsAt(e.clientX, e.clientY, e.shiftKey);

  /** Wire colour for `wire`, or for every selected wire when it is one of
   *  them, so a lassoed bus is coloured in one visit. */
  const openWireStyle = (wire: Wire, at: Vec2) => {
    const st = store.getState();
    const ids = st.selection.has(wire.id)
      ? new Set(st.activeCircuit().wires.flatMap((w) => (st.selection.has(w.id) ? [w.id] : [])))
      : new Set([wire.id]);
    const colors = new Set(
      st.activeCircuit().wires.flatMap((w) => (ids.has(w.id) ? [w.color ?? null] : [])),
    );
    const anchor = anchorFromBounds({ x: at.x, y: at.y, w: 0, h: 0 });
    setStyleEdit({
      kind: 'wire',
      ids,
      netIds: netWiresOf(st.activeCircuit(), ids),
      wholeNet: false,
      anchor,
      screen: { x: anchor.compLeft, y: anchor.compBottom },
      color: colors.size === 1 ? [...colors][0] : undefined,
    });
  };

  const openGroupStyle = (id: string) => {
    const group = store
      .getState()
      .activeCircuit()
      .groups?.find((g) => g.id === id);
    const rect = currentGroupRects()?.rects.get(id);
    if (!group || !rect) return;
    const anchor = anchorFromBounds({ ...rect, h: 0 });
    setStyleEdit({
      kind: 'group',
      id,
      anchor,
      screen: { x: anchor.compLeft, y: anchor.compBottom },
      name: group.name,
      color: group.color ?? null,
      tab: !!group.tab,
    });
  };

  /** Off a component: a wire (segment, corner, free end or bus badge, in the
   *  pointer's own order) opens its colour, a group's border or name its
   *  style. A junction is no one wire, so it opens nothing. */
  const openStyleAt = (world: Vec2) => {
    if (store.getState().tool.kind !== 'select' || wiringRef.current) return;
    const id = handleIdAt(world);
    if (id !== undefined) {
      const wire = store
        .getState()
        .activeCircuit()
        .wires.find((w) => w.id === id);
      if (wire) openWireStyle(wire, world);
      return;
    }
    const group = groupHandleHitAt(world);
    if (group) openGroupStyle(group.id);
  };

  /** Commits what the overlay shows; false keeps it open (a taken name). */
  const commitStyleEdit = (): boolean => {
    const se = styleEditRef.current;
    if (!se) return true;
    const st = store.getState();
    if (se.kind === 'wire') {
      if (se.color !== undefined) st.colorWires(styledWireIds(se), se.color);
      setStyleEdit(null);
      return true;
    }
    const group = st.activeCircuit().groups?.find((g) => g.id === se.id);
    if (!group) {
      setStyleEdit(null);
      return true;
    }
    // Powered since the name was typed: the rename cannot apply, so say so
    // rather than saving the rest and dropping it.
    if (powered && se.name.trim() !== group.name) {
      setStyleEdit({ ...se, flash: true });
      return false;
    }
    // Powered, the name is greyed out: it is in every compiled path.
    const ok = st.styleGroup(se.id, {
      ...(powered ? {} : { name: se.name }),
      color: se.color,
      tab: se.tab,
    });
    if (ok) setStyleEdit(null);
    else setStyleEdit({ ...se, flash: true });
    return ok;
  };

  // Double-tap is not available to us -- iOS reserves it for zoom -- so on
  // touch this is reached by a long press instead. One body, so the parameter
  // overlay behaves identically whichever way it was opened.
  const openParamsAt = (clientX: number, clientY: number, shift: boolean) => {
    if (mode === 'bubble' || viewOnlyRef.current || lessonLockRef.current) return;
    if (playLockRef.current) {
      reportBlocked('lesson-play');
      return;
    }
    const rect = canvasRef.current!.getBoundingClientRect();
    const world = screenToWorld(viewportRef.current, {
      x: clientX - rect.left,
      y: clientY - rect.top,
    });
    const c = topComponentAt(world);
    if (!c) {
      openStyleAt(world);
      return;
    }
    // Parameter edits are topology-affecting board edits -- never pop up
    // while powered (the live sim would be edited out from under itself).
    if ((c.kind === 'clock' || c.kind === 'pattern') && powered) {
      // Every field the clock overlay offers is timing, which the kernel
      // self-schedules from: retiming mid-cycle is not a live edit.
      reportBlocked('powered-param', [c.id]);
      return;
    }
    if (c.kind === 'pattern') {
      const bounds = symbolBounds(c, themeRef.current!).bounds;
      setPatternEdit({
        id: c.id,
        screen: worldToScreen(viewportRef.current, { x: bounds.x, y: bounds.y + bounds.h }),
        anchor: anchorFromBounds(bounds),
        name: c.label ?? '',
        ...patternFieldText((c.params ?? {}) as Params),
      });
      return;
    }
    if (c.kind === 'clock') {
      // Clock param editor (closes the deferred M6 clock-rate item): shown in
      // ns, stored as integer ps; commits as a board edit (one undo step).
      const theme = themeRef.current!;
      const bounds = symbolBounds(c, theme).bounds;
      const screen = worldToScreen(viewportRef.current, { x: bounds.x, y: bounds.y + bounds.h });
      setClockEdit({
        id: c.id,
        screen,
        anchor: anchorFromBounds(bounds),
        name: c.label ?? '',
        periodNs: Number(c.params?.['periodPs'] ?? 10_000) / 1000,
        dutyPct: Number(c.params?.['dutyPercent'] ?? 50),
        phaseNs: Number(c.params?.['phasePs'] ?? 0) / 1000,
      });
      return;
    }
    // Task 1: opening a chip instance's internals moves to Shift+double-
    // click -- plain double-click is now the uniform param/name overlay for
    // every kind, chip instances included (their own n-bit pinView params).
    if (c.kind === 'chip' && c.defId && shift) {
      const st = store.getState();
      const def = st.chipLib.get(c.defId);
      if (!def) return;
      const label = c.label || c.id;
      const nextPrefix = `${prefix}${label}:${def.name}/`;
      const parentLabel =
        activeTab.kind === 'board' ? st.board.name || 'Board' : activeTab.breadcrumb;
      st.openDefTab(c.defId, nextPrefix, `${parentLabel} ▸ ${label}: ${def.name}`);
      return;
    }
    // The overlay opens while powered too: its render-only fields (an LED's
    // colour) are editable live, and every structural field greys itself out
    // (paramEditFocusHandlers), so power no longer has to drop just to recolour
    // a lamp -- which also cost the instructor every switch position.
    if (
      c.kind === 'chip' ||
      c.kind === 'toggle' ||
      c.kind === 'button' ||
      c.kind === 'spdt' ||
      c.kind === 'timer555' ||
      c.kind === 'constant' ||
      c.kind === 'decoder' ||
      c.kind === 'encoder' ||
      c.kind === 'adder' ||
      c.kind === 'comparator' ||
      STATEFUL_KINDS.has(c.kind) ||
      c.kind === 'sevenseg' ||
      c.kind === 'mux' ||
      c.kind === 'demux' ||
      c.kind === 'transceiver' ||
      VARIABLE_ARITY_GATES.has(c.kind) ||
      WIDTH_LABEL_KINDS.has(c.kind) ||
      PULL_KINDS.has(c.kind)
    ) {
      const theme = themeRef.current!;
      const bounds = symbolBounds(c, theme).bounds;
      const screen = worldToScreen(viewportRef.current, { x: bounds.x, y: bounds.y + bounds.h });
      const width = Number(
        c.params?.['width'] ??
          (c.kind === 'counter'
            ? COUNTER_DEFAULT_WIDTH
            : c.kind === 'shiftreg'
              ? SHIFTREG_DEFAULT_WIDTH
              : c.kind === 'ram'
                ? RAM_DEFAULT_WIDTH
                : 1),
      );
      const labelable = !PULL_KINDS.has(c.kind);
      const noWidthField =
        c.kind === 'decoder' ||
        c.kind === 'encoder' ||
        c.kind === 'adder' ||
        c.kind === 'comparator' ||
        c.kind === 'srlatch' ||
        c.kind === 'chip' ||
        c.kind === 'sevenseg' ||
        c.kind === 'button' ||
        c.kind === 'spdt' ||
        c.kind === 'timer555';
      // Task 6: a multi-selection containing the double-clicked component
      // batches -- the shown/applied fields are the intersection of every
      // selected component's own descriptor-key set (paramSpecs.ts), empty
      // intersection falls back to today's single-component full field set.
      let batchIds = [c.id];
      let batchKeys: ReadonlySet<string> | undefined;
      if (selection.size > 1 && selection.has(c.id)) {
        const circuit = store.getState().activeCircuit();
        const selComps = [...selection]
          .map((id) => circuit.components.find((x) => x.id === id))
          .filter((x): x is Component => !!x);
        const keySets = selComps.map((sc) => paramKeysFor(sc.kind, (sc.params ?? {}) as Params));
        const intersection = keySets.reduce(
          (acc, s) => new Set([...acc].filter((k) => s.has(k))),
          keySets[0] ?? new Set<string>(),
        );
        if (intersection.size > 0) {
          batchIds = selComps.map((sc) => sc.id);
          batchKeys = intersection;
        }
      }
      setParamEdit({
        id: c.id,
        kind: c.kind,
        screen,
        anchor: anchorFromBounds(bounds),
        ids: batchIds,
        ...(batchKeys ? { batchKeys } : {}),
        focusedField: null,
        ...(labelable
          ? { name: c.label ?? (c.kind === 'inport' || c.kind === 'outport' ? c.id : '') }
          : {}),
        ...(noWidthField ? {} : { width }),
        ...(c.kind === 'toggle' ? { initial: Number(c.params?.['initial'] ?? 0) } : {}),
        ...(c.kind === 'led'
          ? {
              color: isLedColor(c.params?.['color'])
                ? c.params['color']
                : getPrefs().defaultLedColor,
              shape: isLedShape(c.params?.['shape'])
                ? c.params['shape']
                : getPrefs().defaultLedShape,
              activeLow: ledActiveLow(c.params ?? {}),
            }
          : {}),
        // A fresh display follows the same colour preference a fresh LED does,
        // so the instructor sets one and both parts obey it.
        ...(c.kind === 'sevenseg'
          ? {
              color: isLedColor(c.params?.['color'])
                ? c.params['color']
                : getPrefs().defaultLedColor,
              common: sevenSegCommon(c.params ?? {}),
            }
          : {}),
        ...(c.kind === 'constant' ? { valueText: String(Number(c.params?.['value'] ?? 0)) } : {}),
        ...(c.kind === 'decoder'
          ? {
              inputs: Number(c.params?.['addressBits'] ?? 2),
              hasEnable: Boolean(c.params?.['hasEnable'] ?? false),
            }
          : {}),
        ...(c.kind === 'encoder' ? { inputs: Number(c.params?.['addressBits'] ?? 2) } : {}),
        ...(c.kind === 'comparator'
          ? { hasCascade: Boolean(c.params?.['hasCascade'] ?? false) }
          : {}),
        ...(c.kind === 'dff'
          ? {
              asyncSet: c.params?.['asyncSet'] === true,
              asyncClear: c.params?.['asyncClear'] === true,
            }
          : {}),
        ...(c.kind === 'register' ? { outputEnable: c.params?.['outputEnable'] === true } : {}),
        ...(c.kind === 'button' || c.kind === 'spdt' ? { bounce: bounceOn(c.params ?? {}) } : {}),
        ...(c.kind === 'button' ? { toGround: contactToGround(c.params ?? {}) } : {}),
        ...(c.kind === 'spdt' ? { position: spdtPosition(c.params ?? {}) } : {}),
        ...(c.kind === 'timer555' ? { timer: timerFieldText(c.params ?? {}) } : {}),
        ...(c.kind === 'srlatch'
          ? { form: c.params?.['form'] === 'nand' ? ('nand' as const) : ('nor' as const) }
          : {}),
        ...(c.kind === 'counter' || c.kind === 'shiftreg'
          ? {
              clear: clearParam(c.params ?? {}, c.kind === 'counter' ? 'sync' : 'none'),
              hasLoad: c.params?.['hasLoad'] === true,
            }
          : {}),
        ...(c.kind === 'counter' && c.params?.['dualEnable'] !== true
          ? { hasEnable: c.params?.['hasEnable'] === true }
          : {}),
        ...(c.kind === 'shiftreg' ? { parallelOut: c.params?.['parallelOut'] !== false } : {}),
        ...(c.kind === 'ram'
          ? { inputs: Number(c.params?.['addressBits'] ?? RAM_DEFAULT_ADDRESS_BITS) }
          : {}),
        ...(c.kind === 'mux'
          ? {
              inputs: Number(c.params?.['selectBits'] ?? 2),
              hasEnable: Boolean(c.params?.['hasEnable'] ?? false),
              selSide: c.params?.['selSide'] === 'top' ? 'top' : 'bottom',
            }
          : {}),
        // demux reuses the `inputs` overlay field for its own `selectBits`
        // param (same 1..4 numeric UI as mux) -- mapped back at commit.
        ...(c.kind === 'demux'
          ? {
              inputs: Number(c.params?.['selectBits'] ?? 2),
              hasEnable: Boolean(c.params?.['hasEnable'] ?? false),
              selSide: c.params?.['selSide'] === 'top' ? 'top' : 'bottom',
            }
          : {}),
        ...(VARIABLE_ARITY_GATES.has(c.kind)
          ? { inputs: Number(c.params?.['inputs'] ?? 2), swapKind: c.kind }
          : {}),
        // Seeded from the primitive's own actual pins() shape, not a
        // hardcoded per-kind default (pinViewUI.ts), so it's always accurate
        // regardless of what arity/width/inputs the overlay's other fields
        // still hold from a previous edit.
        pinView: currentPinView(c.kind, c.params ?? {}),
      });
      return;
    }
    // A netlabel's name IS its function (same text joins nets), and it has no
    // width of its own to edit, so it keeps the plain rename overlay.
    if (c.kind === 'netlabel') openRenameFor(c);
  };

  /** Opens the inline rename field on a net label, at the glyph. Shared by
   *  double-click, placement, Enter/F2 and Edit > Rename. Powered, a warning
   *  callout opens there instead and takes focus: the reason stays beside the
   *  label every time, and the keys typed next land in it, not on the board. */
  const openRenameFor = (c: Component) => {
    if (mode === 'bubble' || viewOnlyRef.current || lessonLockRef.current) return;
    if (playLockRef.current) {
      reportBlocked('lesson-play', [c.id]);
      return;
    }
    const open = renamingRef.current;
    if (open && !open.refused && open.id === c.id && !powered) return;
    if (open && !open.refused && open.id !== c.id)
      store.getState().renameComponent(open.id, open.value);
    const theme = themeRef.current!;
    const def = c.defId ? store.getState().chipLib.get(c.defId) : undefined;
    const bounds = symbolBounds(c, theme, def).bounds;
    const screen = worldToScreen(viewportRef.current, { x: bounds.x, y: bounds.y });
    if (powered) {
      // A netlabel's name IS its connectivity, and any label feeds the compiled
      // net paths the value readouts resolve through, so a rename needs the
      // recompile a power cycle brings.
      // The callout is the refusal: a toast saying the same would be a second copy.
      reportBlocked('powered-rename', [c.id], false);
      setRenaming({ id: c.id, screen, value: blockedText('powered-rename'), refused: true });
      return;
    }
    setRenaming({ id: c.id, screen, value: c.label ?? '' });
  };
  const openRenameForRef = useRef(openRenameFor);
  openRenameForRef.current = openRenameFor;

  // Maps the overlay's own flat fields back onto the per-kind param shape
  // pinViewGroupsFor expects, so its group list reflects arity/width/size
  // edits made earlier in the same open overlay, not just the value the
  // component had when the overlay opened.
  const paramEditPinViewParams = (
    pe: NonNullable<typeof paramEdit>,
  ): Record<string, ParamValue> => {
    const p: Record<string, ParamValue> = {};
    if (pe.width !== undefined) p['width'] = pe.width;
    if (pe.inputs !== undefined) {
      const key =
        pe.kind === 'mux' || pe.kind === 'demux'
          ? 'selectBits'
          : pe.kind === 'decoder' || pe.kind === 'encoder' || pe.kind === 'ram'
            ? 'addressBits'
            : 'inputs';
      p[key] = pe.inputs;
    }
    if (pe.hasLoad !== undefined) p['hasLoad'] = pe.hasLoad;
    if (pe.parallelOut !== undefined) p['parallelOut'] = pe.parallelOut;
    return p;
  };

  // Task 6: a field renders (and applies to the batch) only when this isn't
  // a batch at all (`batchKeys` undefined -- today's single-component shape)
  // or when the shared descriptor-key intersection actually contains it.
  // Rendered by BOTH layouts (the view-only branch and the editor), because a
  // refusal has to answer wherever the board is shown.
  // A phone's toolbar scrolls sideways, so an error at its end would be off-screen.
  const errorOnBoard = compact ? error : null;
  const blockedNotice =
    notice || tidying || errorOnBoard ? (
      <div className="circuit-notices">
        {errorOnBoard && (
          <div className="circuit-notice" role="alert">
            {errorOnBoard}
          </div>
        )}
        {tidying && (
          <div className="circuit-busy" role="status">
            <span>Tidying wiring...</span>
            <button type="button" className="tool-btn" onClick={cancelTidy}>
              Cancel
            </button>
          </div>
        )}
        {notice && (
          <div className="circuit-notice" role="status">
            {notice}
          </div>
        )}
      </div>
    ) : null;

  const paramEditFieldVisible = (pe: NonNullable<typeof paramEdit>, key: string): boolean =>
    !pe.batchKeys || pe.batchKeys.has(key);

  // Decision 5: highlight every selected component sharing a field while
  // that field has focus.
  const paramEditFocusHandlers = (
    set: typeof setParamEdit,
    key: string,
    kind?: string,
  ): { onFocus: () => void; onBlur: () => void; disabled?: boolean } => ({
    onFocus: () => set((cur) => (cur ? { ...cur, focusedField: key } : cur)),
    onBlur: () => set((cur) => (cur ? { ...cur, focusedField: null } : cur)),
    // A structural param cannot be honoured without a recompile, so while the
    // board is powered its field is inert: greyed, with no explanatory text.
    ...(kind && powered && paramLiveness(kind, key) === 'structural' ? { disabled: true } : {}),
  });

  const paramEditCheckbox = (
    pe: NonNullable<typeof paramEdit>,
    key:
      | 'asyncSet'
      | 'asyncClear'
      | 'hasLoad'
      | 'hasEnable'
      | 'parallelOut'
      | 'outputEnable'
      | 'bounce'
      | 'toGround'
      | 'activeLow',
    label: string,
  ) =>
    paramEditFieldVisible(pe, key) && (
      <label>
        {label}
        <input
          type="checkbox"
          checked={!!pe[key]}
          onChange={(e) => {
            const on = e.target.checked;
            setParamEdit((cur) => (cur ? { ...cur, [key]: on } : cur));
          }}
          {...paramEditFocusHandlers(setParamEdit, key, pe.kind)}
        />
      </label>
    );

  // Maps a batchable param key back to the overlay's own flat field that
  // holds its raw (double-clicked-component-shaped) entered value --
  // gate's `inputs`, mux/demux's `selectBits`, and decoder/encoder's
  // `addressBits` all share the same `inputs` overlay slot (the overlay
  // renders one size control either way; the actual param key each writes
  // to is what keeps their identities distinct for batching).
  const paramEditRawFieldValue = (
    pe: NonNullable<typeof paramEdit>,
    key: string,
  ): ParamValue | undefined => {
    switch (key) {
      case 'width':
        return pe.width;
      case 'inputs':
      case 'selectBits':
      case 'addressBits':
        return pe.inputs;
      case 'hasEnable':
        return pe.hasEnable;
      case 'hasCascade':
        return pe.hasCascade;
      case 'asyncSet':
        return pe.asyncSet;
      case 'asyncClear':
        return pe.asyncClear;
      case 'form':
        return pe.form;
      case 'clear':
        return pe.clear;
      case 'hasLoad':
        return pe.hasLoad;
      case 'parallelOut':
        return pe.parallelOut;
      case 'outputEnable':
        return pe.outputEnable;
      case 'bounce':
        return pe.bounce;
      case 'toGround':
        return pe.toGround;
      case 'activeLow':
        return pe.activeLow;
      case 'position':
        return pe.position;
      case 'mode':
        return pe.timer?.mode;
      case 'r1':
      case 'r2':
      case 'c':
        return pe.timer ? (parseTimerValue(key, pe.timer[key]) ?? undefined) : undefined;
      case 'selSide':
        return pe.selSide;
      case 'initial':
        return pe.initial;
      case 'color':
        return pe.color;
      case 'shape':
        return pe.shape;
      case 'value':
        return parseConstantValue(pe.valueText ?? '0') ?? undefined;
      default:
        return undefined;
    }
  };

  // Batch specs for every OTHER selected component sharing `paramEdit`'s
  // descriptor-key intersection -- each key's raw value goes through
  // `clampParamValue` against THAT component's own kind/domain (decision 2:
  // "component whose own domain accepts it," everything else silently
  // skipped). Name/pinView never batch (decisions 1/4), so this never
  // touches either.
  const paramEditBatchSpecs = (
    pe: NonNullable<typeof paramEdit>,
  ): { id: string; params: Record<string, ParamValue> }[] => {
    if (!pe.batchKeys) return [];
    const circuit = store.getState().activeCircuit();
    const specs: { id: string; params: Record<string, ParamValue> }[] = [];
    for (const otherId of pe.ids) {
      if (otherId === pe.id) continue;
      const otherComp = circuit.components.find((c) => c.id === otherId);
      if (!otherComp) continue;
      const otherParams: Record<string, ParamValue> = {};
      for (const key of pe.batchKeys) {
        const raw = paramEditRawFieldValue(pe, key);
        if (raw === undefined) continue;
        const v = clampParamValue(otherComp.kind, key, raw);
        if (v !== null) otherParams[key] = v;
      }
      const otherLive = liveParamsOnly(otherComp.kind, otherParams, powered);
      if (Object.keys(otherLive).length > 0) specs.push({ id: otherId, params: otherLive });
    }
    return specs;
  };

  // R and C never move a pin (the body is sized for the widest values), so the
  // body text can show them while typed or slid, ahead of the commit.
  const withTimerPreview = (
    pe: NonNullable<typeof paramEdit>,
    preview: Map<string, Record<string, ParamValue>> | null,
  ): Map<string, Record<string, ParamValue>> | null => {
    if (pe.kind !== 'timer555' || !pe.timer) return preview;
    const values: Record<string, ParamValue> = {};
    for (const key of ['r1', 'r2', 'c'] as const) {
      const v = parseTimerValue(key, pe.timer[key]);
      if (v !== null) values[key] = v;
    }
    const out = new Map(preview ?? []);
    out.set(pe.id, { ...out.get(pe.id), ...values });
    return out;
  };

  const buildParamPreview = (
    pe: NonNullable<typeof paramEdit>,
  ): Map<string, Record<string, ParamValue>> | null => {
    const circuit = store.getState().activeCircuit();
    const targets = pe.ids.flatMap((id) => {
      const kind = id === pe.id ? pe.kind : circuit.components.find((c) => c.id === id)?.kind;
      return kind ? [{ id, kind }] : [];
    });
    const preview = renderPreviewParams(
      targets,
      // A batched edit only offers the keys every selection member shares, so
      // an unoffered field has no pending value to preview on the others.
      (id, key) => (id === pe.id ? paramEditFieldVisible(pe, key) : !!pe.batchKeys?.has(key)),
      (key) => paramEditRawFieldValue(pe, key),
    );
    return preview.size > 0 ? preview : null;
  };

  paramPreviewRef.current = paramEdit
    ? withTimerPreview(paramEdit, buildParamPreview(paramEdit))
    : null;

  // Outside the store, so no store subscription redraws for it.
  const paramPreviewKey = paramPreviewRef.current
    ? JSON.stringify(Array.from(paramPreviewRef.current))
    : '';
  useEffect(() => {
    drawRef.current();
  }, [paramPreviewKey]);

  // Width/param overlay commit (clock precedent): clamps width 1..32,
  // decoder/encoder addressBits and mux/demux selectBits 1..4, validates
  // constant value; warn-flashes and keeps the overlay open on any invalid
  // entry instead of silently no-op'ing.
  const commitParamEdit = () => {
    if (!paramEdit) return;
    const flash = () => setParamEdit({ ...paramEdit, flash: true });
    // Nothing in a wholly structural overlay can be applied to a live board, so
    // committing it would only risk a diff that drops power for no gain.
    if (powered && paramEdit.kind === 'chip') return setParamEdit(null);
    if (powered && VARIABLE_ARITY_GATES.has(paramEdit.kind)) return setParamEdit(null);
    if (paramEdit.kind === 'chip') {
      // A chip instance has no primitive registration (getPrimitive('chip')
      // throws), so it can never go through setComponentParamsBatch's
      // pin-diff plan -- name-only, via the same rename path renameComponent
      // uses (also derives every net the instance owns, Task 1b).
      const ok = store.getState().renameComponent(paramEdit.id, paramEdit.name ?? '');
      if (ok) setParamEdit(null);
      else flash();
      return;
    }
    if (VARIABLE_ARITY_GATES.has(paramEdit.kind)) {
      // Arity + width commit together via setComponentParams -- one undo
      // step, dropping wires to any pin the new arity removes;
      // setGateInputCount/the +/- keyboard shortcut still handle arity
      // alone via the same underlying pin-diff logic.
      const n = paramEdit.inputs ?? 2;
      if (!Number.isFinite(n)) return flash();
      if (paramEdit.width === undefined || !Number.isFinite(paramEdit.width)) return flash();
      const ok = store.getState().setComponentParamsBatch([
        {
          id: paramEdit.id,
          params: {
            inputs: clampInt(n, 2, 8),
            width: clampInt(paramEdit.width, 1, MAX_WIDTH),
            pinView: serializePinView(paramEdit.pinView),
          },
          ...(paramEdit.name !== undefined ? { label: paramEdit.name } : {}),
          ...(paramEdit.swapKind && paramEdit.swapKind !== paramEdit.kind
            ? { kind: paramEdit.swapKind }
            : {}),
        },
        ...paramEditBatchSpecs(paramEdit),
      ]);
      if (ok) setParamEdit(null);
      else flash();
      return;
    }
    const params: Record<string, number | boolean | string> = {};
    if (paramEdit.kind === 'decoder') {
      if (paramEdit.inputs === undefined || !Number.isFinite(paramEdit.inputs)) return flash();
      params['addressBits'] = clampInt(paramEdit.inputs, 1, 4);
      params['hasEnable'] = !!paramEdit.hasEnable;
      params['pinView'] = serializePinView(paramEdit.pinView);
    } else if (paramEdit.kind === 'encoder') {
      if (paramEdit.inputs === undefined || !Number.isFinite(paramEdit.inputs)) return flash();
      params['addressBits'] = clampInt(paramEdit.inputs, 1, 4);
      params['pinView'] = serializePinView(paramEdit.pinView);
    } else if (STATEFUL_KINDS.has(paramEdit.kind)) {
      if (paramEdit.kind === 'srlatch') {
        params['form'] = paramEdit.form === 'nand' ? 'nand' : 'nor';
      } else {
        if (paramEdit.width === undefined || !Number.isFinite(paramEdit.width)) return flash();
        params['width'] = clampInt(paramEdit.width, 1, MAX_WIDTH);
        params['pinView'] = serializePinView(paramEdit.pinView);
      }
      if (paramEdit.kind === 'dff') {
        params['asyncSet'] = !!paramEdit.asyncSet;
        params['asyncClear'] = !!paramEdit.asyncClear;
      }
      if (paramEdit.kind === 'counter' || paramEdit.kind === 'shiftreg') {
        params['clear'] = paramEdit.clear ?? 'none';
        params['hasLoad'] = !!paramEdit.hasLoad;
      }
      if (paramEdit.kind === 'counter' && paramEdit.hasEnable !== undefined)
        params['hasEnable'] = paramEdit.hasEnable;
      if (paramEdit.kind === 'shiftreg') params['parallelOut'] = paramEdit.parallelOut !== false;
      if (paramEdit.kind === 'register') params['outputEnable'] = !!paramEdit.outputEnable;
      if (paramEdit.kind === 'ram') {
        if (paramEdit.inputs === undefined || !Number.isFinite(paramEdit.inputs)) return flash();
        params['addressBits'] = clampInt(paramEdit.inputs, 1, RAM_MAX_ADDRESS_BITS);
      }
    } else if (paramEdit.kind === 'adder' || paramEdit.kind === 'comparator') {
      if (paramEdit.kind === 'comparator') params['hasCascade'] = !!paramEdit.hasCascade;
      params['pinView'] = serializePinView(paramEdit.pinView);
    } else if (paramEdit.kind === 'mux' || paramEdit.kind === 'demux') {
      if (paramEdit.inputs === undefined || !Number.isFinite(paramEdit.inputs)) return flash();
      if (paramEdit.width === undefined || !Number.isFinite(paramEdit.width)) return flash();
      params['selectBits'] = clampInt(paramEdit.inputs, 1, 4);
      params['width'] = clampInt(paramEdit.width, 1, MAX_WIDTH);
      params['hasEnable'] = !!paramEdit.hasEnable;
      params['selSide'] = paramEdit.selSide === 'top' ? 'top' : 'bottom';
      params['pinView'] = serializePinView(paramEdit.pinView);
    } else if (paramEdit.kind === 'timer555') {
      const timer = paramEdit.timer && parseTimerFields(paramEdit.timer);
      if (!timer) return flash();
      Object.assign(params, timer);
    } else if (paramEdit.kind === 'button' || paramEdit.kind === 'spdt') {
      params['bounce'] = !!paramEdit.bounce;
      if (paramEdit.kind === 'button') params['toGround'] = !!paramEdit.toGround;
      if (paramEdit.kind === 'spdt') params['position'] = paramEdit.position ?? 'a';
    } else if (paramEdit.kind === 'sevenseg') {
      // No width and no pinView: the package is fixed at its real ten pins.
      if (paramEdit.color !== undefined) params['color'] = paramEdit.color;
      if (paramEdit.common !== undefined) params['common'] = paramEdit.common;
    } else if (paramEdit.kind === 'constant') {
      const parsed = parseConstantValue(paramEdit.valueText ?? '0');
      if (parsed === null) return flash();
      if (paramEdit.width === undefined || !Number.isFinite(paramEdit.width)) return flash();
      params['width'] = clampInt(paramEdit.width, 1, MAX_WIDTH);
      params['value'] = parsed;
    } else {
      if (paramEdit.width === undefined || !Number.isFinite(paramEdit.width)) return flash();
      const width = clampInt(paramEdit.width, 1, MAX_WIDTH);
      params['width'] = width;
      params['pinView'] = serializePinView(paramEdit.pinView);
      if (paramEdit.kind === 'toggle') {
        const initial = paramEdit.initial ?? 0;
        if (!Number.isFinite(initial)) return flash();
        params['initial'] = clampInt(initial, 0, width >= 32 ? 0xffffffff : (1 << width) - 1);
      }
      if (paramEdit.kind === 'led') {
        if (paramEdit.color !== undefined) params['color'] = paramEdit.color;
        if (paramEdit.shape !== undefined) params['shape'] = paramEdit.shape;
        params['activeLow'] = !!paramEdit.activeLow;
      }
    }
    const live = liveParamsOnly(paramEdit.kind, params, powered);
    const specs = paramEditBatchSpecs(paramEdit);
    // A powered commit that has nothing live left to say is simply closed: a
    // no-op write would still diff (a component with no explicit width gaining
    // `width: 1`) and drop the power the greying exists to protect.
    if (powered && Object.keys(live).length === 0 && specs.length === 0) return setParamEdit(null);
    const theme = themeRef.current;
    const ok = store.getState().setComponentParamsBatch(
      [
        {
          id: paramEdit.id,
          params: live,
          ...(paramEdit.name !== undefined && !powered ? { label: paramEdit.name } : {}),
        },
        ...specs,
      ],
      theme ? (before, after) => ledPolarityReanchor(before, after, theme) : undefined,
    );
    if (ok) setParamEdit(null);
    else flash();
  };

  // A slider drag patches the running sim before it commits, so a cancel puts
  // the committed values back into the sim as well as closing the overlay.
  const cancelParamEdit = () => {
    if (paramEdit?.kind === 'timer555') {
      const comp = store
        .getState()
        .activeCircuit()
        .components.find((c) => c.id === paramEdit.id);
      if (comp) {
        const { r1, r2, c } = timerValues(comp.params ?? {});
        store.getState().previewComponentParams(comp.id, { r1, r2, c });
      }
    }
    setParamEdit(null);
  };

  const commitClockEdit = () => {
    if (!clockEdit) return;
    // Name + params commit as ONE undo step; a rejected name
    // (duplicate on another net) keeps the overlay open, warn-flashed.
    const ok = store.getState().setComponentParams(
      clockEdit.id,
      {
        periodPs: Math.max(2, Math.round(clockEdit.periodNs * 1000)),
        dutyPercent: Math.min(99, Math.max(1, Math.round(clockEdit.dutyPct))),
        phasePs: Math.max(0, Math.round(clockEdit.phaseNs * 1000)),
      },
      clockEdit.name,
    );
    if (ok) setClockEdit(null);
    else setClockEdit({ ...clockEdit, flash: true });
  };
  useCommitOnPressOutside(clockEditBoxRef, clockEdit ? commitClockEdit : null);

  const commitPatternEdit = () => {
    if (!patternEdit) return;
    const parsed = parsePatternFields(patternEdit);
    if (!parsed.ok) {
      setPatternEdit({ ...patternEdit, flash: parsed.field });
      return;
    }
    // Name and params commit as one undo step, as on the clock.
    const ok = store.getState().setComponentParams(patternEdit.id, parsed.params, patternEdit.name);
    if (ok) setPatternEdit(null);
    else setPatternEdit({ ...patternEdit, flash: 'name' });
  };
  useCommitOnPressOutside(patternEditBoxRef, patternEdit ? commitPatternEdit : null);

  // Effect below registers once per open/close, so it calls through this
  // ref rather than closing over a stale paramEdit snapshot (drawRef precedent).
  const commitParamEditRef = useRef(commitParamEdit);
  commitParamEditRef.current = commitParamEdit;

  // Click outside the open param popup commits it, same rule as Enter (a
  // flash on invalid input keeps it open) -- a stray click shouldn't discard.
  const paramEditOpen = !!paramEdit;
  useEffect(() => {
    if (!paramEditOpen) return;
    const onDocPointerDown = (e: PointerEvent) => {
      if (paramEditBoxRef.current && !paramEditBoxRef.current.contains(e.target as Node)) {
        commitParamEditRef.current();
      }
    };
    document.addEventListener('pointerdown', onDocPointerDown, true);
    return () => document.removeEventListener('pointerdown', onDocPointerDown, true);
  }, [paramEditOpen]);

  // Once the popup has actually rendered (real size known -- content height
  // varies by kind/field values, so this can't be computed at open time),
  // flip/clamp it into the canvas if the default below-left anchor would
  // have placed it outside. Runs once per open (keyed on id), not on every
  // field edit, so it doesn't jitter while the user is still typing.
  useLayoutEffect(() => {
    if (!paramEdit || !paramEditBoxRef.current || !canvasRef.current) return;
    const popupRect = paramEditBoxRef.current.getBoundingClientRect();
    const canvasRect = canvasRef.current.getBoundingClientRect();
    const { x, y } = clampPopupToCanvas(
      paramEdit.anchor,
      { w: popupRect.width, h: popupRect.height },
      { w: canvasRect.width, h: canvasRect.height },
    );
    if (x !== paramEdit.screen.x || y !== paramEdit.screen.y) {
      setParamEdit((cur) => (cur ? { ...cur, screen: { x, y } } : cur));
    }
  }, [paramEdit?.id]);

  // At the glyph, but never past the canvas edge: a label near the right edge
  // of a phone pushed the field out and scrolled the workbench sideways. Written
  // to the element on every render and every resize, never into state: a clamp
  // run once per open was undone by any later write of the glyph position.
  const fitRenameField = () => {
    const input = renameInputRef.current;
    const open = renamingRef.current;
    const canvas = canvasRef.current;
    if (!input || !open || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { x, y } = clampIntoCanvas(
      open.screen,
      { w: input.offsetWidth, h: input.offsetHeight },
      { w: rect.width, h: rect.height },
    );
    input.style.left = `${x}px`;
    input.style.top = `${y}px`;
  };
  useLayoutEffect(fitRenameField);
  const renameFieldOpen = renaming !== null;
  useEffect(() => {
    const input = renameInputRef.current;
    const canvas = canvasRef.current;
    if (!renameFieldOpen || !input || !canvas) return;
    const observer = new ResizeObserver(() => fitRenameField());
    observer.observe(canvas);
    observer.observe(input);
    return () => observer.disconnect();
  }, [renameFieldOpen, renaming?.id, renaming?.refused]);

  useLayoutEffect(() => {
    if (!clockEdit || !clockEditBoxRef.current || !canvasRef.current) return;
    const popupRect = clockEditBoxRef.current.getBoundingClientRect();
    const canvasRect = canvasRef.current.getBoundingClientRect();
    const { x, y } = clampPopupToCanvas(
      clockEdit.anchor,
      { w: popupRect.width, h: popupRect.height },
      { w: canvasRect.width, h: canvasRect.height },
    );
    if (x !== clockEdit.screen.x || y !== clockEdit.screen.y) {
      setClockEdit((cur) => (cur ? { ...cur, screen: { x, y } } : cur));
    }
  }, [clockEdit?.id]);

  useLayoutEffect(() => {
    if (!patternEdit || !patternEditBoxRef.current || !canvasRef.current) return;
    const popupRect = patternEditBoxRef.current.getBoundingClientRect();
    const canvasRect = canvasRef.current.getBoundingClientRect();
    const { x, y } = clampPopupToCanvas(
      patternEdit.anchor,
      { w: popupRect.width, h: popupRect.height },
      { w: canvasRect.width, h: canvasRect.height },
    );
    if (x !== patternEdit.screen.x || y !== patternEdit.screen.y) {
      setPatternEdit((cur) => (cur ? { ...cur, screen: { x, y } } : cur));
    }
  }, [patternEdit?.id]);

  useLayoutEffect(() => {
    if (!styleEdit || !styleEditBoxRef.current || !canvasRef.current) return;
    const popupRect = styleEditBoxRef.current.getBoundingClientRect();
    const canvasRect = canvasRef.current.getBoundingClientRect();
    const { x, y } = clampPopupToCanvas(
      styleEdit.anchor,
      { w: popupRect.width, h: popupRect.height },
      { w: canvasRect.width, h: canvasRect.height },
    );
    if (x !== styleEdit.screen.x || y !== styleEdit.screen.y) {
      setStyleEdit((cur) => (cur ? { ...cur, screen: { x, y } } : cur));
    }
  }, [styleEdit?.kind, styleEdit?.anchor]);

  // Keys must reach the overlay even when it has no field to focus (a wire,
  // or a group while powered), or Esc and Enter would act on the board.
  useLayoutEffect(() => {
    const box = styleEditBoxRef.current;
    if (box && !box.contains(document.activeElement)) box.focus();
  }, [styleEdit?.anchor]);

  // --- Menu bar contribution -------------------------------------------------
  // Rebuilt whenever the state these handlers read changes: a menu item is a
  // closure, and a stale one acts on a stale value. The commands themselves are
  // the same ones the keys and the toolbar call -- nothing is reimplemented here.
  const circuitMenus = useMemo<Menu[]>(() => {
    const st = () => store.getState();
    const sel = () => st().selection;
    // What the selection can actually accept. A command that is offered and
    // then does nothing is worse than one that is absent: on touch the action
    // bar drops whatever is disabled, so this is also what keeps a tap on an
    // AND gate from offering it a bubble conversion.
    const selected = st()
      .activeCircuit()
      .components.filter((c) => selection.has(c.id));
    const convertibleSelected = selected.some(
      (c) => (c.kind === 'buf' || c.kind === 'not') && Number(c.params?.['width'] ?? 1) <= 1,
    );
    const groupedSelected = selected.some((c) => c.group);
    const renameTarget = soleSelectedNetLabel(st().activeCircuit(), selection);
    const selectedWire = st()
      .activeCircuit()
      .wires.find((w) => selection.has(w.id));
    const selectedGroups = new Set(selected.map((c) => c.group));
    const styleGroupId = selectedGroups.size === 1 ? [...selectedGroups][0] : undefined;
    const styleBlocked = mode === 'bubble' || viewOnly;
    const subExprsApply = activeTab.kind === 'board' && hasSubExpressions(st().board, st().chipLib);
    const newBreadboardItem: MenuCommand = {
      id: 'newBreadboard',
      label: 'New breadboard from this schematic',
      disabled: activeTab.kind !== 'board' || lessonOpen,
      run: () => {
        const bb = useBreadboardStore.getState();
        bb.requestDiscard('Start a new breadboard', () => {
          const cs = st();
          const name = bb.schematicFileName ?? boardFileName(cs.board);
          useBreadboardStore.getState().newFromSchematic(cs.board, cs.chipLib, name);
        });
      },
    };
    const breadboardBar = breadboardMenu(
      { open: bbOpen, front: bbFront, powered: bbPowered, lessonActive: lessonOpen },
      {
        update: () => {
          useBreadboardStore.getState().setFront(true);
          runUpdate();
        },
        show: (front) => useBreadboardStore.getState().setFront(front),
        close: closeBreadboard,
      },
    );
    return [
      {
        // Only the two commands that need the canvas: Import lands at the
        // current view's centre, Package reads the live selection. The rest of
        // File comes from the shell's document layer and merges in above.
        id: 'file',
        items: [
          { id: 'import', label: 'Import circuit...', run: () => void fileImport() },
          { id: 'package', label: 'Package as chip...', run: () => setPackaging(true) },
          {
            id: 'build',
            label: 'Build circuit...',
            disabled: buildBlocked !== undefined,
            run: () => setBuilding({}),
          },
          ...(BREADBOARD_ENABLED ? [newBreadboardItem] : []),
        ],
      },
      ...(BREADBOARD_ENABLED ? [breadboardBar] : []),
      {
        id: 'edit',
        items: [
          { id: 'undo', label: 'Undo', shortcut: SHORTCUTS.undo, run: () => st().undo() },
          { id: 'redo', label: 'Redo', shortcut: SHORTCUTS.redo, run: () => st().redo() },
          { separator: true },
          {
            id: 'copy',
            label: 'Copy',
            shortcut: SHORTCUTS.copy,
            disabled: selection.size === 0,
            run: copySelection,
          },
          {
            id: 'paste',
            label: 'Paste',
            shortcut: SHORTCUTS.paste,
            disabled: !clipboardRef.current,
            run: pasteClipboard,
          },
          { separator: true },
          {
            id: 'delete',
            label: 'Delete',
            shortcut: SHORTCUTS.delete,
            disabled: selection.size === 0,
            run: () => st().deleteSelection(undefined, resolveWireEnd),
          },
          {
            id: 'cut',
            label: 'Cut',
            shortcut: SHORTCUTS.cutClipboard,
            disabled: selection.size === 0,
            run: () => cutSelection(),
          },
          {
            id: 'deleteHeal',
            label: 'Delete and reconnect',
            // Offered only where healing is possible: everywhere else it was
            // a plain Delete wearing a second name, which on the touch action
            // bar meant two identical-looking buttons.
            disabled: !canHealSelection(st().activeCircuit(), selection),
            run: () => st().deleteWithHeal(undefined, resolveWireEnd),
          },
          { separator: true },
          // Rotate and mirror were keyboard-only, which made them invisible to
          // anyone not already holding the shortcut list -- and unreachable
          // entirely by finger. They run the same handlers the keys do, so the
          // action bar can render these commands rather than grow a copy.
          {
            id: 'rename',
            label: 'Rename',
            shortcut: SHORTCUTS.rename,
            // Left enabled while powered, so the refusal can say why beside the label.
            disabled: !renameTarget,
            run: () => {
              if (renameTarget) openRenameForRef.current(renameTarget);
            },
          },
          {
            id: 'duplicate',
            label: 'Duplicate',
            shortcut: SHORTCUTS.duplicate,
            disabled: selection.size === 0,
            run: () => startDuplicate(sel()),
          },
          {
            id: 'rotate',
            label: 'Rotate',
            shortcut: SHORTCUTS.rotate,
            disabled: selection.size === 0,
            run: () => rotateSelectionIndividually(sel()),
          },
          {
            id: 'rotateGroup',
            label: 'Rotate group',
            shortcut: SHORTCUTS.rotateGroup,
            disabled: selection.size < 2,
            run: () => applyGroupRotateFromSelection(sel()),
          },
          {
            id: 'mirror',
            label: 'Mirror',
            shortcut: SHORTCUTS.mirror,
            disabled: selection.size === 0,
            run: () => st().mirrorSelection(sel()),
          },
          {
            id: 'convertBubble',
            label: 'Bubble ⇄ NOT gate',
            shortcut: SHORTCUTS.convertBubble,
            // The bare-marker glyph is a 1-bit buf/not convention; everything
            // else refuses the conversion. Offering it on an AND gate is an
            // offer the command cannot keep.
            disabled: !convertibleSelected,
            run: () => st().convertBubble(sel(), convertReanchor, bubbleGeom()),
          },
          { separator: true },
          {
            id: 'connect',
            label: 'Connect selected',
            shortcut: SHORTCUTS.smartConnect,
            disabled: selection.size < 2,
            run: proposeSmartConnect,
          },
          { separator: true },
          {
            id: 'group',
            label: 'Group',
            shortcut: SHORTCUTS.group,
            disabled: selection.size === 0,
            run: () => void st().groupSelection(),
          },
          {
            id: 'ungroup',
            label: 'Ungroup',
            shortcut: SHORTCUTS.ungroup,
            disabled: !groupedSelected,
            run: () => requestUngroupRef.current(),
          },
          {
            id: 'updateFromDiagram',
            label: 'Update from diagram',
            disabled: activeTab.kind !== 'board' || !fsmUpdatable,
            run: () => fsmUpdatable && updateFromDiagramRef.current(fsmUpdatable),
          },
          {
            id: 'wireColour',
            label: 'Wire colour...',
            disabled: styleBlocked || !selectedWire,
            run: () => {
              const pts = selectedWire && computeRoutes().get(selectedWire.id);
              if (selectedWire && pts)
                openWireStyle(selectedWire, pointAlongPolyline(pts, 0.5).pos);
            },
          },
          {
            id: 'groupStyle',
            label: 'Group name and colour...',
            disabled: styleBlocked || !styleGroupId,
            run: () => styleGroupId && openGroupStyle(styleGroupId),
          },
          { separator: true },
          ...ALIGN_ITEMS.map(([mode, label]) => ({
            id: `align-${mode}`,
            label,
            disabled: selection.size < 2,
            run: () => applyAlignFromSelection(sel(), mode),
          })),
          ...DISTRIBUTE_ITEMS.map(([axis, label]) => ({
            id: `distribute-${axis}`,
            label,
            // Evenly spacing two things is just leaving them where they are.
            disabled: selection.size < 3,
            run: () => applyDistributeFromSelection(sel(), axis),
          })),
          ...PACK_ITEMS.map(([axis, label]) => ({
            id: `pack-${axis}`,
            label,
            disabled: selection.size < 2,
            run: () => applyPackFromSelection(sel(), axis),
          })),
          {
            id: 'tidyWiring',
            label: selection.size > 0 ? 'Tidy wiring in selection' : 'Tidy wiring',
            disabled: tidying !== null,
            run: () => tidyWiring(sel()),
          },
        ],
      },
      {
        id: 'view',
        items: [
          { id: 'fit', label: 'Zoom to fit', shortcut: 'Home', run: fitView },
          {
            id: 'viewOnly',
            label: 'View only (no editing)',
            checked: viewOnly,
            run: () => setViewOnly((v) => !v),
          },
          {
            id: 'wireColours',
            label: 'Wire colours',
            checked: showWireColors,
            run: () => usePrefsStore.getState().setPref('showWireColors', !showWireColors),
          },
          {
            id: 'subExpressions',
            label: 'Sub-expressions',
            checked: showSubExprs,
            // Still offered while on, so it can be turned off again.
            disabled: !subExprsApply && !showSubExprs,
            run: () => setShowSubExprs((v) => !v),
          },
          { separator: true },
          {
            id: 'analyze',
            label: 'Analyze drawer',
            checked: analyzeShown,
            run: () => (analyzeShown ? closeAnalyze() : tryOpenAnalyze()),
          },
          {
            id: 'waveform',
            label: 'Waveform panel',
            checked: waveformOpen && dockTab === 'waves',
            run: () => {
              if (waveformOpen && dockTab === 'waves') return st().setWaveformOpen(false);
              st().setDockTab('waves');
              st().setWaveformOpen(true);
            },
          },
        ],
      },
      {
        id: 'simulate',
        items: [
          {
            id: 'power',
            label: powered ? 'Power off' : 'Power on',
            shortcut: SHORTCUTS.power,
            run: () => st().power(),
          },
          {
            id: 'run',
            label: running ? 'Pause' : 'Run',
            disabled: !powered,
            run: () => st().toggleRun(),
          },
          {
            id: 'step',
            label: CIRCUIT_COMMANDS.step,
            shortcut: SHORTCUTS.step,
            disabled: !canStep,
            run: () => st().gateStep(),
          },
          {
            id: 'settle',
            label: CIRCUIT_COMMANDS.settle,
            disabled: !canSettle,
            run: () => st().settle(),
          },
          {
            id: 'run-speed',
            label: 'Run speed',
            items: RUN_SPEED_PRESETS.map((preset) => ({
              id: `run-speed-${preset.ps}`,
              label: preset.label,
              checked: runSpeed === preset.ps,
              run: () => st().setRunSpeed(preset.ps),
            })),
          },
          { separator: true },
          {
            id: 'timing',
            label: 'Datasheet timing',
            checked: timing.mode === 'datasheet',
            run: () => st().setTiming({ mode: timing.mode === 'ideal' ? 'datasheet' : 'ideal' }),
          },
          {
            id: 'sta',
            label: 'Run static timing analysis',
            disabled: timing.mode !== 'datasheet',
            run: () => st().runSta(),
          },
          { separator: true },
          {
            id: 'bubble',
            label: 'Bubble-push mode',
            shortcut: SHORTCUTS.bubbleMode,
            checked: mode === 'bubble',
            run: () => (mode === 'bubble' ? st().exitBubbleMode() : st().enterBubbleMode()),
          },
        ],
      },
      {
        id: 'challenge',
        items: challengeMenuItems({
          has: board.challenge !== undefined,
          hasBehavior: !!(board.challenge?.tests || board.challenge?.truthTable),
          checking: challengeChecking,
          // A chip tab has no challenge; a lesson owns the board while it is open.
          blocked: activeTab.kind !== 'board' || lessonOpen,
          viewOnly,
          check: () => void useChallengeStore.getState().check(),
          show: () => {
            st().setDockTab('challenge');
            st().setWaveformOpen(true);
          },
          edit: (isNew) => useChallengeStore.getState().openEditor(isNew),
          remove: () => {
            st().setChallenge('remove challenge', undefined);
            announce('Challenge removed. Ctrl+Z restores it.');
          },
        }),
      },
    ];
    // The board and library so the heal test re-runs when the wires around a
    // selected junction change without the selection itself changing. Not
    // `rev`: the pump bumps it every frame, and re-contributing the menus
    // per frame chained a provider update onto every passive-effect flush.
  }, [
    selection,
    board,
    chipLib,
    analyzeShown,
    waveformOpen,
    dockTab,
    powered,
    running,
    canStep,
    canSettle,
    timing,
    runSpeed,
    mode,
    viewOnly,
    showSubExprs,
    showWireColors,
    activeTab.kind,
    buildBlocked,
    tidying,
    challengeChecking,
    lessonOpen,
    bbOpen,
    bbFront,
    bbPowered,
    fsmUpdatable,
  ]);
  const lockedMenus = useMemo(
    () =>
      editingLesson
        ? lockMenusForLessonEditor(circuitMenus)
        : lessonPlaying
          ? lockMenusForLessonRunner(circuitMenus)
          : bbFront
            ? menusWhileBreadboardFront(circuitMenus, {
                undo: () => useBreadboardStore.getState().undo(),
                redo: () => useBreadboardStore.getState().redo(),
                delete: () => useBreadboardStore.getState().deleteSelection(),
                canUndo: bbCanUndo,
                canRedo: bbCanRedo,
                canDelete: bbHasSelection,
              })
            : circuitMenus,
    [editingLesson, lessonPlaying, circuitMenus, bbFront, bbCanUndo, bbCanRedo, bbHasSelection],
  );
  useContributeMenus('circuit', lockedMenus);

  const selectedComponent =
    viewOnly && selection.size === 1
      ? store
          .getState()
          .activeCircuit()
          .components.find((c) => selection.has(c.id))
      : undefined;

  const tabStrip =
    tabs.length + (bbOpen ? 1 : 0) > 1 ? (
      <div className="circuit-tabs">
        {tabs.map((t) => (
          <span
            key={t.id}
            className={`circuit-tab${t.id === activeTabId && !bbFront ? ' circuit-tab--active' : ''}`}
          >
            <button
              type="button"
              className="circuit-tab__label"
              onClick={() => {
                useBreadboardStore.getState().setFront(false);
                store.getState().setActiveTab(t.id);
              }}
            >
              {t.kind === 'board' ? store.getState().board.name || 'Board' : t.breadcrumb}
            </button>
            {t.kind === 'def' && (
              <button
                type="button"
                className="circuit-tab__close"
                title="Close tab"
                onClick={() => store.getState().closeTab(t.id)}
              >
                ×
              </button>
            )}
          </span>
        ))}
        {bbOpen && (
          <span
            className={`circuit-tab${bbFront ? ' circuit-tab--active' : ''}${lessonActive ? ' circuit-tab--disabled' : ''}`}
          >
            <button
              type="button"
              className="circuit-tab__label"
              disabled={lessonActive}
              title={lessonActive ? 'Close the lesson to open the breadboard' : undefined}
              onClick={() => useBreadboardStore.getState().setFront(true)}
            >
              {bbTabLabel}
              {bbDirty ? ' *' : ''}
            </button>
            <button
              type="button"
              className="circuit-tab__close"
              title="Close the breadboard"
              onClick={closeBreadboard}
            >
              ×
            </button>
          </span>
        )}
      </div>
    ) : null;

  if (viewOnly && !bbFront)
    return (
      <div className="circuit-editor circuit-editor--view-only">
        <div className="circuit-toolbar">
          <div className="tool-group">
            <ToolBtn
              icon="power"
              active={powered}
              title={`Compile and settle; all nets start at X${key('Space')}`}
              onClick={() => store.getState().power()}
            >
              {powered ? 'Power off' : 'Power on'}
            </ToolBtn>
            <ToolBtn
              icon={running ? 'pause' : 'run'}
              active={running}
              disabled={!powered}
              title="Free-run clocks"
              onClick={() => store.getState().toggleRun()}
            >
              {running ? 'Pause ⏸' : 'Run ▸'}
            </ToolBtn>
            <ToolBtn
              icon="analyze"
              active={analyzeShown}
              title="Truth table + K-map drawer for the board"
              onClick={() => (analyzeShown ? closeAnalyze() : tryOpenAnalyze())}
            >
              Analyze
            </ToolBtn>
            <ToolBtn icon="fit" title={`Fit the board to the view${key('Home')}`} onClick={fitView}>
              Fit
            </ToolBtn>
            <ChallengePill />
            {compact && examplesCmd && !examplesCmd.disabled ? (
              <ToolBtn icon="open" title="Open a bundled example board" onClick={examplesCmd.run}>
                Examples
              </ToolBtn>
            ) : null}
          </div>
          {/* Never leave someone poking at a canvas wondering why nothing
              happens; this is also the way back to editing. */}
          <button type="button" className="tool-btn" onClick={() => setViewOnly(false)}>
            <span className="tool-btn__label">Leave view-only</span>
          </button>
        </div>
        <div className="circuit-body">
          <div className="circuit-canvas-wrap" ref={containerRef}>
            <canvas
              ref={canvasRef}
              className="circuit-canvas"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onPointerLeave={onCanvasPointerLeave}
              onClick={onCanvasClick}
            />
            {error && !errorOnBoard && <div className="circuit-error">{error}</div>}
            {blockedNotice}
          </div>
          <LessonPanel />
        </div>
        <ViewOnlyChallenge />
        {selectedComponent && (
          <div className="circuit-inspector">
            <b>{selectedComponent.label ?? selectedComponent.id}</b>
            <span className="hint">{selectedComponent.kind}</span>
            {powered && <span className="hint">{press} a switch to drive it</span>}
          </div>
        )}
      </div>
    );

  return (
    <div
      className={`circuit-editor${editingLesson ? ' circuit-editor--lesson-edit' : ''}${bbFront ? ' circuit-editor--breadboard' : ''}`}
    >
      <div className="circuit-toolbar" ref={toolbarRef}>
        {mode === 'bubble' && (
          <>
            <div className="tool-group">
              <ToolBtn
                icon="bubble"
                active
                title="Leave bubble-push mode and unlock editing (B)"
                onClick={() => store.getState().exitBubbleMode()}
              >
                Bubble push
              </ToolBtn>
              <span className="bubble-mode-badge">(circuit locked)</span>
            </div>
            <div className="tool-group">
              <ToolBtn
                icon="doubleNot"
                active={bubblePairMode}
                title={`Insert a ¬¬ pair on a wire (${press} one${coarse ? '' : ', or Tab to it and press Enter'})`}
                onClick={() => store.getState().setBubblePairMode(!bubblePairMode)}
              >
                Insert ¬¬
              </ToolBtn>
              <button
                type="button"
                className="tool-btn"
                title={`Undo${key('Ctrl+Z')}`}
                disabled={lessonPlaying}
                onClick={() => store.getState().undo()}
              >
                <ToolIcon name="undo" />
                <span className="tool-btn__label">Undo</span>
              </button>
              <button
                type="button"
                className="tool-btn"
                title={`Redo${key('Ctrl+Shift+Z')}`}
                disabled={lessonPlaying}
                onClick={() => store.getState().redo()}
              >
                <ToolIcon name="redo" />
                <span className="tool-btn__label">Redo</span>
              </button>
            </div>
            <div className="tool-group">
              <button
                type="button"
                className="tool-btn"
                title="Exit bubble-push mode and open the Analyze drawer (B exits only)"
                onClick={() => {
                  store.getState().exitBubbleMode();
                  tryOpenAnalyze();
                }}
              >
                <ToolIcon name="analyze" />
                <span className="tool-btn__label">Analyze ⟶</span>
              </button>
            </div>
            {bubblePreview && !bubblePreview.result.legal && (
              <span className="circuit-error">
                not equivalent: {bubblePreview.result.diffRows.length} truth-table row
                {bubblePreview.result.diffRows.length === 1 ? '' : 's'} differ
              </span>
            )}
          </>
        )}
        {mode !== 'bubble' && (
          <>
            <div className="tool-group" data-tour="tools">
              {/* Undo and redo were reachable only by Ctrl+Z and the Edit menu
                  outside bubble mode, which made them invisible on a phone and
                  easy to miss on a desktop. */}
              <ToolBtn
                icon="undo"
                quick
                title={`Undo${key('Ctrl+Z')}`}
                disabled={lessonPlaying}
                onClick={() => store.getState().undo()}
              >
                Undo
              </ToolBtn>
              <ToolBtn
                icon="redo"
                quick
                title={`Redo${key('Ctrl+Shift+Z')}`}
                disabled={lessonPlaying}
                onClick={() => store.getState().redo()}
              >
                Redo
              </ToolBtn>
              {/* An empty canvas is a dead end on a phone, where File is a
                  poor first reach; same command the menu runs. */}
              {compact && examplesCmd && !examplesCmd.disabled ? (
                <ToolBtn icon="open" title="Open a bundled example board" onClick={examplesCmd.run}>
                  Examples
                </ToolBtn>
              ) : null}
              <ToolBtn
                icon="select"
                active={tool.kind === 'select'}
                title={`Select and move${key('Esc')}`}
                onClick={() => store.getState().setTool({ kind: 'select' })}
              >
                Select
              </ToolBtn>

              <div className="tool-split" ref={lassoMenuRef}>
                <ToolBtn
                  className="tool-split__btn"
                  icon={lassoFreehand ? 'lasso' : 'marquee'}
                  menu
                  expanded={lassoMenuOpen}
                  active={tool.kind === 'lasso'}
                  title={
                    lassoFreehand
                      ? `Lasso: draw a shape around what to select${key('L')}`
                      : `Marquee: drag a box around what to select${key('L')}`
                  }
                  onClick={() => setLassoMenuOpen((v) => !v)}
                >
                  {lassoFreehand ? 'Lasso' : 'Marquee'}
                </ToolBtn>
                {lassoMenuOpen && (
                  <div ref={lassoPopupRef} className="menubar__popup tool-split__popup" role="menu">
                    {SELECT_SHAPES.map(([freehand, label]) => (
                      <button
                        type="button"
                        key={label}
                        className="menubar__item"
                        role="menuitemradio"
                        aria-checked={lassoFreehand === freehand}
                        onClick={() => {
                          setLassoFreehand(freehand);
                          setLassoMenuOpen(false);
                          store.getState().setTool({ kind: 'lasso' });
                        }}
                      >
                        <span className="menubar__check" aria-hidden="true">
                          {lassoFreehand === freehand ? '✓' : ''}
                        </span>
                        <span className="menubar__label">{label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {/* A wire in flight leaves a ghost that only Esc or a press
                  outside the canvas clears, and a phone has neither to hand.
                  The wire button becomes that wire's own cancel while it is
                  being drawn. */}
              <ToolBtn
                icon={wiring ? 'cancel' : 'wire'}
                tool="wire"
                active={tool.kind === 'wire'}
                title={wiring ? 'Discard this wire' : `Draw wires${key('W')}`}
                onClick={() =>
                  wiring ? discardWire() : store.getState().setTool({ kind: 'wire' })
                }
              >
                {wiring ? 'Cancel' : 'Wire'}
              </ToolBtn>
              <ToolBtn
                icon="junction"
                active={tool.kind === 'junction'}
                title={`Place a junction${key('J')}`}
                onClick={() => store.getState().setTool({ kind: 'junction' })}
              >
                Junction
              </ToolBtn>
              <ToolBtn
                icon="cut"
                active={tool.kind === 'cut'}
                title="Freehand-slash to delete crossed wires (C)"
                onClick={() => store.getState().setTool({ kind: 'cut' })}
              >
                Cut
              </ToolBtn>
              <ToolBtn
                icon="connect"
                disabled={selection.size < 2}
                title={`Connect the selected parts${key('F')}. Suggests wires; ${press} the board${coarse ? '' : ' or press Enter'} to accept.`}
                onClick={proposeSmartConnect}
              >
                Connect
              </ToolBtn>
            </div>
            <div className="tool-group">
              <button
                type="button"
                className="tool-btn"
                title="Save the active circuit (or selection) as a reusable chip"
                onClick={() => setPackaging(true)}
              >
                <ToolIcon name="package" />
                <span className="tool-btn__label">Package as chip…</span>
              </button>
              <ToolBtn
                icon="bubble"
                title="Bubble-push mode: De Morgan pushes on a locked circuit (B)"
                onClick={() => store.getState().enterBubbleMode()}
              >
                Bubble push
              </ToolBtn>
              <ToolBtn
                icon="build"
                title={buildBlocked ?? 'Build a circuit from a Boolean expression or a truth table'}
                disabled={buildBlocked !== undefined}
                onClick={() => setBuilding({})}
              >
                Build circuit…
              </ToolBtn>
              <ToolBtn
                icon="analyze"
                active={analyzeShown}
                title="Truth table + K-map drawer for the board"
                onClick={() => (analyzeShown ? closeAnalyze() : tryOpenAnalyze())}
              >
                Analyze
              </ToolBtn>
            </div>
            <div className="tool-group" data-tour="sim">
              <ToolBtn
                icon="power"
                tool="power"
                quick
                active={powered}
                disabled={lessonPlaying}
                title={
                  lessonPlaying
                    ? 'The lesson controls power: close it to switch by hand'
                    : `Compile and settle; all nets start at X${key('Space')}`
                }
                onClick={() => store.getState().power()}
              >
                {powered ? 'Power off' : 'Power on'}
              </ToolBtn>
              <ToolBtn
                icon={running ? 'pause' : 'run'}
                tool="run"
                quick
                active={running}
                disabled={!powered}
                title="Free-run clocks"
                onClick={() => store.getState().toggleRun()}
              >
                {running ? 'Pause ⏸' : 'Run ▸'}
              </ToolBtn>
              <ToolBtn
                icon="step"
                quick
                disabled={!canStep}
                title={gateStepTitle}
                onClick={() => store.getState().gateStep()}
              >
                Gate step
              </ToolBtn>
              <ToolBtn
                icon="settle"
                quick
                disabled={!canSettle}
                title={settleTitle}
                onClick={() => store.getState().settle()}
              >
                Settle
              </ToolBtn>
              <span className="sim-status" title={simStatusTitle}>
                {simStatus}
              </span>
              <div className="tool-split" ref={speedMenu.anchorRef}>
                <ToolBtn
                  labelled
                  menu
                  expanded={speedMenu.open}
                  title="Run speed: sim time per second of real time"
                  onClick={() => speedMenu.setOpen((v) => !v)}
                >
                  {runSpeedLabel(runSpeed)}
                </ToolBtn>
                {speedMenu.open && (
                  <div
                    ref={speedMenu.popupRef}
                    className="menubar__popup tool-split__popup"
                    role="menu"
                  >
                    {RUN_SPEED_PRESETS.map((preset) => (
                      <button
                        type="button"
                        key={preset.ps}
                        className="menubar__item"
                        role="menuitemradio"
                        aria-checked={runSpeed === preset.ps}
                        onClick={() => {
                          store.getState().setRunSpeed(preset.ps);
                          speedMenu.setOpen(false);
                        }}
                      >
                        <span className="menubar__check" aria-hidden="true">
                          {runSpeed === preset.ps ? '✓' : ''}
                        </span>
                        <span className="menubar__label">{preset.label}</span>
                        <span className="menubar__key">{preset.hint}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <ChallengePill />
            </div>
            <div className="tool-group">
              <ToolBtn
                icon="timing"
                labelled
                active={timing.mode === 'datasheet'}
                title="Switch between unit delays and the parts DB's min/typ/max"
                onClick={() =>
                  store
                    .getState()
                    .setTiming({ mode: timing.mode === 'ideal' ? 'datasheet' : 'ideal' })
                }
              >
                {timing.mode === 'datasheet' ? `Datasheet (${timing.datasheet})` : 'Ideal'}
              </ToolBtn>
              {timing.mode === 'datasheet' && (
                <>
                  <button
                    type="button"
                    className="tool-btn"
                    title="Datasheet column: typ, max, or min (estimated where the sheet prints none)"
                    onClick={() =>
                      store.getState().setTiming({ datasheet: NEXT_COLUMN[timing.datasheet] })
                    }
                  >
                    {timing.datasheet}
                  </button>
                  <button
                    type="button"
                    className="tool-btn"
                    title="Whose datasheets time this board; a part the vendor lacks uses TI's"
                    onClick={() =>
                      store
                        .getState()
                        .setTiming({ vendor: timing.vendor === 'ti' ? 'fairchild' : 'ti' })
                    }
                  >
                    {VENDOR_NAME[timing.vendor]}
                  </button>
                </>
              )}
              <ToolBtn
                icon="sta"
                active={!!staReport}
                title="Static timing: critical/short path overlay + slack report (datasheet mode)"
                onClick={() =>
                  staReport ? store.getState().clearSta() : store.getState().runSta()
                }
              >
                STA
              </ToolBtn>
            </div>
          </>
        )}
        {error && !errorOnBoard && <span className="circuit-error">{error}</span>}
      </div>

      {!bbFront && tabStrip}
      {!bbFront && activeTab.kind === 'board' && (
        <FsmLinkStrip
          rows={fsmRows}
          onUpdate={(id) => updateFromDiagramRef.current(id)}
          onOpen={() => void openMachineFiles()}
        />
      )}
      {bbFront && <BreadboardView tabStrip={tabStrip} />}

      {/* A press anywhere outside the canvas abandons a half-drawn wire. Esc
          did this and nothing else did, which left a touchscreen with a ghost
          it could not put down. Capture, so the press still does whatever it
          was for. */}
      <div
        className="circuit-body"
        onPointerDownCapture={(e) => {
          if (!wiringRef.current) return;
          if (e.target instanceof Element && e.target.closest('canvas')) return;
          cancelPending();
        }}
      >
        {editingLesson && !compact ? (
          <div className="ws-view" data-ws-view="steps">
            <LessonStepList />
          </div>
        ) : editingLesson ? (
          <LessonStepList />
        ) : (
          <>
            <PaletteRail
              paletteRef={paletteRef}
              width={partsShown ? null : paletteW}
              shown={partsShown}
            />
            {!partsShown && !lessonPlaying && (
              <button
                type="button"
                className="palette-tab"
                aria-label="Open parts"
                title="Parts"
                onClick={() => setPartsShown(true)}
              >
                ›
              </button>
            )}
          </>
        )}
        <div
          hidden={editingLesson}
          className="circuit-palette__resize"
          title={`Drag to resize the palette; double-${press} to fit the longest name`}
          onPointerDown={(e) => {
            paletteResizeRef.current = {
              startX: e.clientX,
              startW: paletteRef.current?.clientWidth ?? PALETTE_MIN_W,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const r = paletteResizeRef.current;
            if (!r) return;
            const max = Math.max(PALETTE_MIN_W, paletteFitWidth());
            paletteDragW.current = Math.min(
              max,
              Math.max(PALETTE_MIN_W, r.startW + (e.clientX - r.startX)),
            );
            // Through a frame rather than straight to state, so the pane
            // tracks the pointer instead of waiting on React.
            if (paletteDragFrame.current === null)
              paletteDragFrame.current = requestAnimationFrame(() => {
                paletteDragFrame.current = null;
                setPaletteW(paletteDragW.current);
              });
          }}
          onPointerUp={() => {
            paletteResizeRef.current = null;
          }}
          onDoubleClick={() => setPaletteW(paletteFitWidth())}
        />
        <div className="circuit-canvas-wrap" ref={containerRef} data-ws-view="board">
          <canvas
            ref={canvasRef}
            className="circuit-canvas"
            onPointerDown={onPointerDown}
            onMouseDown={(e) => {
              if (!keepRenameFocusRef.current) return;
              keepRenameFocusRef.current = false;
              e.preventDefault();
            }}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={onCanvasPointerLeave}
            onClick={onCanvasClick}
            onDoubleClick={onCanvasDoubleClick}
          />
          <LessonCanvasBar />
          <LessonHeadline />
          {blockedNotice}
          {renaming?.refused && (
            <div
              key={`${renaming.id}:refused`}
              ref={(el) => {
                renameInputRef.current = el;
                // Not autoFocus: React applies it only to form controls.
                if (el && document.activeElement !== el) el.focus();
              }}
              className="circuit-rename-refusal"
              role="status"
              tabIndex={-1}
              onBlur={() => setRenaming(null)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key !== 'Tab') e.preventDefault();
                if (e.key === 'Escape') setRenaming(null);
              }}
            >
              {renaming.value}
            </div>
          )}
          {renaming && !renaming.refused && (
            <input
              key={renaming.id}
              ref={(el) => {
                renameInputRef.current = el;
              }}
              className={`circuit-pin-rename${renaming.flash ? ' circuit-pin-rename--warn' : ''}`}
              autoFocus
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="done"
              value={renaming.value}
              onChange={(e) => setRenaming({ ...renaming, value: e.target.value, flash: false })}
              onBlur={() => {
                // A rejected rename (duplicate label on another net) keeps the
                // overlay open with a warn flash instead of silently closing.
                if (store.getState().renameComponent(renaming.id, renaming.value))
                  setRenaming(null);
                else setRenaming({ ...renaming, flash: true });
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  if (store.getState().renameComponent(renaming.id, renaming.value))
                    setRenaming(null);
                  else setRenaming({ ...renaming, flash: true });
                } else if (e.key === 'Escape') {
                  setRenaming(null);
                }
              }}
            />
          )}
          {/* A pending suggestion, as chrome. The wheel cycles the pairing and
              Enter accepts it; neither exists on a touchscreen, and on a
              desktop neither is written on anything. */}
          {connectPairs > 0 && (
            <div className="connect-cycle" role="toolbar" aria-label="Suggested connection">
              <button
                type="button"
                className="tool-btn"
                title="Previous pairing"
                onClick={() => cycleSmartConnect(-1)}
              >
                <span className="tool-btn__label">&#8249;</span>
              </button>
              <span className="connect-cycle__count">
                {connectPairs === 1 ? '1 wire' : `${connectPairs} wires`}
              </span>
              <button
                type="button"
                className="tool-btn"
                title="Next pairing"
                onClick={() => cycleSmartConnect(1)}
              >
                <span className="tool-btn__label">&#8250;</span>
              </button>
              <button
                type="button"
                className="tool-btn"
                title={`Accept the suggested wires${key('Enter')}`}
                onClick={commitSmartConnect}
              >
                <span className="tool-btn__label">Accept</span>
              </button>
              <button
                type="button"
                className="tool-btn"
                title={`Discard the suggestion${key('Esc')}`}
                onClick={() => {
                  setSmartConnect(null);
                  drawRef.current();
                }}
              >
                <span className="tool-btn__label">Cancel</span>
              </button>
            </div>
          )}

          {/* Mobile only: power, run, undo and redo must never scroll out of
              reach, and the toolbar is a scrolling row. Floating over the
              canvas costs no layout height. */}
          {compact && (
            <div
              className="circuit-quick"
              role="toolbar"
              aria-label="Quick actions"
              data-tour="sim"
            >
              <ToolBtn
                icon="power"
                tool="power"
                active={powered}
                disabled={lessonPlaying}
                title={`${powered ? 'Power off' : 'Power on'}${key('Space')}`}
                onClick={() => store.getState().power()}
              >
                {powered ? 'Power off' : 'Power on'}
              </ToolBtn>
              <ToolBtn
                icon={running ? 'pause' : 'run'}
                tool="run"
                active={running}
                disabled={!powered}
                title={running ? 'Pause' : 'Run'}
                onClick={() => store.getState().toggleRun()}
              >
                {running ? 'Pause' : 'Run'}
              </ToolBtn>
              {pausedSim && (
                <>
                  <ToolBtn
                    icon="step"
                    disabled={!canStep}
                    title={gateStepTitle}
                    onClick={() => store.getState().gateStep()}
                  >
                    Gate step
                  </ToolBtn>
                  <ToolBtn
                    icon="settle"
                    disabled={!canSettle}
                    title={settleTitle}
                    onClick={() => store.getState().settle()}
                  >
                    Settle
                  </ToolBtn>
                </>
              )}
              <ToolBtn
                icon="undo"
                title="Undo"
                disabled={lessonPlaying || !store.getState().canUndo()}
                onClick={() => store.getState().undo()}
              >
                Undo
              </ToolBtn>
              <ToolBtn
                icon="redo"
                title="Redo"
                disabled={lessonPlaying || !store.getState().canRedo()}
                onClick={() => store.getState().redo()}
              >
                Redo
              </ToolBtn>
              {powered && (
                <span className="circuit-quick__status" title={simStatusTitle}>
                  {simStatus}
                </span>
              )}
            </div>
          )}
          {/* A rotated phone's panel is a scrolling column that would clip this, so it sits
              beside the column instead. CSS shows one of the two copies. */}
          {compact && powered && (
            <span className="circuit-quick-status" title={simStatusTitle}>
              {simStatus}
            </span>
          )}
          {/* A pending suggestion has its own controls, and the selection that
              raised it is still set, so both bars showed at once with the
              suggestion sitting on top of the one that started it. */}
          {/* Nothing that edits the board is offered while it is powered. Tapping
              a switch to drive it selected it too, so Delete and the rest
              appeared over a board that cannot be edited at all. */}
          {/* A selection left from earlier taps kept the bar up over an open
              overlay, covering its Done row on a narrow phone. */}
          <SelectionActionBar
            visible={
              coarse &&
              selection.size > 0 &&
              connectPairs === 0 &&
              !powered &&
              !lessonPlaying &&
              !styleEdit &&
              !clockEdit &&
              !patternEdit &&
              !paramEdit
            }
          />
          {staReport &&
            activeTab.kind === 'board' &&
            (() => {
              const data = buildStaOverlay(
                store.getState().board,
                staReport.compiled,
                staReport.report,
                selection,
              );
              return data ? (
                <StaCard
                  path={data.path}
                  sequential={staReport.report.sequential}
                  directionBreaks={staReport.report.directionBreaks}
                  parts={staReport.report.parts}
                  column={timing.datasheet}
                  vendor={timing.vendor}
                  onClose={() => store.getState().clearSta()}
                />
              ) : null;
            })()}
          {clockEdit && (
            <div
              ref={clockEditBoxRef}
              className="circuit-clock-edit"
              style={{ left: clockEdit.screen.x, top: clockEdit.screen.y }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') commitClockEdit();
                else if (e.key === 'Escape') setClockEdit(null);
              }}
            >
              <label>
                name
                <input
                  type="text"
                  className={clockEdit.flash ? 'circuit-pin-rename--warn' : undefined}
                  value={clockEdit.name}
                  placeholder={clockEdit.id}
                  onChange={(e) =>
                    setClockEdit({ ...clockEdit, name: e.target.value, flash: false })
                  }
                />
              </label>
              <label>
                period
                <input
                  autoFocus
                  type="number"
                  min={0.002}
                  step={1}
                  value={clockEdit.periodNs}
                  onChange={(e) =>
                    setClockEdit({ ...clockEdit, periodNs: Number(e.target.value) || 0 })
                  }
                />
                ns
              </label>
              <label>
                duty
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={clockEdit.dutyPct}
                  onChange={(e) =>
                    setClockEdit({ ...clockEdit, dutyPct: Number(e.target.value) || 50 })
                  }
                />
                %
              </label>
              <label>
                phase
                <input
                  type="number"
                  min={0}
                  value={clockEdit.phaseNs}
                  onChange={(e) =>
                    setClockEdit({ ...clockEdit, phaseNs: Number(e.target.value) || 0 })
                  }
                />
                ns
              </label>
              <span className="circuit-clock-edit__hint">Enter saves · Esc cancels</span>
            </div>
          )}
          {patternEdit && (
            <div
              ref={patternEditBoxRef}
              className="circuit-clock-edit"
              style={{ left: patternEdit.screen.x, top: patternEdit.screen.y }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') commitPatternEdit();
                else if (e.key === 'Escape') setPatternEdit(null);
              }}
            >
              {(
                [
                  ['name', 'name', 'text', ''],
                  ['width', 'width', 'number', 'bits'],
                  ['values', 'values', 'text', 'hex'],
                  ['stepNs', 'each lasts', 'number', 'ns'],
                ] as const
              ).map(([field, caption, type, unit]) => (
                <label key={field}>
                  {caption}
                  <input
                    type={type}
                    autoFocus={field === 'values'}
                    className={
                      [
                        field === 'values' ? 'circuit-clock-edit__wide' : '',
                        patternEdit.flash === field ? 'circuit-pin-rename--warn' : '',
                      ]
                        .filter(Boolean)
                        .join(' ') || undefined
                    }
                    value={patternEdit[field]}
                    placeholder={field === 'name' ? patternEdit.id : undefined}
                    {...(field === 'width' ? { min: 1, max: MAX_WIDTH, step: 1 } : {})}
                    {...(field === 'stepNs' ? { min: 0.002, step: 'any' } : {})}
                    onChange={(e) =>
                      setPatternEdit({ ...patternEdit, [field]: e.target.value, flash: undefined })
                    }
                  />
                  {unit}
                </label>
              ))}
              <label>
                after the last
                <select
                  className="select"
                  value={patternEdit.after}
                  onChange={(e) =>
                    setPatternEdit({
                      ...patternEdit,
                      after: e.target.value === 'hold' ? 'hold' : 'repeat',
                    })
                  }
                >
                  <option value="repeat">repeat</option>
                  <option value="hold">hold last</option>
                </select>
              </label>
              <label>
                advance on
                <select
                  className="select"
                  value={patternEdit.clocked ? 'clk' : 'time'}
                  onChange={(e) =>
                    setPatternEdit({ ...patternEdit, clocked: e.target.value === 'clk' })
                  }
                >
                  <option value="time">time only</option>
                  <option value="clk">rising edge of clk</option>
                </select>
              </label>
              <span className="circuit-clock-edit__hint">Enter saves · Esc cancels</span>
            </div>
          )}
          {styleEdit && (
            <div
              ref={styleEditBoxRef}
              className="circuit-param-edit"
              tabIndex={-1}
              style={{ left: styleEdit.screen.x, top: styleEdit.screen.y }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') commitStyleEdit();
                else if (e.key === 'Escape') setStyleEdit(null);
              }}
            >
              {styleEdit.kind === 'group' ? (
                <>
                  <label>
                    name
                    <input
                      type="text"
                      autoFocus={!powered}
                      disabled={powered}
                      title={
                        powered ? 'Power off to rename: the name is in every net path' : undefined
                      }
                      className={styleEdit.flash ? 'circuit-pin-rename--warn' : undefined}
                      value={styleEdit.name}
                      onChange={(e) =>
                        setStyleEdit({ ...styleEdit, name: e.target.value, flash: false })
                      }
                    />
                  </label>
                  <ColorSwatches
                    value={styleEdit.color}
                    noneLabel="plain"
                    onPick={(color) => setStyleEdit({ ...styleEdit, color })}
                  />
                  <label>
                    title tab
                    <input
                      type="checkbox"
                      disabled={!styleEdit.color}
                      checked={styleEdit.tab && !!styleEdit.color}
                      onChange={(e) => setStyleEdit({ ...styleEdit, tab: e.target.checked })}
                    />
                  </label>
                </>
              ) : (
                <>
                  <span>
                    {styledWireIds(styleEdit).size > 1
                      ? `wire colour, ${styledWireIds(styleEdit).size} wires`
                      : 'wire colour'}
                  </span>
                  <ColorSwatches
                    value={styleEdit.color}
                    noneLabel="none"
                    onPick={(color) => setStyleEdit({ ...styleEdit, color })}
                  />
                  {styleEdit.netIds.size > styleEdit.ids.size && (
                    <label>
                      whole net
                      <input
                        type="checkbox"
                        checked={styleEdit.wholeNet}
                        onChange={(e) => setStyleEdit({ ...styleEdit, wholeNet: e.target.checked })}
                      />
                    </label>
                  )}
                </>
              )}
              <div className="circuit-param-edit__actions">
                <span className="circuit-param-edit__hint">Enter saves · Esc cancels</span>
                <button type="button" className="tool-btn" onClick={commitStyleEdit}>
                  Done
                </button>
              </div>
            </div>
          )}
          {paramEdit && (
            <div
              ref={paramEditBoxRef}
              className={`circuit-param-edit${paramShake ? ' circuit-param-edit--shake' : ''}`}
              style={{ left: paramEdit.screen.x, top: paramEdit.screen.y }}
              // A disabled control fires no events of its own, so the box
              // catches the press and answers for whichever greyed field the
              // pointer actually landed on.
              onPointerDownCapture={(e) => {
                const el = (e.target as HTMLElement).closest(
                  'input, select, textarea',
                ) as HTMLInputElement | null;
                if (!el?.disabled) return;
                reportBlocked('powered-param', [paramEdit.id]);
                setParamShake(true);
                if (paramShakeTimerRef.current !== null) clearTimeout(paramShakeTimerRef.current);
                paramShakeTimerRef.current = setTimeout(() => {
                  setParamShake(false);
                  paramShakeTimerRef.current = null;
                }, 240);
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') commitParamEdit();
                else if (e.key === 'Escape') cancelParamEdit();
              }}
            >
              {paramEdit.name !== undefined && (
                <label>
                  name
                  <textarea
                    disabled={powered}
                    autoFocus
                    rows={paramEdit.name.split('\n').length}
                    className={`circuit-param-edit__name${
                      paramEdit.flash ? ' circuit-pin-rename--warn' : ''
                    }`}
                    value={paramEdit.name}
                    placeholder={paramEdit.id}
                    onChange={(e) => {
                      const value = e.target.value;
                      setParamEdit((cur) => (cur ? { ...cur, name: value, flash: false } : cur));
                    }}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter') return;
                      // Shift+Enter is the newline; plain Enter keeps its
                      // meaning everywhere else in the editor and commits, so
                      // it must not also leave a newline in the field.
                      if (e.shiftKey && CAPTION_KINDS.has(paramEdit.kind)) e.stopPropagation();
                      else e.preventDefault();
                    }}
                  />
                </label>
              )}
              {paramEdit.width !== undefined && paramEditFieldVisible(paramEdit, 'width') && (
                <label>
                  width
                  <input
                    autoFocus={paramEdit.name === undefined}
                    type="number"
                    min={1}
                    max={MAX_WIDTH}
                    className={paramEdit.flash ? 'circuit-pin-rename--warn' : undefined}
                    value={paramEdit.width}
                    onChange={(e) => {
                      const width = Number(e.target.value);
                      setParamEdit((cur) => (cur ? { ...cur, width, flash: false } : cur));
                    }}
                    {...paramEditFocusHandlers(setParamEdit, 'width', paramEdit.kind)}
                  />
                  bits
                </label>
              )}
              {paramEdit.kind === 'toggle' && paramEditFieldVisible(paramEdit, 'initial') && (
                <label>
                  initial
                  <input
                    type="number"
                    min={0}
                    value={paramEdit.initial ?? 0}
                    onChange={(e) => {
                      const initial = Number(e.target.value);
                      setParamEdit((cur) => (cur ? { ...cur, initial, flash: false } : cur));
                    }}
                    {...paramEditFocusHandlers(setParamEdit, 'initial', paramEdit.kind)}
                  />
                </label>
              )}
              {paramEdit.kind === 'constant' && paramEditFieldVisible(paramEdit, 'value') && (
                <label>
                  value
                  <input
                    type="text"
                    className={paramEdit.flash ? 'circuit-pin-rename--warn' : undefined}
                    value={paramEdit.valueText ?? '0'}
                    placeholder="decimal or 0x hex"
                    onChange={(e) => {
                      const valueText = e.target.value;
                      setParamEdit((cur) => (cur ? { ...cur, valueText, flash: false } : cur));
                    }}
                    {...paramEditFocusHandlers(setParamEdit, 'value', paramEdit.kind)}
                  />
                </label>
              )}
              {paramEdit.kind === 'decoder' && (
                <>
                  {paramEditFieldVisible(paramEdit, 'addressBits') && (
                    <label>
                      address bits
                      <input
                        autoFocus
                        type="number"
                        min={1}
                        max={4}
                        className={paramEdit.flash ? 'circuit-pin-rename--warn' : undefined}
                        value={paramEdit.inputs ?? 2}
                        onChange={(e) => {
                          const inputs = Number(e.target.value);
                          setParamEdit((cur) => (cur ? { ...cur, inputs, flash: false } : cur));
                        }}
                        {...paramEditFocusHandlers(setParamEdit, 'addressBits', paramEdit.kind)}
                      />
                    </label>
                  )}
                  {paramEditFieldVisible(paramEdit, 'hasEnable') && (
                    <label>
                      enable pin
                      <input
                        type="checkbox"
                        checked={!!paramEdit.hasEnable}
                        onChange={(e) => {
                          const hasEnable = e.target.checked;
                          setParamEdit((cur) => (cur ? { ...cur, hasEnable } : cur));
                        }}
                        {...paramEditFocusHandlers(setParamEdit, 'hasEnable', paramEdit.kind)}
                      />
                    </label>
                  )}
                </>
              )}
              {paramEdit.kind === 'ram' && paramEditFieldVisible(paramEdit, 'addressBits') && (
                <label>
                  address bits
                  <input
                    type="number"
                    min={1}
                    max={RAM_MAX_ADDRESS_BITS}
                    className={paramEdit.flash ? 'circuit-pin-rename--warn' : undefined}
                    value={paramEdit.inputs ?? RAM_DEFAULT_ADDRESS_BITS}
                    onChange={(e) => {
                      const inputs = Number(e.target.value);
                      setParamEdit((cur) => (cur ? { ...cur, inputs, flash: false } : cur));
                    }}
                    {...paramEditFocusHandlers(setParamEdit, 'addressBits', paramEdit.kind)}
                  />
                </label>
              )}
              {paramEdit.kind === 'encoder' && paramEditFieldVisible(paramEdit, 'addressBits') && (
                <label>
                  address bits
                  <input
                    autoFocus
                    type="number"
                    min={1}
                    max={4}
                    className={paramEdit.flash ? 'circuit-pin-rename--warn' : undefined}
                    value={paramEdit.inputs ?? 2}
                    onChange={(e) => {
                      const inputs = Number(e.target.value);
                      setParamEdit((cur) => (cur ? { ...cur, inputs, flash: false } : cur));
                    }}
                    {...paramEditFocusHandlers(setParamEdit, 'addressBits', paramEdit.kind)}
                  />
                </label>
              )}
              {paramEdit.kind === 'comparator' &&
                paramEditFieldVisible(paramEdit, 'hasCascade') && (
                  <label>
                    cascade inputs
                    <input
                      type="checkbox"
                      checked={!!paramEdit.hasCascade}
                      onChange={(e) => {
                        const hasCascade = e.target.checked;
                        setParamEdit((cur) => (cur ? { ...cur, hasCascade } : cur));
                      }}
                      {...paramEditFocusHandlers(setParamEdit, 'hasCascade', paramEdit.kind)}
                    />
                  </label>
                )}
              {paramEdit.kind === 'dff' && (
                <>
                  {paramEditCheckbox(paramEdit, 'asyncSet', 'preset pin')}
                  {paramEditCheckbox(paramEdit, 'asyncClear', 'clear pin')}
                </>
              )}
              {paramEdit.kind === 'register' &&
                paramEditCheckbox(paramEdit, 'outputEnable', 'output enable')}
              {paramEdit.kind === 'spdt' && paramEditFieldVisible(paramEdit, 'position') && (
                <label>
                  starts at
                  <select
                    className="select"
                    value={paramEdit.position ?? 'a'}
                    onChange={(e) => {
                      const position = e.target.value === 'b' ? 'b' : 'a';
                      setParamEdit((cur) => (cur ? { ...cur, position } : cur));
                    }}
                    {...paramEditFocusHandlers(setParamEdit, 'position', paramEdit.kind)}
                  >
                    <option value="a">A</option>
                    <option value="b">B</option>
                  </select>
                </label>
              )}
              {(paramEdit.kind === 'button' || paramEdit.kind === 'spdt') &&
                paramEditCheckbox(paramEdit, 'bounce', 'contact bounce')}
              {paramEdit.kind === 'button' &&
                paramEditCheckbox(paramEdit, 'toGround', 'contact to GND')}
              {paramEdit.kind === 'timer555' && paramEdit.timer && (
                <TimerFields
                  fields={paramEdit.timer}
                  flash={!!paramEdit.flash}
                  visible={(key) => paramEditFieldVisible(paramEdit, key)}
                  focusProps={(key) => paramEditFocusHandlers(setParamEdit, key, paramEdit.kind)}
                  onChange={(timer) =>
                    setParamEdit((cur) => (cur ? { ...cur, timer, flash: false } : cur))
                  }
                  onSlide={(key, ohms) =>
                    store.getState().previewComponentParams(paramEdit.id, { [key]: ohms })
                  }
                  onSlideEnd={(key, ohms) =>
                    store
                      .getState()
                      .setComponentParamsBatch([{ id: paramEdit.id, params: { [key]: ohms } }])
                  }
                />
              )}
              {paramEdit.kind === 'srlatch' && paramEditFieldVisible(paramEdit, 'form') && (
                <label>
                  form
                  <select
                    className="select"
                    value={paramEdit.form ?? 'nor'}
                    onChange={(e) => {
                      const form = e.target.value === 'nand' ? 'nand' : 'nor';
                      setParamEdit((cur) => (cur ? { ...cur, form } : cur));
                    }}
                    {...paramEditFocusHandlers(setParamEdit, 'form', paramEdit.kind)}
                  >
                    <option value="nor">NOR, inputs active high</option>
                    <option value="nand">NAND, inputs active low</option>
                  </select>
                </label>
              )}
              {(paramEdit.kind === 'counter' || paramEdit.kind === 'shiftreg') && (
                <>
                  {paramEditFieldVisible(paramEdit, 'clear') && (
                    <label>
                      clear
                      <select
                        className="select"
                        value={paramEdit.clear ?? 'none'}
                        onChange={(e) => {
                          const v = e.target.value;
                          const clear: ClearMode = v === 'sync' || v === 'async' ? v : 'none';
                          setParamEdit((cur) => (cur ? { ...cur, clear } : cur));
                        }}
                        {...paramEditFocusHandlers(setParamEdit, 'clear', paramEdit.kind)}
                      >
                        <option value="none">none</option>
                        <option value="sync">synchronous</option>
                        <option value="async">asynchronous</option>
                      </select>
                    </label>
                  )}
                  {paramEditCheckbox(paramEdit, 'hasLoad', 'load pins')}
                  {paramEdit.kind === 'counter' &&
                    paramEdit.hasEnable !== undefined &&
                    paramEditCheckbox(paramEdit, 'hasEnable', 'enable pin')}
                  {paramEdit.kind === 'shiftreg' &&
                    paramEditCheckbox(paramEdit, 'parallelOut', 'parallel out')}
                </>
              )}
              {(paramEdit.kind === 'mux' || paramEdit.kind === 'demux') && (
                <>
                  {paramEditFieldVisible(paramEdit, 'selectBits') && (
                    <label>
                      select bits
                      <input
                        autoFocus
                        type="number"
                        min={1}
                        max={4}
                        className={paramEdit.flash ? 'circuit-pin-rename--warn' : undefined}
                        value={paramEdit.inputs ?? 2}
                        onChange={(e) => {
                          const inputs = Number(e.target.value);
                          setParamEdit((cur) => (cur ? { ...cur, inputs, flash: false } : cur));
                        }}
                        {...paramEditFocusHandlers(setParamEdit, 'selectBits', paramEdit.kind)}
                      />
                    </label>
                  )}
                  {paramEditFieldVisible(paramEdit, 'hasEnable') && (
                    <label>
                      enable pin
                      <input
                        type="checkbox"
                        checked={!!paramEdit.hasEnable}
                        onChange={(e) => {
                          const hasEnable = e.target.checked;
                          setParamEdit((cur) => (cur ? { ...cur, hasEnable } : cur));
                        }}
                        {...paramEditFocusHandlers(setParamEdit, 'hasEnable', paramEdit.kind)}
                      />
                    </label>
                  )}
                  {paramEditFieldVisible(paramEdit, 'selSide') && (
                    <label>
                      select pins
                      <select
                        value={paramEdit.selSide === 'top' ? 'top' : 'bottom'}
                        onChange={(e) => {
                          const selSide = e.target.value === 'top' ? 'top' : 'bottom';
                          setParamEdit((cur) => (cur ? { ...cur, selSide } : cur));
                        }}
                        {...paramEditFocusHandlers(setParamEdit, 'selSide', paramEdit.kind)}
                      >
                        <option value="bottom">bottom</option>
                        <option value="top">top</option>
                      </select>
                    </label>
                  )}
                </>
              )}
              {paramEdit.kind === 'led' && (
                <>
                  {paramEditFieldVisible(paramEdit, 'color') && (
                    <label>
                      colour
                      <select
                        className="select"
                        value={paramEdit.color ?? 'red'}
                        onChange={(e) => {
                          const color = e.target.value as LedColor;
                          setParamEdit((cur) => (cur ? { ...cur, color, flash: false } : cur));
                        }}
                        {...paramEditFocusHandlers(setParamEdit, 'color', paramEdit.kind)}
                      >
                        {LED_COLORS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {paramEditFieldVisible(paramEdit, 'shape') && (
                    <label>
                      shape
                      <select
                        className="select"
                        value={paramEdit.shape ?? 'symbol'}
                        onChange={(e) => {
                          const shape = e.target.value as LedShape;
                          setParamEdit((cur) => (cur ? { ...cur, shape, flash: false } : cur));
                        }}
                        {...paramEditFocusHandlers(setParamEdit, 'shape', paramEdit.kind)}
                      >
                        <option value="symbol">diode</option>
                        <option value="round">round</option>
                      </select>
                    </label>
                  )}
                  {paramEditCheckbox(paramEdit, 'activeLow', 'active low (anode to VCC)')}
                </>
              )}
              {paramEdit.kind === 'sevenseg' && (
                <>
                  {paramEditFieldVisible(paramEdit, 'color') && (
                    <label>
                      colour
                      <select
                        className="select"
                        value={paramEdit.color ?? 'red'}
                        onChange={(e) => {
                          const color = e.target.value as LedColor;
                          setParamEdit((cur) => (cur ? { ...cur, color, flash: false } : cur));
                        }}
                        {...paramEditFocusHandlers(setParamEdit, 'color', paramEdit.kind)}
                      >
                        {LED_COLORS.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {paramEditFieldVisible(paramEdit, 'common') && (
                    <label>
                      common
                      <select
                        className="select"
                        value={paramEdit.common ?? 'cathode'}
                        onChange={(e) => {
                          const common = e.target.value === 'anode' ? 'anode' : 'cathode';
                          setParamEdit((cur) => (cur ? { ...cur, common, flash: false } : cur));
                        }}
                        {...paramEditFocusHandlers(setParamEdit, 'common', paramEdit.kind)}
                      >
                        <option value="cathode">cathode</option>
                        <option value="anode">anode</option>
                      </select>
                    </label>
                  )}
                </>
              )}
              {VARIABLE_ARITY_GATES.has(paramEdit.kind) && paramEdit.swapKind !== undefined && (
                <label>
                  gate
                  <select
                    className="select"
                    value={paramEdit.swapKind}
                    onChange={(e) => {
                      const swapKind = e.target.value;
                      setParamEdit((cur) => (cur ? { ...cur, swapKind, flash: false } : cur));
                    }}
                  >
                    {SWAPPABLE_GATE_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {k.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {VARIABLE_ARITY_GATES.has(paramEdit.kind) &&
                paramEditFieldVisible(paramEdit, 'inputs') && (
                  <label>
                    inputs
                    <input
                      autoFocus={paramEdit.name === undefined}
                      type="number"
                      min={2}
                      max={8}
                      className={paramEdit.flash ? 'circuit-pin-rename--warn' : undefined}
                      value={paramEdit.inputs ?? 2}
                      onChange={(e) => {
                        const inputs = Number(e.target.value);
                        setParamEdit((cur) => (cur ? { ...cur, inputs, flash: false } : cur));
                      }}
                      {...paramEditFocusHandlers(setParamEdit, 'inputs', paramEdit.kind)}
                    />
                  </label>
                )}
              {/* One checkbox per pinView-capable group (gate letters/y,
                  mux/demux's select/data-or-per-line groups, decoder's
                  sel/outputs, encoder's inputs/y, toggle/led/probe's y/a) --
                  candidates come from pinViewGroupsFor against the overlay's
                  own live field values, so the list tracks arity/width/size
                  edits made earlier in this same open overlay. Uses the
                  functional setState form throughout (not a captured
                  `paramEdit` spread): toggling several checkboxes in one
                  popup session fires several onChange calls back-to-back,
                  and a stale closure over `paramEdit` would silently drop
                  all but the last one. */}
              {pinViewGroupsFor(paramEdit.kind, paramEditPinViewParams(paramEdit)).length > 0 && (
                <div className="circuit-param-edit__pinview">
                  {pinViewGroupsFor(paramEdit.kind, paramEditPinViewParams(paramEdit)).map(
                    (grp) => (
                      <label key={grp.key}>
                        {grp.label}: single bus pin
                        <input
                          type="checkbox"
                          disabled={powered}
                          checked={(paramEdit.pinView ?? {})[grp.key] === 'collapsed'}
                          onChange={(e) => {
                            const state = e.target.checked ? 'collapsed' : 'expanded';
                            setParamEdit((cur) =>
                              cur ? { ...cur, pinView: { ...cur.pinView, [grp.key]: state } } : cur,
                            );
                          }}
                        />
                      </label>
                    ),
                  )}
                </div>
              )}
              <span className="circuit-param-edit__hint">Enter saves · Esc cancels</span>
            </div>
          )}
        </div>
        {!compact &&
          (editingLesson ? (
            <div className="ws-view" data-ws-view="insp">
              <LessonInspector />
            </div>
          ) : (
            <LessonPanel />
          ))}
        {editingLesson && !compact && <LessonWorkspace />}
      </div>

      <WaveformPanel rootRef={wavePanelRef} viewOnly={viewOnly} />
      {compact && <LessonPanel />}

      {building && (
        <BuildCircuitDialog
          key={building.expression ?? ''}
          {...(building.expression ? { initialExpression: building.expression } : {})}
          onBuild={(netlist, name) => {
            if (buildBlockReason) return reportBlocked(buildBlockReason);
            const group = store
              .getState()
              .commitSynthesis(circuitFromNetlist(netlist, freeSpot()), name);
            // Nothing landed, so the dialog stays up with the user's work in it.
            if (!group) return;
            const st = store.getState();
            // The new circuit lands on a free spot, which is off screen as soon
            // as the board has anything on it.
            st.requestFit();
            // The typed function now exists as a circuit; analyse that.
            useTypedFunction.getState().setSource('board');
            const led = st.board.components.find((c) => c.group === group && c.kind === 'led');
            if (led) setFocusOutputPath(componentPaths(st.board, 'main/').get(led.id));
            setBuilding(null);
          }}
          onClose={() => setBuilding(null)}
        />
      )}
      {fsmReport && <FsmUpdateReportDialog report={fsmReport} onClose={() => setFsmReport(null)} />}
      {unlinkAsk && (
        <UnlinkGroupDialog
          machines={unlinkAsk}
          onUngroup={() => {
            setUnlinkAsk(null);
            store.getState().ungroupSelection();
          }}
          onCancel={() => setUnlinkAsk(null)}
        />
      )}
      {challengeEditor && (
        <ChallengeDialog
          initial={challengeEditor.initial}
          isNew={challengeEditor.isNew}
          onClose={() => useChallengeStore.getState().closeEditor()}
        />
      )}
      {packaging && (
        <PackageDialog
          source={store.getState().activeCircuit()}
          selection={selection}
          chipLib={chipLib}
          {...(() => {
            const st = store.getState();
            const tab = st.tabs.find((t) => t.id === st.activeTabId);
            const def = tab?.kind === 'def' ? chipLib.get(tab.defId) : undefined;
            if (!def || isBuiltinChipDef(def)) return {};
            const startIn = useShellStore.getState().chipsDir ?? boardsDir ?? undefined;
            return {
              openChip: {
                name: def.name,
                onSaveChip: () => void saveOpenChip(def.id, { startIn }),
              },
            };
          })()}
          onClose={() => setPackaging(false)}
        />
      )}
      {importingChip && (
        <ImportChipDialog
          def={importingChip.def}
          onOpen={() => {
            setImportingChip(null);
            openChipFile(importingChip.def, importingChip.file);
          }}
          onPaste={() => {
            setImportingChip(null);
            pasteCircuit(importingChip.def);
          }}
          onCancel={() => setImportingChip(null)}
        />
      )}
      <LabelConflictDialog />
      <CloseTabDialog />
      <ExportDialog />
    </div>
  );
}

/**
 * The canvas a phone's floating quick panel covers: a row takes the top band, a rotated phone's
 * column the left edge and its status pill the top band beside it. One covering half the board
 * or more is ignored, or a fit frames nothing.
 */
function quickPanelInset(
  canvas: HTMLCanvasElement,
  w: number,
  h: number,
): { top: number; left: number } {
  const wrap = canvas.parentElement;
  const quick = wrap?.querySelector('.circuit-quick')?.getBoundingClientRect();
  if (!quick || quick.height === 0) return { top: 0, left: 0 };
  const rect = canvas.getBoundingClientRect();
  const row = quick.width >= quick.height;
  // display: none outside a rotated phone's column, so it measures zero there.
  const pill = wrap?.querySelector('.circuit-quick-status')?.getBoundingClientRect();
  const pillTop = pill && pill.height > 0 ? pill.bottom - rect.top : 0;
  const top = row ? quick.bottom - rect.top : pillTop;
  const left = row ? 0 : quick.right - rect.left;
  return {
    top: top > 0 && top < h / 2 ? top : 0,
    left: left > 0 && left < w / 2 ? left : 0,
  };
}

function ToolBtn(props: {
  active?: boolean;
  disabled?: boolean;
  title?: string;
  icon?: IconName;
  /** Also carried by the mobile quick panel; CSS hides this copy on compact
   *  so the same control is not offered twice. */
  quick?: boolean;
  /** Opens a popup rather than acting, so `active` is styling, not a toggle. */
  menu?: boolean;
  /** Keeps the text beside the icon on a toolbar that is otherwise icon-only:
   *  for a button whose text is a current value, not its own name. */
  labelled?: boolean;
  expanded?: boolean;
  className?: string;
  /** The tutorial points at this control by name. */
  tool?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={['tool-btn', props.labelled ? 'tool-btn--labelled' : '', props.className ?? '']
        .filter(Boolean)
        .join(' ')}
      data-quick={props.quick ? '' : undefined}
      data-tool={props.tool}
      data-active={props.menu && props.active ? '' : undefined}
      aria-pressed={props.menu ? undefined : props.active}
      aria-haspopup={props.menu ? 'menu' : undefined}
      aria-expanded={props.menu ? props.expanded : undefined}
      disabled={props.disabled}
      title={props.title}
      onClick={props.onClick}
    >
      {props.icon && <ToolIcon name={props.icon} />}
      <span className="tool-btn__label">{props.children}</span>
      {props.menu && (
        <span className="tool-btn__caret" aria-hidden="true">
          ▾
        </span>
      )}
    </button>
  );
}

/** A wire handle under a press, with what grabbing it needs. */
type Grab =
  | (HandleHit & { kind: 'junction'; junction: Junction })
  | (HandleHit & { kind: 'freeEnd'; wire: Wire; end: 'a' | 'b' })
  | (HandleHit & { kind: 'busLabel'; wire: Wire })
  | (HandleHit & { kind: 'corner'; wire: Wire; idx: number; displayPts: Vec2[] })
  | (HandleHit & { kind: 'segment' | 'dot'; wire: Wire; seg: number });

// First wiring click: nearest free pin of any direction.
function nearestFree(
  targets: PinTarget[],
  cursor: Vec2,
  scale: number,
  baseRadius = LOOSE_HIT_RADIUS,
): PinTarget | null {
  const radius = baseRadius * scale;
  let best: PinTarget | null = null;
  let bestDist = Infinity;
  for (const t of targets) {
    if (!t.free) continue;
    const d = Math.hypot(t.worldPos.x - cursor.x, t.worldPos.y - cursor.y);
    if (d < radius && d < bestDist) {
      best = t;
      bestDist = d;
    }
  }
  return best;
}

// Any pin at all near the cursor, ignoring direction/width/occupancy --
// distinguishes "clicked on an incompatible pin" (nothing should happen, the
// pin isn't a valid completion target) from "clicked on empty space" (P1.6's
// add-a-bend fallback), which `nearestCompatiblePin`'s own filtering can't
// tell apart on its own since an incompatible pin just doesn't show up there.
function nearestAnyPin(targets: PinTarget[], cursor: Vec2, scale: number): PinTarget | undefined {
  const radius = LOOSE_HIT_RADIUS * scale;
  let best: PinTarget | undefined;
  let bestDist = Infinity;
  for (const t of targets) {
    const d = Math.hypot(t.worldPos.x - cursor.x, t.worldPos.y - cursor.y);
    if (d < radius && d < bestDist) {
      best = t;
      bestDist = d;
    }
  }
  return best;
}

/** A tap back on the pin (or grid point) the pending wire started from. */
function tapsWireStart(
  from: WiringStart,
  targets: PinTarget[],
  tap: Vec2,
  grid: number,
  scale: number,
): boolean {
  // Under half a step: a tap meant for the neighbouring grid point must not discard the wire.
  if (isFreeStart(from) || isOnWireStart(from))
    return Math.hypot(tap.x - from.worldPos.x, tap.y - from.worldPos.y) < grid / 2;
  const pin = nearestAnyPin(targets, tap, scale);
  return pin?.componentId === from.componentId && pin.pinName === from.pinName;
}
