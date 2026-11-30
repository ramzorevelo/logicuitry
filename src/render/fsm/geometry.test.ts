import { describe, expect, it } from 'vitest';
import { addArrow, blankMachine } from '../../core/fsm/edit';
import { snailMachine, trafficLightMachine } from '../../core/fsm/examples';
import type { Machine } from '../../core/fsm/types';
import {
  FAN_STEP,
  arrowEditText,
  codeLabelAnchor,
  arrowLabelText,
  fanOffsets,
  bendToward,
  bezierAt,
  hitTest,
  layoutMachine,
  loopAngleToward,
  machineBounds,
  PAIR_OFFSET,
  snapToGrid,
  STATE_RADIUS,
} from './geometry';

function twoStates(): Machine {
  const m = blankMachine('moore', 'm', 'M');
  return {
    ...m,
    states: [
      { id: 's0', name: 'S0', x: 0, y: 0, outputs: { Y: '0' } },
      { id: 's1', name: 'S1', x: 320, y: 0, outputs: { Y: '1' } },
    ],
  };
}

describe('fsm geometry', () => {
  it('snaps to the 8 px grid', () => {
    expect(snapToGrid(13)).toBe(16);
    expect(snapToGrid(-3)).toBe(-0);
    expect(snapToGrid(163)).toBe(160);
  });

  it('starts and ends a straight arrow on the circles', () => {
    const r = addArrow(twoStates(), 's0', 's1');
    if (!r.ok) throw new Error(r.error);
    const g = layoutMachine(r.machine).arrows[0]!;
    expect(g.curve.p0.x).toBeCloseTo(STATE_RADIUS);
    expect(g.curve.p1.x).toBeCloseTo(320 - STATE_RADIUS);
    expect(g.handle).toEqual({ x: 160, y: 0 });
    expect(g.tipDir.x).toBeCloseTo(1);
  });

  it('offsets two opposite arrows to opposite sides', () => {
    let m = twoStates();
    for (const [f, t] of [
      ['s0', 's1'],
      ['s1', 's0'],
    ] as const) {
      const r = addArrow(m, f, t);
      if (!r.ok) throw new Error(r.error);
      m = r.machine;
    }
    m = { ...m, arrows: m.arrows.map((x) => ({ ...x, cond: 'A' })) };
    const [a, b] = layoutMachine(m).arrows;
    expect(Math.abs(a!.handle.y)).toBeCloseTo(PAIR_OFFSET);
    expect(Math.sign(a!.handle.y)).toBe(-Math.sign(b!.handle.y));
    expect(
      a!.labelBox!.y + a!.labelBox!.h <= b!.labelBox!.y ||
        b!.labelBox!.y + b!.labelBox!.h <= a!.labelBox!.y,
    ).toBe(true);
  });

  it('puts the bent curve through its handle', () => {
    const r = addArrow(twoStates(), 's0', 's1');
    if (!r.ok) throw new Error(r.error);
    const m = { ...r.machine, arrows: [{ ...r.machine.arrows[0]!, bend: 60 }] };
    const g = layoutMachine(m).arrows[0]!;
    const mid = bezierAt(g.curve, 0.5);
    expect(mid.x).toBeCloseTo(g.handle.x);
    expect(mid.y).toBeCloseTo(g.handle.y);
    expect(bendToward({ x: 0, y: 0 }, { x: 320, y: 0 }, g.handle)).toBe(60);
  });

  it('places a loop at its angle', () => {
    const t = trafficLightMachine();
    const layout = layoutMachine(t);
    const up = layout.arrows.find((a) => a.id === 'a0')!;
    const down = layout.arrows.find((a) => a.id === 'a3')!;
    expect(up.loop).toBe(true);
    expect(up.handle.y).toBeLessThan(120 - STATE_RADIUS);
    expect(down.handle.y).toBeGreaterThan(320 + STATE_RADIUS);
  });

  it('turns a drag point into a snapped loop angle', () => {
    expect(loopAngleToward({ x: 0, y: 0 }, { x: 0, y: -10 })).toBe(270);
    expect(loopAngleToward({ x: 0, y: 0 }, { x: 10, y: 1 })).toBe(0);
    expect(loopAngleToward({ x: 0, y: 0 }, { x: -10, y: 0 })).toBe(180);
  });

  it('labels Mealy arrows with outputs and Moore arrows with the condition', () => {
    const t = trafficLightMachine();
    expect(arrowLabelText(t, t.arrows[1]!)).toBe("TA'");
    expect(arrowLabelText(t, t.arrows[2]!)).toBe('');
    const s = snailMachine();
    expect(arrowLabelText(s, s.arrows[0]!)).toMatch(/^[01]\/[01]$/);
  });

  it('draws Mealy outputs as typed bits, else in the machine style; always shows outputs only', () => {
    const s = snailMachine();
    const base = { id: 'x', from: s.states[0]!.id, to: s.states[1]!.id, outputs: { Y: '1' } };
    expect(arrowLabelText(s, { ...base, cond: '1', bitsLabel: true })).toBe('1/1');
    expect(arrowLabelText(s, { ...base, cond: "A'" })).toBe("A' / 1");
    expect(arrowLabelText({ ...s, arrowOutputs: 'names' }, { ...base, cond: "A'" })).toBe(
      "A' / Y=1",
    );
    expect(arrowLabelText(s, { ...base, cond: '' })).toBe('/ 1');
    // Typed bits win over the names style.
    expect(
      arrowLabelText({ ...s, arrowOutputs: 'names' }, { ...base, cond: '1', bitsLabel: true }),
    ).toBe('1/1');
    expect(arrowEditText(s, { ...base, cond: '1', bitsLabel: true })).toBe('1/1');
    expect(arrowEditText(s, { ...base, cond: "A'" })).toBe("A'");
  });

  it('fans out a second arrow in the same direction and keeps the first where it was', () => {
    const one = addArrow(twoStates(), 's0', 's1');
    if (!one.ok) throw new Error(one.error);
    const two = addArrow(one.machine, 's0', 's1');
    if (!two.ok) throw new Error(two.error);
    const [g0, g1] = layoutMachine(two.machine).arrows;
    expect(g0!.handle).toEqual(layoutMachine(one.machine).arrows[0]!.handle);
    expect(Math.abs(g1!.handle.y - g0!.handle.y)).toBe(FAN_STEP);
    expect(fanOffsets(two.machine).get(two.id!)).toBe(FAN_STEP);
  });

  it('brings the reset arrow in from the left, else from the nearest free side', () => {
    const m = twoStates();
    const r = layoutMachine(m).reset!;
    expect(r.from.y).toBeCloseTo(r.to.y);
    expect(r.from.x).toBeLessThan(r.to.x);
    // A loop on S0's left pushes reset to the upper left.
    const looped = { ...m, arrows: [{ id: 'a1', from: 's0', to: 's0', cond: '', loopAngle: 180 }] };
    const r2 = layoutMachine(looped).reset!;
    expect(r2.from.x).toBeLessThan(r2.to.x);
    expect(r2.from.y).toBeLessThan(r2.to.y);
  });

  it('hit tests the selected arrow end handles', () => {
    const r = addArrow(twoStates(), 's0', 's1');
    if (!r.ok) throw new Error(r.error);
    const g = layoutMachine(r.machine).arrows[0]!;
    const opts = { selectedArrow: r.id! };
    expect(hitTest(r.machine, g.curve.p1, opts)).toMatchObject({ handle: 'to' });
    expect(hitTest(r.machine, g.curve.p0, opts)).toMatchObject({ handle: 'from' });
  });

  it('hit tests states, arrows, labels and the selected handle', () => {
    const t = trafficLightMachine();
    expect(hitTest(t, { x: 160, y: 120 })).toEqual({ kind: 'state', id: 's0' });
    expect(hitTest(t, { x: 320, y: 120 })).toEqual({ kind: 'arrow', id: 'a1' });
    expect(hitTest(t, { x: 320, y: 240 })).toBeNull();
    const loop = layoutMachine(t).arrows.find((a) => a.id === 'a0')!;
    expect(hitTest(t, loop.handle, { selectedArrow: 'a0' })).toEqual({
      kind: 'handle',
      id: 'a0',
      handle: 'loop',
    });
    expect(hitTest(t, loop.handle)).toEqual({ kind: 'arrow', id: 'a0' });
    const box = layoutMachine(t).arrows.find((a) => a.id === 'a1')!.labelBox!;
    expect(hitTest(t, { x: box.x + 2, y: box.y + 2 })).toEqual({ kind: 'arrow', id: 'a1' });
  });

  it('bounds cover circles, loops and the reset arrow', () => {
    const t = trafficLightMachine();
    const b = machineBounds(t);
    expect(b.x).toBeLessThan(160 - STATE_RADIUS - 40);
    expect(b.y).toBeLessThan(120 - STATE_RADIUS - 40);
    expect(b.y + b.h).toBeGreaterThan(320 + STATE_RADIUS + 40);
    expect(b.x + b.w).toBeGreaterThanOrEqual(480 + STATE_RADIUS);
  });

  it('memoises the layout per machine object', () => {
    const t = trafficLightMachine();
    expect(layoutMachine(t)).toBe(layoutMachine(t));
    expect(layoutMachine(t, 1.5)).not.toBe(layoutMachine(t));
  });

  it('moves a code label off the side an arrow lands on', () => {
    const t = trafficLightMachine();
    const layout = layoutMachine(t);
    const s0 = t.states.find((s) => s.name === 'S0')!;
    const s3 = t.states.find((s) => s.name === 'S3')!;
    // S3 sits straight below S0 in the example, so S0's code leaves the bottom.
    expect(s3.x).toBe(s0.x);
    const anchor = codeLabelAnchor(layout.states.get(s0.id)!);
    expect(anchor.align).not.toBe('center');
  });

  it('keeps the code label below a state with no arrow under it', () => {
    const m = blankMachine('moore', 'm', 'M');
    const anchor = codeLabelAnchor(layoutMachine(m).states.get('s0')!);
    expect(anchor).toMatchObject({ align: 'center', baseline: 'top' });
  });
});
