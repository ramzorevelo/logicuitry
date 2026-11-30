// The textbook's two worked machines, offered by New machine and used as test fixtures.

import type { Machine } from './types';

/** Harris & Harris fig. 3.25: green 00, yellow 01, red 10. */
export function trafficLightMachine(): Machine {
  return {
    format: 'lcir.fsm',
    formatVersion: 2,
    id: 'traffic-light',
    name: 'Traffic light',
    type: 'moore',
    inputs: ['TA', 'TB'],
    outputs: [
      { name: 'LA', width: 2 },
      { name: 'LB', width: 2 },
    ],
    states: [
      { id: 's0', name: 'S0', x: 160, y: 120, outputs: { LA: '00', LB: '10' } },
      { id: 's1', name: 'S1', x: 480, y: 120, outputs: { LA: '01', LB: '10' } },
      { id: 's2', name: 'S2', x: 480, y: 320, outputs: { LA: '10', LB: '00' } },
      { id: 's3', name: 'S3', x: 160, y: 320, outputs: { LA: '10', LB: '01' } },
    ],
    arrows: [
      { id: 'a0', from: 's0', to: 's0', cond: 'TA', loopAngle: 270 },
      { id: 'a1', from: 's0', to: 's1', cond: "TA'" },
      { id: 'a2', from: 's1', to: 's2', cond: '' },
      { id: 'a3', from: 's2', to: 's2', cond: 'TB', loopAngle: 90 },
      { id: 'a4', from: 's2', to: 's3', cond: "TB'" },
      { id: 'a5', from: 's3', to: 's0', cond: '' },
    ],
    reset: 's0',
    encoding: { kind: 'binary' },
  };
}

/** Harris & Harris fig. 3.31: the snail smiles (Y = 1) when it has crawled over 01. */
export function snailMachine(): Machine {
  return {
    format: 'lcir.fsm',
    formatVersion: 2,
    id: 'snail',
    name: 'Snail',
    type: 'mealy',
    inputs: ['A'],
    outputs: [{ name: 'Y', width: 1 }],
    states: [
      { id: 's0', name: 'S0', x: 200, y: 220 },
      { id: 's1', name: 'S1', x: 460, y: 220 },
    ],
    arrows: [
      {
        id: 'a0',
        from: 's0',
        to: 's0',
        cond: '1',
        outputs: { Y: '0' },
        bitsLabel: true,
        loopAngle: 270,
      },
      { id: 'a1', from: 's0', to: 's1', cond: '0', outputs: { Y: '0' }, bitsLabel: true },
      {
        id: 'a2',
        from: 's1',
        to: 's1',
        cond: '0',
        outputs: { Y: '0' },
        bitsLabel: true,
        loopAngle: 270,
      },
      { id: 'a3', from: 's1', to: 's0', cond: '1', outputs: { Y: '1' }, bitsLabel: true },
    ],
    reset: 's0',
    encoding: { kind: 'binary' },
  };
}
