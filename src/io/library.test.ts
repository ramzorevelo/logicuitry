import { describe, expect, it } from 'vitest';
import { board, comp } from '../core/model/testFixtures';
import type { Group } from '../core/model/types';
import { LibraryLoadError, parseDocument, serializeDocument } from './library';

const fsmGroup: Group = {
  id: 'g',
  name: 'FSM',
  fsm: {
    machineId: 'm',
    machineName: 'M',
    hash: 'h',
    options: { build: 'gates', logic: 'sop', clock: 'source' },
  },
};

const chipText = JSON.stringify({
  format: 'lcir.chip',
  formatVersion: 1,
  id: 'and-gate',
  name: 'AND gate',
  version: 1,
  pins: [],
  components: [],
  wires: [],
  junctions: [],
});

describe('library: parseDocument', () => {
  it('parses, validates, and returns a typed document', () => {
    const doc = parseDocument(chipText);
    expect(doc.format).toBe('lcir.chip');
    expect(doc.id).toBe('and-gate');
  });

  it('round-trips through serialize with a trailing newline', () => {
    const doc = parseDocument(chipText);
    const text = serializeDocument(doc);
    expect(text.endsWith('\n')).toBe(true);
    expect(parseDocument(text)).toEqual(doc);
  });

  it('throws on non-JSON', () => {
    expect(() => parseDocument('{ not json')).toThrow(LibraryLoadError);
    expect(() => parseDocument('PNG binary')).toThrow('not a Logicuitry file');
  });

  it('throws with schema errors on an invalid document', () => {
    const bad = JSON.stringify({ format: 'lcir.chip', formatVersion: 1, id: 'x' });
    try {
      parseDocument(bad);
      expect.unreachable('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(LibraryLoadError);
      expect((e as LibraryLoadError).errors.length).toBeGreaterThan(0);
    }
  });

  it('writes a board as v16 unless it uses a v17 field, and reads it back unchanged', () => {
    const plain = board({ stateMachines: [] });
    const text = serializeDocument(plain);
    const raw = JSON.parse(text) as Record<string, unknown>;
    expect(raw['formatVersion']).toBe(16);
    expect('stateMachines' in raw).toBe(false);
    expect(Object.keys(raw).indexOf('formatVersion')).toBe(1);
    expect(parseDocument(text)).toEqual(board({}));
  });

  it('keeps v17 on a board with state names or a group generated from a machine', () => {
    const named = board({
      stateMachines: [{ id: 'm', name: 'M', bits: ['q'], states: [{ name: 'S0', code: 0 }] }],
    });
    const linked = board({
      components: [{ ...comp('q', 'dff'), group: 'g' }],
      groups: [fsmGroup],
    });
    for (const b of [named, linked]) {
      const text = serializeDocument(b);
      expect(JSON.parse(text).formatVersion).toBe(17);
      expect(parseDocument(text)).toEqual(b);
    }
  });

  it('writes v16 once every part of a generated group is deleted, dropping the dead link', () => {
    const text = serializeDocument(board({ groups: [fsmGroup] }));
    const raw = JSON.parse(text) as { formatVersion: number; groups: object[] };
    expect(raw.formatVersion).toBe(16);
    expect(raw.groups).toEqual([{ id: 'g', name: 'FSM' }]);
    expect(parseDocument(text)).toEqual(board({ groups: [{ id: 'g', name: 'FSM' }] }));
  });

  it('rejects a version newer than the app supports (migrate guard)', () => {
    const future = JSON.stringify({ format: 'lcir.chip', formatVersion: 99, id: 'x' });
    expect(() => parseDocument(future)).toThrow();
  });
});
