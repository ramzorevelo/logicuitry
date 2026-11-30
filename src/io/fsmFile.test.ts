import { describe, expect, it } from 'vitest';
import { snailMachine, trafficLightMachine } from '../core/fsm/examples';
import type { Machine } from '../core/fsm/types';
import { machineFileName, parseBoard, parseDocumentFile } from './boardFile';
import { parseDocument, serializeDocument } from './library';
import { fsmErrors, validateDocument } from './validate';

const errorsOf = (m: Machine) => {
  const r = validateDocument(m);
  return r.valid ? [] : r.errors;
};
const edit = (fn: (m: Machine) => void, base = trafficLightMachine) => {
  const m = structuredClone(base());
  fn(m);
  return m;
};
const has = (m: Machine, text: string) => expect(fsmErrors(m).join('\n')).toContain(text);

describe('machine files', () => {
  it.each([trafficLightMachine, snailMachine])('round-trips %o unchanged', (make) => {
    const m = make();
    expect(parseDocument(serializeDocument(m))).toEqual(m);
    expect(validateDocument(m)).toEqual({ valid: true });
    expect(fsmErrors(m)).toEqual([]);
  });

  it('opens as a machine through the document dispatch', () => {
    const out = parseDocumentFile(serializeDocument(trafficLightMachine()));
    expect(out.kind).toBe('machine');
    if (out.kind === 'machine') expect(out.machine).toEqual(trafficLightMachine());
  });

  it('is filed under its id', () => {
    expect(machineFileName(trafficLightMachine())).toBe('traffic-light.lcirf');
  });

  it('is not a board', () => {
    expect(() => parseBoard(serializeDocument(trafficLightMachine()))).toThrow('not a board');
  });

  it('fails a board document whose format says machine', () => {
    const board = {
      format: 'lcir.fsm',
      formatVersion: 1,
      id: 'b',
      name: 'b',
      components: [],
      wires: [],
      junctions: [],
    };
    expect(validateDocument(board).valid).toBe(false);
  });
});

describe('machine schema limits', () => {
  it('refuses 17 states', () => {
    const m = edit((x) => {
      x.states = Array.from({ length: 17 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, x: 0, y: 0 }));
    });
    expect(errorsOf(m).some((e) => e.startsWith('/states'))).toBe(true);
  });
  it('refuses 7 inputs', () => {
    const m = edit((x) => {
      x.inputs = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    });
    expect(errorsOf(m).some((e) => e.startsWith('/inputs'))).toBe(true);
  });
  it('refuses 9 outputs', () => {
    const m = edit((x) => {
      x.outputs = Array.from({ length: 9 }, (_, i) => ({ name: `Z${i}`, width: 1 }));
    });
    expect(errorsOf(m).some((e) => e.startsWith('/outputs'))).toBe(true);
  });
  it('refuses a 9-bit output', () => {
    const m = edit((x) => {
      x.outputs = [{ name: 'LA', width: 9 }];
    });
    expect(errorsOf(m).some((e) => e.startsWith('/outputs/0/width'))).toBe(true);
  });
  it('refuses a code with a non-binary character', () => {
    const m = edit((x) => {
      x.encoding = { kind: 'custom', codes: { s0: '0x' } };
    });
    expect(errorsOf(m).some((e) => e.startsWith('/encoding/codes/s0'))).toBe(true);
  });
});

describe('fsmErrors', () => {
  it('rejects a repeated state id', () => {
    has(
      edit((m) => {
        m.states[1]!.id = 's0';
      }),
      '/states/1 reuses id',
    );
  });
  it('rejects a repeated state name', () => {
    has(
      edit((m) => {
        m.states[2]!.name = 'S0';
      }),
      '/states/2 reuses name',
    );
  });
  it('rejects a repeated arrow id', () => {
    has(
      edit((m) => {
        m.arrows[3]!.id = 'a0';
      }),
      '/arrows/3 reuses id',
    );
  });
  it('rejects an arrow to or from a missing state', () => {
    has(
      edit((m) => {
        m.arrows[0]!.to = 'nope';
      }),
      '/arrows/0/to',
    );
    has(
      edit((m) => {
        m.arrows[1]!.from = 'nope';
      }),
      '/arrows/1/from',
    );
  });
  it('rejects a missing reset state', () => {
    has(
      edit((m) => {
        m.reset = 'nope';
      }),
      '/reset',
    );
  });
  it('rejects a name shared between input and output', () => {
    has(
      edit((m) => {
        m.outputs[0]!.name = 'TA';
      }),
      '/outputs/0/name reuses',
    );
  });
  it('rejects operator words in any case', () => {
    has(
      edit((m) => {
        m.inputs[0] = 'xor';
      }),
      '/inputs/0',
    );
  });
  it('rejects generated names', () => {
    for (const name of ['Q0', 'D12', 'CLK', 'RESET']) {
      has(
        edit((m) => {
          m.inputs[1] = name;
        }),
        '/inputs/1',
      );
    }
  });
  it('rejects an undeclared output key', () => {
    has(
      edit((m) => {
        m.states[0]!.outputs = { LA: '00', ZZ: '1' };
      }),
      '/states/0/outputs/ZZ',
    );
    has(
      edit((m) => {
        m.arrows[0]!.outputs = { Y: '0', ZZ: '1' };
      }, snailMachine),
      '/arrows/0/outputs/ZZ',
    );
  });
  it('rejects output bits of the wrong width', () => {
    has(
      edit((m) => {
        m.states[1]!.outputs = { LA: '0' };
      }),
      '/states/1/outputs/LA',
    );
    has(
      edit((m) => {
        m.arrows[1]!.outputs = { Y: '01' };
      }, snailMachine),
      '/arrows/1/outputs/Y',
    );
  });
  it('rejects codes for an unknown state', () => {
    has(
      edit((m) => {
        m.encoding = { kind: 'custom', codes: { ghost: '00' } };
      }),
      '/encoding/codes/ghost',
    );
  });
  it('runs from validateDocument', () => {
    expect(
      errorsOf(
        edit((m) => {
          m.reset = 'nope';
        }),
      ),
    ).toEqual(["/reset names state 'nope', which does not exist"]);
  });
});

describe('review fixes', () => {
  it('refuses a wide output bit clashing with another signal, and reserved names in any case', () => {
    const m = trafficLightMachine();
    const clash = { ...m, outputs: [...m.outputs, { name: 'LA1', width: 1 }] };
    const r = validateDocument(clash);
    expect(r.valid).toBe(false);
    const reserved = { ...m, inputs: ['clk', 'TB'], arrows: [] };
    expect(validateDocument(reserved).valid).toBe(false);
  });

  it('accepts an empty custom code so a half-typed one still saves', () => {
    const m = trafficLightMachine();
    const doc = {
      ...m,
      encoding: { kind: 'custom', codes: { s0: '', s1: '01', s2: '10', s3: '11' } },
    };
    expect(validateDocument(doc)).toEqual({ valid: true });
  });
});
