import { useState } from 'react';
import {
  addInput,
  addOutput,
  removeInput,
  removeOutput,
  renameInput,
  renameMachine,
  renameOutput,
  renameState,
  setArrowLabel,
  setArrowOutput,
  setArrowOutputStyle,
  setOutputWidth,
  setReset,
  setStateOutput,
  type EditResult,
} from '../../core/fsm/edit';
import { outputValue, stateName } from '../../core/fsm/machine';
import {
  MAX_OUTPUT_WIDTH,
  type Machine,
  type MachineArrow,
  type MachineState,
} from '../../core/fsm/types';
import { arrowEditText, arrowLabelText } from '../../render/fsm/geometry';
import { CommitField, FieldRow, Segmented, keepPanelKeys } from './dock/fields';
import { checksOf, encodingOf } from './statesDerived';
import { arrowLabelMeaning, bitsFieldError, shownRefusal } from './statesPanelModel';
import { activeTab, useStatesStore } from './statesStore';
import './statesPanels.css';

/** Applies an edit as one undo step; the refusal, if any, is for the field to show. */
function run(fn: (m: Machine) => EditResult): string | null {
  const r = useStatesStore.getState().edit(fn);
  return r && !r.ok ? r.error : null;
}

const select = (kind: 'state' | 'arrow', id: string): void =>
  useStatesStore.getState().select({ kind, id });

const ENCODING_LABEL = { binary: 'binary', gray: 'Gray', onehot: 'one-hot', custom: 'custom' };

/** Edits the machine, the selected state or the selected arrow. */
export function MachineInspector() {
  const tab = useStatesStore(activeTab);
  if (!tab) {
    return (
      <div className="states-inspector sp-panel">
        <p className="sp-note">No machine is open.</p>
      </div>
    );
  }
  const m = tab.machine;
  const sel = tab.selection;
  const state = sel?.kind === 'state' ? m.states.find((s) => s.id === sel.id) : undefined;
  const arrow = sel?.kind === 'arrow' ? m.arrows.find((a) => a.id === sel.id) : undefined;
  return (
    <div className="states-inspector sp-panel" onKeyDown={keepPanelKeys}>
      {state ? (
        <StateSection key={state.id} m={m} state={state} />
      ) : arrow ? (
        <ArrowSection key={arrow.id} m={m} arrow={arrow} />
      ) : (
        <MachineSection key={m.id} m={m} />
      )}
    </div>
  );
}

function MachineSection({ m }: { m: Machine }) {
  const [refusal, setRefusal] = useState<string | null>(null);
  const notice = useStatesStore((s) => s.notice);
  const removeError = shownRefusal(refusal, notice);
  const enc = encodingOf(m);
  const remove = (fn: (x: Machine) => EditResult): void => setRefusal(run(fn));
  return (
    <>
      <h3 className="sp-title">Machine</h3>
      <FieldRow label="Name">
        <CommitField
          label="Machine name"
          mono={false}
          value={m.name}
          onCommit={(t) => run((x) => renameMachine(x, t))}
        />
      </FieldRow>
      <FieldRow label="Type">
        <span className="sp-value">
          {m.type === 'moore' ? 'Moore: outputs belong to states' : 'Mealy: outputs ride on arrows'}
        </span>
      </FieldRow>
      <FieldRow label="Inputs">
        {m.inputs.length === 0 && <span className="sp-note">No inputs</span>}
        {m.inputs.map((name) => (
          <span className="sp-line" key={name}>
            <CommitField
              label={`Input ${name}`}
              size={8}
              value={name}
              onCommit={(t) => run((x) => renameInput(x, name, t.trim()))}
            />
            <button
              type="button"
              className="sp-btn"
              title={`Remove input ${name}`}
              onClick={() => remove((x) => removeInput(x, name))}
            >
              Remove
            </button>
          </span>
        ))}
        <CommitField
          label="New input name"
          placeholder="Add input"
          size={8}
          value=""
          clearOnCommit
          onCommit={(t) => run((x) => addInput(x, t.trim()))}
        />
      </FieldRow>
      <FieldRow label="Outputs (name, bits)">
        {m.outputs.map((o) => (
          <span className="sp-line" key={o.name}>
            <CommitField
              label={`Output ${o.name}`}
              size={8}
              value={o.name}
              onCommit={(t) => run((x) => renameOutput(x, o.name, t.trim()))}
            />
            <CommitField
              label={`Bits of ${o.name}`}
              size={2}
              value={String(o.width)}
              validate={widthError}
              onCommit={(t) => widthError(t) ?? run((x) => setOutputWidth(x, o.name, Number(t)))}
            />
            <button
              type="button"
              className="sp-btn"
              title={`Remove output ${o.name}`}
              onClick={() => remove((x) => removeOutput(x, o.name))}
            >
              Remove
            </button>
          </span>
        ))}
        <CommitField
          label="New output name"
          placeholder="Add output"
          size={8}
          value=""
          clearOnCommit
          onCommit={(t) => run((x) => addOutput(x, t.trim()))}
        />
      </FieldRow>
      {removeError && <div className="sp-status sp-status--warn">{removeError}</div>}
      <FieldRow label="Reset state">
        <select
          className="sp-select"
          aria-label="Reset state"
          value={m.reset}
          onChange={(e) => {
            const id = e.target.value;
            run((x) => setReset(x, id));
          }}
        >
          {m.states.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </FieldRow>
      {m.type === 'mealy' && (
        <FieldRow label="Outputs on arrows">
          <Segmented
            label="Outputs on arrows"
            value={m.arrowOutputs ?? 'bits'}
            options={[
              ['bits', 'Bits 1/0'],
              ['names', 'Names Y=0'],
            ]}
            onPick={(style) => run((x) => setArrowOutputStyle(x, style))}
          />
        </FieldRow>
      )}
      <FieldRow label="Flip-flops">
        <span className="sp-value sp-mono">
          {enc.ok
            ? `${enc.bits.length} (${ENCODING_LABEL[m.encoding.kind]})`
            : 'Codes need fixing: see Encoding'}
        </span>
      </FieldRow>
      <p className="sp-note">Select a state or an arrow to edit it.</p>
    </>
  );
}

function widthError(t: string): string | null {
  const n = Number(t);
  return /^\d+$/.test(t.trim()) && n >= 1 && n <= MAX_OUTPUT_WIDTH
    ? null
    : `An output has 1 to ${MAX_OUTPUT_WIDTH} bits`;
}

/** As the diagram draws it, so the list and the canvas read the same. */
function arrowLabel(m: Machine, a: MachineArrow): string {
  return `${arrowLabelText(m, a) || 'always'} to ${stateName(m, a.to)}`;
}

function StateSection({ m, state }: { m: Machine; state: MachineState }) {
  const enc = encodingOf(m);
  const code = enc.ok ? enc.codes.get(state.id) : undefined;
  const leaving = m.arrows.filter((a) => a.from === state.id);
  const checks = checksOf(m).filter((c) => c.stateId === state.id);
  return (
    <>
      <h3 className="sp-title">State {state.name}</h3>
      <FieldRow label="Name">
        <CommitField
          label="State name"
          size={10}
          value={state.name}
          onCommit={(t) => run((x) => renameState(x, state.id, t))}
        />
      </FieldRow>
      <FieldRow label="Code">
        <span className="sp-value sp-mono">
          {code !== undefined
            ? `${enc.ok ? enc.bits.join(' ') : ''} = ${code} (${ENCODING_LABEL[m.encoding.kind]})`
            : 'none: fix the codes in Encoding'}
        </span>
      </FieldRow>
      <FieldRow label="Reset">
        {m.reset === state.id ? (
          <span className="sp-value">This is the reset state</span>
        ) : (
          <button
            type="button"
            className="sp-btn"
            onClick={() => run((x) => setReset(x, state.id))}
          >
            Make reset state
          </button>
        )}
      </FieldRow>
      {m.type === 'moore' && (
        <FieldRow label="Outputs in this state">
          {m.outputs.map((o) => (
            <span className="sp-line" key={o.name}>
              <span className="sp-out-name sp-mono">{o.name}</span>
              <CommitField
                label={`${o.name} in ${state.name}`}
                size={Math.max(2, o.width)}
                value={outputValue(state.outputs, o.name, o.width)}
                validate={(t) => bitsFieldError(o.name, o.width, t)}
                onCommit={(t) => run((x) => setStateOutput(x, state.id, o.name, t))}
              />
            </span>
          ))}
        </FieldRow>
      )}
      <FieldRow label="Leaves by">
        {leaving.length === 0 && <span className="sp-note">No arrow leaves this state</span>}
        {leaving.map((a) => (
          <button
            key={a.id}
            type="button"
            className="sp-link sp-mono"
            title="Select this arrow"
            onClick={() => select('arrow', a.id)}
          >
            {arrowLabel(m, a)}
          </button>
        ))}
      </FieldRow>
      {checks.length ? (
        checks.map((c, i) => (
          <div key={i} className="sp-status sp-status--warn">
            {c.text}
          </div>
        ))
      ) : (
        <div className="sp-status sp-status--ok">
          One way out for every input, reachable from reset
        </div>
      )}
    </>
  );
}

function ArrowSection({ m, arrow }: { m: Machine; arrow: MachineArrow }) {
  const inputs = m.inputs;
  const labelError = (t: string): string | null => {
    const r = arrowLabelMeaning(m, t);
    return r.ok ? null : r.error;
  };
  const meaning = (t: string): string | null => {
    const r = arrowLabelMeaning(m, t);
    return r.ok ? `Means: ${r.meaning}` : null;
  };
  return (
    <>
      <h3 className="sp-title">
        Arrow {stateName(m, arrow.from)} to {stateName(m, arrow.to)}
      </h3>
      <FieldRow label="From, to">
        <span className="sp-line">
          <button
            type="button"
            className="sp-link sp-mono"
            title="Select this state"
            onClick={() => select('state', arrow.from)}
          >
            {stateName(m, arrow.from)}
          </button>
          <span className="sp-note">to</span>
          <button
            type="button"
            className="sp-link sp-mono"
            title="Select this state"
            onClick={() => select('state', arrow.to)}
          >
            {stateName(m, arrow.to)}
          </button>
        </span>
      </FieldRow>
      <FieldRow label={inputs.length ? `Condition (inputs: ${inputs.join(', ')})` : 'Condition'}>
        <CommitField
          label="Condition"
          placeholder="empty = always"
          value={arrowEditText(m, arrow)}
          validate={labelError}
          hint={meaning}
          onCommit={(t) => run((x) => setArrowLabel(x, arrow.id, t))}
        />
      </FieldRow>
      <p className="sp-note">
        Write it as the course does (TA&apos;, TA TB, TA + TB) or as values: A=1, 01 in input order,
        x or - for don&apos;t care.
        {m.type === 'mealy' && ' On this arrow 1/0 also sets the outputs.'} Empty means always.
      </p>
      {m.type === 'mealy' && (
        <FieldRow label="Outputs on this arrow">
          {m.outputs.map((o) => (
            <span className="sp-line" key={o.name}>
              <span className="sp-out-name sp-mono">{o.name}</span>
              <CommitField
                label={`${o.name} on this arrow`}
                size={Math.max(2, o.width)}
                value={outputValue(arrow.outputs, o.name, o.width)}
                validate={(t) => bitsFieldError(o.name, o.width, t)}
                onCommit={(t) => run((x) => setArrowOutput(x, arrow.id, o.name, t))}
              />
            </span>
          ))}
        </FieldRow>
      )}
    </>
  );
}
