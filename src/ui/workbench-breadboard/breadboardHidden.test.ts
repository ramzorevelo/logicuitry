import { describe, expect, it, vi } from 'vitest';
import { halfAdder } from '../../core/breadboard/halfAdder.fixture';
import { isDocumentName } from '../../io/docExtensions';
import { restoreBreadboardSession } from './breadboardDocument';
import { useBreadboardStore } from './breadboardStore';

vi.mock('../../io/features', () => ({ BREADBOARD_ENABLED: false }));

describe('breadboard switched off, as in a shipped build', () => {
  it('leaves breadboard files out of folder listings', () => {
    expect(isDocumentName('adder.lcirbb')).toBe(false);
    expect(isDocumentName('adder.lcirb')).toBe(true);
  });

  it('restores a session without its breadboard tab', () => {
    const saved = { breadboard: { doc: halfAdder(), dirty: false } };
    expect(restoreBreadboardSession(saved)).toBe(false);
    expect(useBreadboardStore.getState().doc).toBeNull();
  });
});
