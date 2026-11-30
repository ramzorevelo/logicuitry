import { afterEach, describe, expect, it } from 'vitest';
import { EXAMPLES } from '../../examples';
import { starterBoard, useCircuitStore } from '../workbench-circuit/circuitStore';
import { recentTrail, resetTrail } from './trail';
import { installTrailSources } from './trailSources';

let uninstall: (() => void) | null = null;
afterEach(() => uninstall?.());

const events = () => recentTrail().map((t) => `${t.event}${t.detail ? ` ${t.detail}` : ''}`);

describe('trail sources', () => {
  it('a running sim adds nothing after power on, however many frames it runs', () => {
    const clocked = EXAMPLES.find((e) => e.id === 'divide-by-two') ?? EXAMPLES[0]!;
    useCircuitStore.getState().loadBoard(structuredClone(clocked.board));
    resetTrail();
    uninstall = installTrailSources();
    const s = useCircuitStore.getState();
    s.power();
    s.toggleRun();
    const rev = useCircuitStore.getState().rev;
    // Ten seconds of 60 Hz frames, each a pump that replaces the store's state.
    for (let frame = 0; frame < 600; frame++) useCircuitStore.getState().pump(1_000_000);
    expect(useCircuitStore.getState().rev).toBeGreaterThan(rev);
    expect(events()).toEqual(['power on', 'run on']);
  });

  it('records tool and mode changes by name, and undo with both stack depths', () => {
    useCircuitStore.getState().loadBoard(starterBoard());
    resetTrail();
    uninstall = installTrailSources();
    const s = useCircuitStore.getState();
    s.setTool({ kind: 'wire' });
    s.place('and', { x: 400, y: 200 }, 8);
    s.undo();
    expect(events()).toEqual(['tool wire', 'undo 0/1']);
  });
});
