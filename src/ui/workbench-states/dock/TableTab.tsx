import { useState } from 'react';
import { stateName } from '../../../core/fsm/machine';
import type { NextCell, StateTableRow } from '../../../core/fsm/table';
import type { Machine } from '../../../core/fsm/types';
import { Toggle } from '../../components/Toggle';
import { encodingOf, outputTableOf, stateTableOf } from '../statesDerived';
import { isCurrentRow } from '../statesPanelModel';
import type { MachineTab } from '../statesStore';
import { Segmented } from './fields';

type TableMode = 'symbolic' | 'encoded';

const MODES = [
  ['symbolic', 'Symbolic'],
  ['encoded', 'Encoded'],
] as const;

/** The state transition table (and Moore's output table), symbolic or encoded. */
export function TableTab({ tab }: { tab: MachineTab }) {
  const [mode, setMode] = useState<TableMode>('symbolic');
  const [compact, setCompact] = useState(false);
  const m = tab.machine;
  const enc = encodingOf(m);
  const encoded = mode === 'encoded' && enc.ok;
  const rows = stateTableOf(m, { compact, unusedCodes: encoded });
  const codeOf = (id: string): string => (enc.ok ? (enc.codes.get(id) ?? '') : '');
  const label = (id: string): string => (encoded ? codeOf(id) : stateName(m, id));
  const head = encoded && enc.ok ? enc.bits.join(' ') : 'State';
  const nextHead = encoded && enc.ok ? `Next (${enc.bits.map((b) => `${b}'`).join(' ')})` : 'Next';
  const width = enc.ok ? enc.bits.length : 1;
  const nextText = (n: NextCell): string =>
    n.kind === 'state'
      ? label(n.id)
      : n.kind === 'dc'
        ? 'X'.repeat(encoded ? width : 1)
        : n.kind === 'none'
          ? 'none'
          : 'several';
  const rowLabel = (r: StateTableRow): string => (r.stateId ? label(r.stateId) : r.code);
  return (
    <div className="sp-row">
      <div className="sp-col">
        <Segmented label="Table view" value={mode} options={MODES} onPick={setMode} />
        <Toggle
          checked={compact}
          onChange={setCompact}
          label="Compact"
          title="Merge rows into X patterns over the inputs"
        />
        {mode === 'encoded' && !enc.ok && (
          <span className="sp-status sp-status--warn">Fix the codes in Encoding first</span>
        )}
        <span className="sp-note">The highlighted row is where the machine is now.</span>
      </div>
      <div className="sp-col">
        <span className="sp-note">
          {m.type === 'moore' ? 'Next-state table' : 'Next-state and output table'}
        </span>
        <table className="sp-table">
          <thead>
            <tr>
              <th>{head}</th>
              {m.inputs.map((name, i) => (
                <th key={name} className={i === 0 ? 'sp-sep' : undefined}>
                  {name}
                </th>
              ))}
              <th className="sp-sep">{nextHead}</th>
              {m.type === 'mealy' &&
                m.outputs.map((o, i) => (
                  <th key={o.name} className={i === 0 ? 'sp-sep' : undefined}>
                    {o.name}
                  </th>
                ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, k) => (
              <tr
                key={k}
                className={
                  isCurrentRow(r, tab.step.current, m.inputs, tab.step.inputs)
                    ? 'sp-cur'
                    : r.stateId === null
                      ? 'sp-dc'
                      : undefined
                }
              >
                <td>{rowLabel(r)}</td>
                {m.inputs.map((name, i) => (
                  <td key={name} className={i === 0 ? 'sp-sep' : undefined}>
                    {r.inputs[i]}
                  </td>
                ))}
                <td
                  className={`sp-sep${r.next.kind === 'none' || r.next.kind === 'many' ? ' sp-bad' : ''}`}
                >
                  {nextText(r.next)}
                </td>
                {m.type === 'mealy' &&
                  m.outputs.map((o, i) => (
                    <td key={o.name} className={i === 0 ? 'sp-sep' : undefined}>
                      {r.outputs?.[i] ?? (r.stateId === null ? 'X'.repeat(o.width) : '?')}
                    </td>
                  ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {m.type === 'moore' && <MooreOutputs m={m} tab={tab} encoded={encoded} />}
    </div>
  );
}

function MooreOutputs({ m, tab, encoded }: { m: Machine; tab: MachineTab; encoded: boolean }) {
  const enc = encodingOf(m);
  const rows = outputTableOf(m);
  return (
    <div className="sp-col">
      <span className="sp-note">Output table</span>
      <table className="sp-table">
        <thead>
          <tr>
            <th>{encoded && enc.ok ? enc.bits.join(' ') : 'State'}</th>
            {m.outputs.map((o, i) => (
              <th key={o.name} className={i === 0 ? 'sp-sep' : undefined}>
                {o.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.stateId} className={r.stateId === tab.step.current ? 'sp-cur' : undefined}>
              <td>{encoded ? r.code : stateName(m, r.stateId)}</td>
              {r.outputs.map((bits, i) => (
                <td key={i} className={i === 0 ? 'sp-sep' : undefined}>
                  {bits}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
