import { useEffect, useRef, useState } from 'react';
import { renameState, setArrowLabel, type EditResult } from '../../core/fsm/edit';
import type { Machine } from '../../core/fsm/types';
import { LABEL_FONT, arrowEditText, layoutMachine } from '../../render/fsm/geometry';
import { worldToScreen, type Vec2, type Viewport } from '../../render/scene';
import { arrowLabelMeaning } from './statesPanelModel';
import { useStatesStore } from './statesStore';

export interface CanvasEdit {
  tabId: string;
  kind: 'state' | 'arrow';
  id: string;
}

/** Smallest box text, CSS px: a phone's browser zooms the page into smaller fields. */
const MIN_FONT_PX = 16;
/** Keeps the box this far inside the canvas edges, CSS px. */
const EDGE = 8;

const machineOf = (tabId: string): Machine | null =>
  useStatesStore.getState().tabs[tabId]?.machine ?? null;

const exists = (m: Machine | null, e: CanvasEdit): boolean =>
  !!m &&
  (e.kind === 'arrow' ? m.arrows.some((a) => a.id === e.id) : m.states.some((s) => s.id === e.id));

function startText(m: Machine, e: CanvasEdit): string {
  if (e.kind === 'state') return m.states.find((s) => s.id === e.id)?.name ?? '';
  const a = m.arrows.find((x) => x.id === e.id);
  return a ? arrowEditText(m, a) : '';
}

function applyEdit(e: CanvasEdit, text: string): (m: Machine) => EditResult {
  return e.kind === 'arrow'
    ? (m) => setArrowLabel(m, e.id, text)
    : (m) => renameState(m, e.id, text.trim());
}

/** What the typed text means in the course notation, or why it cannot be read. */
function describe(
  m: Machine,
  e: CanvasEdit,
  text: string,
  compact = false,
): { ok: boolean; text: string } {
  if (e.kind === 'state') {
    const r = renameState(m, e.id, text.trim());
    return r.ok
      ? {
          ok: true,
          text: compact
            ? 'Done to rename, tap the diagram to cancel'
            : 'Enter to rename, Esc to cancel',
        }
      : { ok: false, text: r.error };
  }
  const r = arrowLabelMeaning(m, text);
  return r.ok ? { ok: true, text: `means ${r.meaning}` } : { ok: false, text: r.error };
}

function anchorOf(m: Machine, e: CanvasEdit, textScale: number): Vec2 | null {
  if (e.kind === 'state') {
    const s = m.states.find((x) => x.id === e.id);
    return s ? { x: s.x, y: s.y } : null;
  }
  const g = layoutMachine(m, textScale).arrows.find((a) => a.id === e.id);
  if (!g) return null;
  const b = g.labelBox;
  return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : g.handle;
}

interface Props {
  edit: CanvasEdit;
  viewport: Viewport;
  /** Changes on every pan and zoom so the box re-renders at its label. */
  viewTick: number;
  size: { w: number; h: number };
  textScale: number;
  compact: boolean;
  onClose(): void;
}

/** The text box over a label or a state name; on a phone, a bar along the canvas bottom. */
export function CanvasEditor({ edit, viewport, size, textScale, compact, onClose }: Props) {
  const machine = useStatesStore((s) => s.tabs[edit.tabId]?.machine ?? null);
  const [text, setText] = useState(() => {
    const m = machineOf(edit.tabId);
    return m ? startText(m, edit) : '';
  });
  const textRef = useRef(text);
  textRef.current = text;
  const doneRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  /** Commits when the text reads; with `discardBad`, a bad text closes with a notice instead. */
  const commit = (discardBad: boolean): boolean => {
    if (doneRef.current) return true;
    const m = machineOf(edit.tabId);
    if (!exists(m, edit)) {
      doneRef.current = true;
      return true;
    }
    const s = useStatesStore.getState();
    if (s.active !== edit.tabId) return true;
    const verdict = describe(m!, edit, textRef.current);
    if (!verdict.ok && !discardBad) return false;
    doneRef.current = true;
    if (verdict.ok) s.edit(applyEdit(edit, textRef.current));
    else s.setNotice(`Not saved: ${verdict.text}`);
    return true;
  };
  const commitRef = useRef(commit);
  commitRef.current = commit;

  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    const input = inputRef.current;
    input?.focus();
    input?.select();
    // A workbench switch unmounts the box without a blur: keep what was typed if it reads.
    // Deferred, so StrictMode's rehearsal unmount (remounted at once) commits nothing.
    return () => {
      mountedRef.current = false;
      queueMicrotask(() => {
        if (!mountedRef.current) commitRef.current(true);
      });
    };
  }, []);

  if (!machine) return null;
  const verdict = describe(machine, edit, text, compact);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // The box owns its keys: no tool, step, reveal or theme key may see them.
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (commit(false)) onClose();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      doneRef.current = true;
      onClose();
    }
  };
  // Desktop: a press elsewhere commits. Phone: Done commits and a canvas tap cancels, since a
  // tap meant for the diagram must not save a half-typed label.
  const onBlur = () => {
    if (compact) doneRef.current = true;
    else commit(true);
    onClose();
  };

  const input = (
    <input
      ref={inputRef}
      className="states-editor__input"
      value={text}
      size={Math.max(6, text.length + 2)}
      aria-label={edit.kind === 'arrow' ? 'Arrow label' : 'State name'}
      aria-invalid={!verdict.ok}
      autoComplete="off"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="done"
      onChange={(e) => setText(e.target.value)}
      onKeyDown={onKeyDown}
      onBlur={onBlur}
    />
  );
  const hint = (
    <span className={`states-editor__hint${verdict.ok ? '' : ' states-editor__hint--bad'}`}>
      {verdict.text}
    </span>
  );

  if (compact) {
    const what =
      edit.kind === 'arrow'
        ? `Arrow, inputs: ${machine.inputs.join(', ') || 'none'}`
        : 'State name';
    return (
      <div
        className="states-editbar"
        onPointerDown={(e) => {
          e.stopPropagation();
          // A tap on the bar's own text keeps the field focused, so typing is not thrown away.
          if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
        }}
      >
        <span className="states-editbar__what">{what}</span>
        <span className="states-editbar__row">
          {input}
          <button
            type="button"
            className="tool-btn"
            // Pressing the button must not blur the field first and commit twice.
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              if (commit(false)) onClose();
            }}
          >
            Done
          </button>
        </span>
        {hint}
      </div>
    );
  }

  const at = anchorOf(machine, edit, textScale);
  if (!at) return null;
  const p = worldToScreen(viewport, at);
  const left = Math.min(Math.max(p.x, EDGE), size.w - EDGE);
  const top = Math.min(Math.max(p.y, EDGE), size.h - EDGE);
  const fontPx = Math.max(MIN_FONT_PX, LABEL_FONT * textScale * viewport.zoom);
  return (
    <div className="states-editor" style={{ left, top, fontSize: fontPx }}>
      {input}
      {hint}
    </div>
  );
}
