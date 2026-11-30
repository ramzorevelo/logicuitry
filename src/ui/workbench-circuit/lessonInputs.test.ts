import { beforeEach, describe, expect, it } from 'vitest';
import { starterBoard, useCircuitStore } from './circuitStore';
import { usePrefsStore } from '../prefs';

const st = () => useCircuitStore.getState();

beforeEach(() => {
  usePrefsStore.getState().setPref('keepSwitchesAcrossPower', false);
  useCircuitStore.setState({ selection: new Set(), powered: false, running: false });
  st().loadBoard(starterBoard());
});

describe('applyLessonInputs', () => {
  it('is refused while unpowered', () => {
    expect(st().applyLessonInputs({ sw1: 1 }, true)).toBeNull();
  });

  it('settles at once when asked', () => {
    st().power();
    expect(st().applyLessonInputs({ sw1: 1, sw2: 1 }, true)).toEqual([]);
    expect(st().pinSignal('led1', 'a')).toBe('1');
    expect(st().canSettle()).toBe(false);
  });

  it('stays pending for gate steps otherwise', () => {
    st().power();
    st().applyLessonInputs({ sw1: 1, sw2: 1 }, false);
    expect(st().pinSignal('led1', 'a')).toBe('0');
    expect(st().canSettle()).toBe(true);
    st().settle();
    expect(st().pinSignal('led1', 'a')).toBe('1');
  });

  it('names the ids it could not drive', () => {
    st().power();
    expect(st().applyLessonInputs({ nope: 1, led1: 1, sw1: 1 }, true)).toEqual(['nope', 'led1']);
    expect(st().pinSignal('sw1', 'y')).toBe('1');
  });
});
