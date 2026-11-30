import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renameMachine } from '../../core/fsm/edit';
import { snailMachine, trafficLightMachine } from '../../core/fsm/examples';
import type { Session } from '../../io/sessionStore';
import { useShellStore } from '../store';
import {
  machineSessionOf,
  mintMachineId,
  newMachine,
  restoreMachineTabs,
  saveMachine,
  useMachineGuard,
} from './machineDocument';
import { useStatesStore } from './statesStore';

const fsMock = vi.hoisted(() => ({
  listFiles: vi.fn<() => Promise<string[]>>(),
  writeDoc: vi.fn<() => Promise<void>>(),
}));
vi.mock('../../io/fsAccess', async (orig) => ({
  ...(await orig<typeof import('../../io/fsAccess')>()),
  listFiles: fsMock.listFiles,
  writeDoc: fsMock.writeDoc,
}));

const store = () => useStatesStore.getState();

beforeEach(() => {
  useStatesStore.setState({ tabs: {}, order: [], active: null, notice: null, gestureStart: null });
  useMachineGuard.setState({ pending: null });
});

describe('machine ids', () => {
  it('mints a slug no open tab uses', () => {
    expect(mintMachineId('Moore machine', [])).toBe('moore-machine');
    expect(mintMachineId('Moore machine', ['moore-machine', 'moore-machine-2'])).toBe(
      'moore-machine-3',
    );
  });

  it('gives each blank machine a fresh id and keeps the examples on theirs', () => {
    const a = newMachine('moore', []);
    const b = newMachine('moore', [a.id]);
    expect(a.id).not.toBe(b.id);
    expect(newMachine('mealy', []).type).toBe('mealy');
    expect(newMachine('traffic', ['traffic-light']).id).toBe('traffic-light');
  });

  it('opens the built-in machines through the file parse, unchanged', () => {
    expect(newMachine('traffic', [])).toEqual(trafficLightMachine());
    expect(newMachine('snail', [])).toEqual(snailMachine());
  });
});

describe('machine session', () => {
  it('is empty with no tabs, so old-shape sessions stay old-shape', () => {
    expect(machineSessionOf(store())).toEqual({});
  });

  it('round-trips open tabs with their dirty flag and the tab in front', () => {
    store().open(trafficLightMachine(), null);
    store().open(newMachine('mealy', []), null, { dirty: true });
    store().setActive('traffic-light');
    store().edit((m) => renameMachine(m, 'Lights'));
    const saved = machineSessionOf(store());
    expect(saved.machineTabs?.map((t) => [t.machine.id, t.dirty])).toEqual([
      ['traffic-light', true],
      ['mealy-machine', true],
    ]);
    expect(saved.activeMachine).toBe('traffic-light');

    useStatesStore.setState({ tabs: {}, order: [], active: null });
    expect(restoreMachineTabs(saved)).toBe(2);
    expect(store().order).toEqual(['traffic-light', 'mealy-machine']);
    expect(store().active).toBe('traffic-light');
    expect(store().tabs['traffic-light']!.machine.name).toBe('Lights');
    expect(store().isDirty('traffic-light')).toBe(true);
  });

  it('restores a clean tab clean, and nothing from a session without the field', () => {
    store().open(trafficLightMachine(), null);
    const saved = machineSessionOf(store());
    useStatesStore.setState({ tabs: {}, order: [], active: null });
    restoreMachineTabs(saved);
    expect(store().isDirty('traffic-light')).toBe(false);

    const old = { dirty: false, savedAt: 0 } as unknown as Session;
    useStatesStore.setState({ tabs: {}, order: [], active: null });
    expect(restoreMachineTabs(old)).toBe(0);
    expect(store().order).toEqual([]);
  });

  it('drops a tab that fails validation and keeps one tab per id', () => {
    const good = trafficLightMachine();
    const bad = { ...trafficLightMachine(), id: 'bad', reset: 'nowhere' };
    restoreMachineTabs({
      machineTabs: [
        { machine: good, dirty: false },
        { machine: bad, dirty: true },
        { machine: good, dirty: true },
      ],
    });
    expect(store().order).toEqual(['traffic-light']);
  });
});

describe('unsaved guard', () => {
  it('runs at once when nothing is dirty and asks when something is', () => {
    store().open(trafficLightMachine(), null);
    let ran = 0;
    useMachineGuard.getState().request('Close machine', ['traffic-light'], () => ran++);
    expect(ran).toBe(1);
    store().edit((m) => renameMachine(m, 'Lights'));
    useMachineGuard.getState().request('Close machine', ['traffic-light'], () => ran++);
    expect(ran).toBe(1);
    expect(useMachineGuard.getState().pending?.ids).toEqual(['traffic-light']);
  });
});

describe('saving into machines/', () => {
  const library = { name: 'lib' } as unknown as FileSystemDirectoryHandle;

  beforeEach(() => {
    fsMock.listFiles.mockReset().mockResolvedValue(['traffic-light.lcirf']);
    fsMock.writeDoc.mockReset().mockResolvedValue();
    useShellStore.setState({ chipsDir: library });
  });

  it('refuses to overwrite another machine file from a never-saved tab', async () => {
    store().open(trafficLightMachine(), null, { dirty: true });
    expect(await saveMachine('traffic-light')).toBe(false);
    expect(fsMock.writeDoc).not.toHaveBeenCalled();
    expect(store().notice).toMatch(/already exists/);
  });

  it('saves over its own file once the tab has been saved', async () => {
    store().open(trafficLightMachine(), null);
    expect(await saveMachine('traffic-light')).toBe(true);
    expect(fsMock.writeDoc).toHaveBeenCalledOnce();
    expect(store().notice).toMatch(/^Saved /);
  });

  it('does not show Saved on another tab when the saved tab is not in front', async () => {
    const m = trafficLightMachine();
    store().open(m, null);
    store().open({ ...m, id: 'other' }, null);
    expect(await saveMachine('traffic-light')).toBe(true);
    expect(store().notice).toBeNull();
  });
});
