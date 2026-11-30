import { describe, expect, it } from 'vitest';
import { snailMachine, trafficLightMachine } from './examples';
import { isTerminalRole, synthesizeMachine, type FsmNetlist } from './synth';
import type { FsmGenOptions } from '../model/types';
import type { Machine } from './types';

const gates = (logic: FsmGenOptions['logic']): FsmGenOptions => ({
  build: 'gates',
  logic,
  clock: 'source',
});

function net(m: Machine, opts: FsmGenOptions): FsmNetlist {
  const r = synthesizeMachine(m, opts);
  if (!r.ok) throw new Error(r.reason);
  return r.net;
}

const kinds = (n: FsmNetlist) => new Set(n.parts.map((p) => p.kind));
const logicKinds = (n: FsmNetlist) =>
  new Set(
    n.parts
      .filter((p) => ['and', 'or', 'not', 'nand', 'nor', 'xor'].includes(p.kind))
      .map((p) => p.kind),
  );

describe('synthesizeMachine', () => {
  it('names terminals by role: switches by input index, LEDs by output and bit', () => {
    const n = net(trafficLightMachine(), gates('sop'));
    const byId = new Map(n.parts.map((p) => [p.id, p]));
    expect(byId.get('in0')).toMatchObject({ kind: 'toggle', label: 'TA', column: 'inputs' });
    expect(byId.get('in1')).toMatchObject({ kind: 'toggle', label: 'TB' });
    expect(byId.get('led0b1')).toMatchObject({ kind: 'led', label: 'LA1', column: 'leds' });
    expect(byId.get('led1b0')).toMatchObject({ kind: 'led', label: 'LB0' });
    expect(byId.get('clk')).toMatchObject({ kind: 'clock', label: 'CLK' });
    expect(byId.get('rst')).toMatchObject({ kind: 'button', label: 'RESET' });
    expect(byId.get('ffQ1')).toMatchObject({ kind: 'dff', label: 'Q1', column: 'flops' });
    for (const role of ['in0', 'led0b1', 'clk', 'rst']) expect(isTerminalRole(role)).toBe(true);
    for (const role of ['ffQ0', 'D0_and1', 'RESET_not1']) expect(isTerminalRole(role)).toBe(false);
  });

  it('gives each flip-flop exactly the async pin its reset bit needs', () => {
    const custom: Machine = {
      ...trafficLightMachine(),
      reset: 's2',
      encoding: { kind: 'custom', codes: { s0: '00', s1: '01', s2: '10', s3: '11' } },
    };
    const n = net(custom, gates('sop'));
    expect(n.parts.find((p) => p.id === 'ffQ1')!.params).toEqual({ asyncSet: true });
    expect(n.parts.find((p) => p.id === 'ffQ0')!.params).toEqual({ asyncClear: true });
    const resetPins = n.links.filter(([from]) => from === 'RESET_not1.y').map(([, to]) => to);
    expect(resetPins.sort()).toEqual(['ffQ0.clr', 'ffQ1.pre']);
  });

  it('one-hot presets the reset state and clears the rest', () => {
    const n = net({ ...trafficLightMachine(), encoding: { kind: 'onehot' } }, gates('sop'));
    const flops = n.parts.filter((p) => p.kind === 'dff');
    expect(flops.map((p) => [p.label, p.params])).toEqual([
      ['Q3', { asyncClear: true }],
      ['Q2', { asyncClear: true }],
      ['Q1', { asyncClear: true }],
      ['Q0', { asyncSet: true }],
    ]);
  });

  it('feeds a complemented state bit from qn, not an inverter', () => {
    const n = net(trafficLightMachine(), gates('sop'));
    expect(n.links.some(([from]) => from === 'ffQ1.qn')).toBe(true);
    const inverted = n.parts.filter((p) => p.kind === 'not');
    const invertedSources = inverted.map((p) => n.links.find(([, to]) => to === `${p.id}.a`)![0]);
    expect(invertedSources.every((s) => !s.startsWith('ff'))).toBe(true);
  });

  it('shares a product term two equations use', () => {
    const n = net(trafficLightMachine(), gates('sop'));
    const ands = n.parts.filter((p) => p.kind === 'and');
    const inputsOf = (id: string) =>
      n.links
        .filter(([, to]) => to.startsWith(`${id}.`))
        .map(([from]) => from)
        .sort()
        .join(',');
    const keys = ands.map((a) => inputsOf(a.id));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it.each(['nand', 'nor'] as const)('%s-only uses that gate alone', (logic) => {
    for (const m of [trafficLightMachine(), snailMachine()])
      expect([...logicKinds(net(m, gates(logic)))]).toEqual([logic]);
  });

  it('DIP mode packs every gate into 2-input sections of 74LS parts with power', () => {
    const n = net(
      { ...trafficLightMachine(), encoding: { kind: 'onehot' } },
      { build: 'dip', logic: 'sop', clock: 'source' },
    );
    expect(logicKinds(n).size).toBe(0);
    expect(kinds(n).has('dff')).toBe(false);
    const chips = n.parts.filter((p) => p.kind === 'chip');
    expect(chips.map((c) => c.id)).toEqual(chips.map((_, i) => `U${i + 1}`));
    for (const c of chips) {
      expect(n.links).toContainEqual([`${c.id}_vcc.p`, `${c.id}.VCC`]);
      expect(n.links).toContainEqual([`${c.id}_gnd.p`, `${c.id}.GND`]);
    }
  });

  it('ties the released async pin of each used 74LS74 half to VCC', () => {
    const n = net(trafficLightMachine(), { build: 'dip', logic: 'sop', clock: 'source' });
    const u1 = (pin: string) => n.links.filter(([, to]) => to === `U1.${pin}`).map(([f]) => f);
    // Reset code 00: both halves are cleared by RESET, so both presets are released.
    expect(u1('/1PRE')).toEqual(['U1_vcc.p']);
    expect(u1('/2PRE')).toEqual(['U1_vcc.p']);
    expect(u1('/1CLR')[0]).toMatch(/^U\d+\.\dY$/);
  });

  it('holds a spare 74LS74 half still', () => {
    const custom: Machine = {
      ...snailMachine(),
      encoding: { kind: 'custom', codes: { s0: '000', s1: '001' } },
    };
    const odd = net(custom, { build: 'dip', logic: 'sop', clock: 'source' });
    const u2 = (pin: string) => odd.links.filter(([, to]) => to === `U2.${pin}`).map(([f]) => f);
    expect(u2('/2PRE')).toEqual(['U2_vcc.p']);
    expect(u2('/2CLR')).toEqual(['U2_vcc.p']);
    expect(u2('2D')).toEqual(['U2_gnd.p']);
    expect(u2('2CLK')).toEqual(['U2_gnd.p']);
  });

  it('a push-button clock is a bounce-free button', () => {
    const n = net(trafficLightMachine(), { build: 'gates', logic: 'sop', clock: 'button' });
    expect(n.parts.find((p) => p.id === 'clk')).toMatchObject({
      kind: 'button',
      params: { bounce: false },
    });
  });

  it('refuses what has no equations, with their reason', () => {
    const m = trafficLightMachine();
    const r = synthesizeMachine({ ...m, arrows: m.arrows.slice(1) }, gates('sop'));
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/^Fix the Checks first/) });
  });
});

describe('state bits', () => {
  const net = (build: FsmGenOptions['build']) => {
    const r = synthesizeMachine(trafficLightMachine(), { build, logic: 'sop', clock: 'source' });
    if (!r.ok) throw new Error(r.reason);
    return r.net;
  };

  it('name each flip-flop Q, MSB first', () => {
    expect(net('gates').stateBits).toEqual(['ffQ1.q', 'ffQ0.q']);
  });

  it('follow the flip-flops into their 74LS74 pins', () => {
    const bits = net('dip').stateBits;
    expect(bits).toEqual(['U1.1Q', 'U1.2Q']);
    for (const ref of bits)
      expect(net('dip').parts.some((p) => p.id === ref.split('.')[0])).toBe(true);
  });
});
