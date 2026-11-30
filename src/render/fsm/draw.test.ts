import { describe, expect, it, vi } from 'vitest';
import { snailMachine, trafficLightMachine } from '../../core/fsm/examples';
import type { Machine } from '../../core/fsm/types';
import type { Theme } from '../theme';
import { makeTestTheme } from '../theme.fixture';
import { diagramTextScale, drawMachine, type MachineScene } from './draw';

interface Recorder {
  ctx: CanvasRenderingContext2D;
  calls: { name: string; args: unknown[]; state: Record<string, unknown> }[];
}

/** Records every call with the style state at the time, so a test can ask what was drawn how. */
function recorder(): Recorder {
  const state: Record<string, unknown> = {};
  const calls: Recorder['calls'] = [];
  const ctx = new Proxy(state, {
    get: (t, k: string) => {
      if (k in t) return t[k];
      if (k === 'measureText') return (s: string) => ({ width: s.length * 7 });
      return vi.fn((...args: unknown[]) => calls.push({ name: k, args, state: { ...state } }));
    },
    set: (t, k: string, v) => {
      t[k] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

function scene(m: Machine, over: Partial<MachineScene> = {}): MachineScene {
  return {
    machine: m,
    codes: new Map(m.states.map((s, i) => [s.id, i.toString(2).padStart(2, '0')])),
    current: m.reset,
    lastArrow: null,
    selection: null,
    failing: new Set(),
    badArrows: new Set(),
    viewport: { panX: 0, panY: 0, zoom: 1 },
    size: { w: 800, h: 600 },
    scale: 1,
    ...over,
  };
}

const dark = (): Theme =>
  makeTestTheme({
    name: 'dark',
    appearance: 'dark',
    colors: { ...makeTestTheme().colors, ink: '#eee' },
  });

describe('drawMachine', () => {
  it.each([
    ['light', makeTestTheme()],
    ['dark', dark()],
  ])('draws Moore and Mealy machines in %s', (_n, theme) => {
    for (const m of [trafficLightMachine(), snailMachine()])
      expect(() => drawMachine(recorder().ctx, scene(m), theme)).not.toThrow();
  });

  it('writes names, Moore outputs and codes', () => {
    const r = recorder();
    drawMachine(r.ctx, scene(trafficLightMachine()), makeTestTheme());
    const texts = r.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0]);
    expect(texts).toEqual(expect.arrayContaining(['S0', 'LA=00 LB=10', '00', "TA'", 'Reset']));
  });

  it('skips codes when the encoding is invalid', () => {
    const r = recorder();
    drawMachine(r.ctx, scene(trafficLightMachine(), { codes: null }), makeTestTheme());
    const texts = r.calls.filter((c) => c.name === 'fillText').map((c) => c.args[0]);
    expect(texts).not.toContain('00');
  });

  it('fills the current state with accent-fill and dashes a bad arrow in warn', () => {
    const theme = makeTestTheme();
    const r = recorder();
    drawMachine(r.ctx, scene(trafficLightMachine(), { badArrows: new Set(['a1']) }), theme);
    expect(
      r.calls.some((c) => c.name === 'fill' && c.state.fillStyle === theme.colors.accentFill),
    ).toBe(true);
    expect(
      r.calls.some((c) => c.name === 'stroke' && c.state.strokeStyle === theme.colors.warn),
    ).toBe(true);
    expect(
      r.calls.some((c) => c.name === 'setLineDash' && (c.args[0] as number[]).length > 0),
    ).toBe(true);
  });

  it('marks a failing state with a warn diamond and the taken arrow in accent', () => {
    const theme = makeTestTheme();
    const r = recorder();
    drawMachine(
      r.ctx,
      scene(trafficLightMachine(), { failing: new Set(['s2']), lastArrow: 'a1' }),
      theme,
    );
    expect(r.calls.some((c) => c.name === 'fill' && c.state.fillStyle === theme.colors.warn)).toBe(
      true,
    );
    expect(
      r.calls.some((c) => c.name === 'stroke' && c.state.strokeStyle === theme.colors.accent),
    ).toBe(true);
  });

  it('draws the bend and end handles only for a selected arrow, and a draft', () => {
    const theme = makeTestTheme();
    const arcs = (s: MachineScene) => {
      const r = recorder();
      drawMachine(r.ctx, s, theme);
      return r.calls.filter((c) => c.name === 'arc').length;
    };
    const t = trafficLightMachine();
    const plain = arcs(scene(t, { current: null }));
    expect(arcs(scene(t, { current: null, selection: { kind: 'arrow', id: 'a1' } }))).toBe(
      plain + 3,
    );
    const r = recorder();
    drawMachine(r.ctx, scene(t, { draft: { from: 's0', to: { x: 400, y: 200 } } }), theme);
    expect(r.calls.some((c) => c.name === 'lineTo' && c.args[0] === 400 && c.args[1] === 200)).toBe(
      true,
    );
  });

  it('scales diagram text in presentation mode only', () => {
    expect(diagramTextScale(makeTestTheme())).toBe(1);
    const t = makeTestTheme();
    expect(diagramTextScale({ ...t, glyphText: t.canvasTextMin * 1.5 })).toBe(1.5);
  });
});
