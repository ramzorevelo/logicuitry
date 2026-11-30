import { beforeEach, describe, expect, it } from 'vitest';
import {
  addArrow,
  addInput,
  addState,
  deleteItems,
  moveState,
  removeInput,
  renameMachine,
  setCondition,
} from '../../core/fsm/edit';
import { trafficLightMachine } from '../../core/fsm/examples';
import { TRAIL_LIMIT, activeTab, useStatesStore } from './statesStore';

const store = () => useStatesStore.getState();
const tab = () => activeTab(store())!;

beforeEach(() => {
  useStatesStore.setState({
    tabs: {},
    order: [],
    active: null,
    tool: 'select',
    dockTab: 'step',
    notice: null,
    gestureStart: null,
  });
});

describe('statesStore tabs', () => {
  it('opens one tab per machine id and focuses an existing one', () => {
    const m = trafficLightMachine();
    store().open(m, null);
    store().open({ ...m, name: 'other copy' }, null);
    expect(store().order).toEqual(['traffic-light']);
    expect(tab().machine.name).toBe('Traffic light');
  });

  it('is clean when opened, dirty after an edit, clean again after undo', () => {
    store().open(trafficLightMachine(), null);
    expect(store().isDirty('traffic-light')).toBe(false);
    store().edit((m) => renameMachine(m, 'Lights'));
    expect(store().isDirty('traffic-light')).toBe(true);
    store().undo();
    expect(store().isDirty('traffic-light')).toBe(false);
    store().redo();
    expect(tab().machine.name).toBe('Lights');
  });

  it('opens dirty when asked, and markSaved cleans it', () => {
    store().open(trafficLightMachine(), null, { dirty: true });
    expect(store().isDirty('traffic-light')).toBe(true);
    store().markSaved('traffic-light', null);
    expect(store().isDirty('traffic-light')).toBe(false);
  });

  it('close focuses the neighbour; rekey moves the tab', () => {
    const a = trafficLightMachine();
    store().open(a, null);
    store().open({ ...a, id: 'b' }, null);
    store().open({ ...a, id: 'c' }, null);
    store().setActive('b');
    store().close('b');
    expect(store().active).toBe('c');
    store().rekey('c', { ...a, id: 'd' }, null);
    expect(store().order).toEqual(['traffic-light', 'd']);
    expect(store().active).toBe('d');
  });

  it('keeps the new id through an undo after rekey', () => {
    const a = trafficLightMachine();
    store().open(a, null);
    store().edit((m) => renameMachine(m, 'Lights'));
    store().rekey('traffic-light', { ...tab().machine, id: 'lights' }, null);
    store().undo();
    expect(store().active).toBe('lights');
    expect(tab().machine.id).toBe('lights');
    expect(tab().machine.name).toBe('Traffic light');
  });
});

describe('statesStore edits', () => {
  it('turns a refusal into the notice and leaves history alone', () => {
    store().open(trafficLightMachine(), null);
    const r = store().edit((m) => addInput(m, 'TA'));
    expect(r?.ok).toBe(false);
    expect(store().notice).toBeTruthy();
    expect(tab().past).toHaveLength(0);
  });

  it('clears a notice on undo and redo, since it described the undone edit', () => {
    store().open(trafficLightMachine(), null);
    const reset = tab().machine.reset;
    store().edit((m) => deleteItems(m, [reset], []));
    expect(store().notice).toMatch(/now the reset state/);
    store().undo();
    expect(tab().machine.reset).toBe(reset);
    expect(store().notice).toBeNull();
    store().setNotice('x');
    store().redo();
    expect(store().notice).toBeNull();
  });

  it('clears a notice on every tab switch, and keeps it when nothing switches', () => {
    const a = trafficLightMachine();
    store().open(a, null);
    store().open({ ...a, id: 'b' }, null);
    store().setNotice('Saved b.lcirf');
    store().setActive('traffic-light');
    expect(store().notice).toBeNull();
    store().setNotice('Saved traffic-light.lcirf');
    store().open(a, null);
    expect(store().notice).not.toBeNull();
    store().open({ ...a, id: 'b' }, null);
    expect(store().notice).toBeNull();
    store().setNotice('Saved b.lcirf');
    store().close('traffic-light');
    expect(store().notice).not.toBeNull();
    store().close('b');
    expect(store().notice).toBeNull();
  });

  it('a refused Remove clears with the next edit', () => {
    store().open(trafficLightMachine(), null);
    const r = store().edit((m) => removeInput(m, 'TA'));
    expect(r?.ok).toBe(false);
    expect(store().notice).toMatch(/TA is used by/);
    store().edit((m) => renameMachine(m, 'Lights'));
    expect(store().notice).toBeNull();
  });

  it('selects the new id when asked', () => {
    store().open(trafficLightMachine(), null);
    store().edit((m) => addState(m, 400, 400), { select: 'state' });
    expect(tab().selection).toEqual({ kind: 'state', id: 's4' });
  });

  it('clears a selection whose item was deleted', () => {
    store().open(trafficLightMachine(), null);
    const id = tab().machine.states[1]!.id;
    store().select({ kind: 'state', id });
    store().edit((m) => deleteItems(m, [id], []));
    expect(tab().selection).toBeNull();
  });

  it('a drag is one undo step, and Esc restores the start', () => {
    store().open(trafficLightMachine(), null);
    const id = tab().machine.states[0]!.id;
    store().beginGesture();
    store().preview((m) => moveState(m, id, 10, 10));
    store().preview((m) => moveState(m, id, 20, 20));
    store().endGesture();
    expect(tab().past).toHaveLength(1);
    store().undo();
    expect(tab().machine.states[0]!.x).not.toBe(20);

    store().beginGesture();
    const before = tab().machine;
    store().preview((m) => moveState(m, id, 99, 99));
    store().cancelGesture();
    expect(tab().machine).toBe(before);
  });

  it('a gesture that changed nothing adds no step', () => {
    store().open(trafficLightMachine(), null);
    store().beginGesture();
    store().endGesture();
    expect(tab().past).toHaveLength(0);
  });
});

describe('statesStore stepping', () => {
  it('steps the traffic light S0 -> S1 -> S2 with TA = 0', () => {
    store().open(trafficLightMachine(), null);
    const names = () => tab().machine.states.find((s) => s.id === tab().step.current)!.name;
    expect(names()).toBe('S0');
    store().setInput('TA', 0);
    store().clockEdge();
    expect(names()).toBe('S1');
    store().clockEdge();
    expect(names()).toBe('S2');
    expect(tab().step.trail.map((t) => t.stateId)).toHaveLength(3);
    expect(tab().step.lastArrow).not.toBeNull();
  });

  it('refuses an edge with no arrow and keeps the state', () => {
    store().open(trafficLightMachine(), null);
    const from = tab().step.current;
    for (const a of tab().machine.arrows.filter((x) => x.from === from))
      store().edit((m) => setCondition(m, a.id, 'TB'));
    store().clockEdge();
    expect(tab().step.current).toBe(from);
    expect(tab().step.message).toMatch(/S0/);
  });

  it('resets when the current state is deleted, and caps the trail', () => {
    store().open(trafficLightMachine(), null);
    for (let i = 0; i < TRAIL_LIMIT + 5; i++) store().clockEdge();
    expect(tab().step.trail.length).toBeLessThanOrEqual(TRAIL_LIMIT);
    const current = tab().step.current;
    store().edit((m) => deleteItems(m, [current], []));
    expect(tab().step.current).toBe(tab().machine.reset);
  });

  it('resets the run when a state on the trail is deleted, never renumbering it', () => {
    store().open(trafficLightMachine(), null);
    const s0 = tab().step.current;
    store().clockEdge();
    store().clockEdge();
    store().edit((m) => deleteItems(m, [s0], []));
    const m = tab().machine;
    expect(tab().step.trail).toEqual([{ stateId: m.reset, arrowId: null }]);
    expect(tab().step.current).toBe(m.reset);
  });

  it('undo of a delete brings the run back exactly; redo resets it again', () => {
    store().open(trafficLightMachine(), null);
    const s0 = tab().step.current;
    store().setInput('TA', 0);
    store().clockEdge();
    store().clockEdge();
    const run = tab().step;
    store().edit((m) => deleteItems(m, [s0], []));
    store().setInput('TA', 1);
    store().undo();
    expect(tab().step.trail).toEqual(run.trail);
    expect(tab().step.current).toBe(run.current);
    expect(tab().step.lastArrow).toBe(run.lastArrow);
    expect(tab().step.inputs.TA).toBe(1);
    store().redo();
    expect(tab().step.trail).toHaveLength(1);
    store().undo();
    expect(tab().step.trail).toEqual(run.trail);
  });

  it('Save As changes nothing undo does: the reset run still comes back', () => {
    store().open(trafficLightMachine(), null);
    const s0 = tab().step.current;
    store().clockEdge();
    store().clockEdge();
    const run = tab().step;
    store().edit((m) => deleteItems(m, [s0], []));
    store().rekey('traffic-light', { ...tab().machine, id: 'lights' }, null);
    store().undo();
    expect(tab().step.trail).toEqual(run.trail);
    expect(tab().step.current).toBe(run.current);
    store().redo();
    expect(tab().step.trail).toHaveLength(1);
    store().undo();
    expect(tab().step.trail).toEqual(run.trail);
  });

  it('keeps real cycle numbers once the cap drops old entries; Reset starts at 0', () => {
    store().open(trafficLightMachine(), null);
    const edges = TRAIL_LIMIT + 16;
    for (let i = 0; i < edges; i++) store().clockEdge();
    const { trail, firstCycle } = tab().step;
    expect(trail).toHaveLength(TRAIL_LIMIT);
    expect(firstCycle).toBe(17);
    expect(firstCycle + trail.length - 1).toBe(edges);
    store().resetStep();
    expect(tab().step.firstCycle).toBe(0);
  });

  it('undo of a delete brings back the cycle numbers of a capped run', () => {
    store().open(trafficLightMachine(), null);
    for (let i = 0; i < TRAIL_LIMIT + 3; i++) store().clockEdge();
    const run = tab().step;
    const gone = tab().machine.states.find((s) => s.id !== run.current)!.id;
    store().edit((m) => deleteItems(m, [gone], []));
    expect(tab().step.firstCycle).toBe(0);
    store().undo();
    expect(tab().step.firstCycle).toBe(run.firstCycle);
    expect(tab().step.trail).toEqual(run.trail);
  });

  it('keeps a run stepped after the delete when undoing it', () => {
    store().open(trafficLightMachine(), null);
    const s0 = tab().step.current;
    store().clockEdge();
    store().clockEdge();
    store().edit((m) => deleteItems(m, [s0], []));
    store().clockEdge();
    const stepped = tab().step.trail;
    store().undo();
    expect(tab().step.trail).toEqual(stepped);
  });

  it('keeps a new arrow out of the step until it is taken', () => {
    store().open(trafficLightMachine(), null);
    store().edit((m) => addArrow(m, m.states[0]!.id, m.states[0]!.id));
    expect(tab().step.lastArrow).toBeNull();
  });
});
