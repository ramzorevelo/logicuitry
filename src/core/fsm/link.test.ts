import { describe, expect, it } from 'vitest';
import { trafficLightMachine } from './examples';
import { machineHash } from './hash';
import { linkStatus, type MachineSource } from './link';
import type { FsmLink } from '../model/types';

const m = trafficLightMachine();
const link: FsmLink = {
  machineId: m.id,
  machineName: m.name,
  hash: machineHash(m),
  options: { build: 'gates', logic: 'sop', clock: 'source' },
};
const tab = (machine = m, unsaved = false): MachineSource => ({ machine, from: 'tab', unsaved });
const file = (fileName: string, machine = m): MachineSource => ({
  machine,
  from: 'library',
  fileName,
});
const edited = { ...m, arrows: m.arrows.map((a) => (a.id === 'a0' ? { ...a, cond: 'TB' } : a)) };

describe('linkStatus', () => {
  it('in sync when the found machine has the stored hash; moving a state keeps it so', () => {
    const moved = { ...m, states: m.states.map((s) => ({ ...s, x: s.x + 40 })) };
    expect(linkStatus(link, [tab(moved)])).toMatchObject({ kind: 'sync' });
  });

  it('out of date once the behavior changes', () => {
    expect(linkStatus(link, [tab(edited)])).toMatchObject({ kind: 'stale' });
  });

  it('not found when no tab or library file has the id', () => {
    expect(linkStatus(link, [tab({ ...m, id: 'other' })])).toEqual({ kind: 'missing' });
  });

  it('an open tab wins over the library, unsaved edits included', () => {
    const status = linkStatus(link, [file('traffic-light.lcirf'), tab(edited, true)]);
    expect(status).toMatchObject({ kind: 'stale', source: { from: 'tab', unsaved: true } });
  });

  it('two library files of one id pick neither', () => {
    const status = linkStatus(link, [file('a.lcirf'), file('b.lcirf', edited)]);
    expect(status.kind).toBe('ambiguous');
    if (status.kind === 'ambiguous')
      expect(status.sources.map((s) => s.fileName)).toEqual(['a.lcirf', 'b.lcirf']);
  });

  it('carries the unsaved flag of a tab never written to a file', () => {
    const status = linkStatus(link, [tab(m, true)]);
    expect(status).toMatchObject({ kind: 'sync', source: { unsaved: true } });
  });
});
