import { describe, expect, it } from 'vitest';
import { trafficLightMachine } from '../../core/fsm/examples';
import { machineHash } from '../../core/fsm/hash';
import type { MachineSource } from '../../core/fsm/link';
import type { Board } from '../../core/model/types';
import { starterBoard } from './circuitStore';
import { linkRows } from './fsmLinks';

const m = trafficLightMachine();
const board: Board = {
  ...starterBoard(),
  groups: [
    { id: 'plain', name: 'Adder' },
    {
      id: 'fsm1',
      name: 'Traffic light',
      fsm: {
        machineId: m.id,
        machineName: 'Traffic light',
        hash: machineHash(m),
        options: { build: 'gates', logic: 'sop', clock: 'source' },
      },
    },
  ],
};
const renamed = { ...m, name: 'Crossing' };
const edited = { ...m, arrows: m.arrows.filter((a) => a.id !== 'a5') };
const row = (sources: MachineSource[]) => {
  const rows = linkRows(board, sources);
  expect(rows).toHaveLength(1);
  return rows[0]!;
};

describe('linked-machine strip', () => {
  it('in sync, with the live machine name and no button', () => {
    expect(row([{ machine: renamed, from: 'tab' }])).toMatchObject({
      text: 'Generated from Crossing: in sync with the diagram.',
      action: null,
    });
  });

  it('out of date offers Update from diagram', () => {
    expect(
      row([{ machine: edited, from: 'library', fileName: 'traffic-light.lcirf' }]),
    ).toMatchObject({
      text: 'Generated from Traffic light: out of date with the diagram.',
      action: 'update',
    });
  });

  it('not found offers Open', () => {
    expect(row([])).toMatchObject({
      text: "Generated from Traffic light, which is not open in States or in the library's machines folder.",
      action: 'open',
    });
  });

  it('two matches lists both and picks none', () => {
    const r = row([
      { machine: m, from: 'library', fileName: 'a.lcirf' },
      { machine: edited, from: 'library', fileName: 'b.lcirf' },
    ]);
    expect(r.action).toBe('open');
    expect(r.text).toBe(
      'Generated from Traffic light, but 2 machines have its id: Traffic light (a.lcirf), Traffic light (b.lcirf). Open the one you mean in States.',
    );
  });

  it('a machine never saved says so', () => {
    expect(row([{ machine: m, from: 'tab', unsaved: true }]).text).toBe(
      'Generated from Traffic light, an unsaved machine: in sync with the diagram.',
    );
  });

  it('a second copy of the machine starts its row with its group name', () => {
    const link = board.groups![1]!.fsm!;
    const two: Board = {
      ...board,
      groups: [...board.groups!, { id: 'fsm2', name: 'Traffic light 2', fsm: link }],
    };
    const texts = linkRows(two, [{ machine: edited, from: 'tab' }]).map((r) => r.text);
    expect(texts).toEqual([
      'Generated from Traffic light: out of date with the diagram.',
      'Traffic light 2: Generated from Traffic light: out of date with the diagram.',
    ]);
  });
});
