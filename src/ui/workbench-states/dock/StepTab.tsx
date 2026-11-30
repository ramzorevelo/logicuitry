import { stateName } from '../../../core/fsm/machine';
import { outputsNow } from '../../../core/fsm/step';
import { encodingOf } from '../statesDerived';
import { useStatesStore, type MachineTab } from '../statesStore';

/** Hand stepping: inputs, one clock edge per press, and where the machine has been. */
export function StepTab({ tab }: { tab: MachineTab }) {
  const m = tab.machine;
  const step = tab.step;
  const store = useStatesStore.getState();
  const enc = encodingOf(m);
  const code = enc.ok ? enc.codes.get(step.current) : undefined;
  const outs = outputsNow(m, step.current, step.inputs);
  return (
    <div className="sp-row sp-row--wide">
      <div className="sp-col">
        <span className="sp-note">Inputs (press one to flip it)</span>
        <div className="sp-inputs">
          {m.inputs.length === 0 && <span className="sp-note">This machine has no inputs</span>}
          {m.inputs.map((name) => {
            const v = step.inputs[name] ?? 0;
            return (
              <button
                key={name}
                type="button"
                className="sp-switch"
                aria-pressed={v === 1}
                title={`Set ${name} to ${v ? 0 : 1}`}
                onClick={() => store.setInput(name, v ? 0 : 1)}
              >
                <span>{name}</span>
                <b>{v}</b>
              </button>
            );
          })}
        </div>
        <div className="sp-inputs">
          <button
            type="button"
            className="sp-btn sp-btn--primary"
            title="One rising clock edge (Space or .)"
            onClick={() => store.clockEdge()}
          >
            Clock edge <kbd className="sp-kbd">.</kbd>
          </button>
          <button
            type="button"
            className="sp-btn"
            title="Back to the reset state"
            onClick={() => store.resetStep()}
          >
            Reset
          </button>
        </div>
        {step.message && <div className="sp-status sp-status--warn">{step.message}</div>}
      </div>
      <div className="sp-col">
        <span className="sp-note">State</span>
        <span className="sp-bigstate">{stateName(m, step.current)}</span>
        <span className="sp-mono sp-muted">
          {enc.ok && code !== undefined ? `${enc.bits.join(' ')} = ${code}` : 'no code'}
        </span>
      </div>
      <div className="sp-col">
        <span className="sp-note">
          Outputs{m.type === 'mealy' ? ' now, before the clock edge' : ''}
        </span>
        {outs ? (
          <dl className="sp-kv sp-kv--big">
            {m.outputs.map((o) => (
              <div key={o.name} className="sp-kv__pair">
                <dt>{o.name}</dt>
                <dd>{outs[o.name]}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <span className="sp-status sp-status--warn">
            Undefined: no single arrow matches these inputs
          </span>
        )}
      </div>
      <div className="sp-col sp-col--grow">
        <span className="sp-note">Cycles</span>
        <ol className="sp-trail">
          {step.trail.map((t, i) => (
            <li key={i} className={i === step.trail.length - 1 ? 'sp-trail__now' : undefined}>
              <i>{step.firstCycle + i}</i>
              {stateName(m, t.stateId)}
            </li>
          ))}
        </ol>
        <span className="sp-note">
          Stepping is manual: one edge per press of Clock edge, Space or the . key.
        </span>
      </div>
    </div>
  );
}
