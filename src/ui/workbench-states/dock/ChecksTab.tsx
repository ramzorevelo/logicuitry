import type { Machine } from '../../../core/fsm/types';
import { checksOf } from '../statesDerived';
import { useStatesStore } from '../statesStore';

const ALL_GOOD = [
  'Every state has exactly one way out for every input',
  'Every state can be reached from reset',
  'The codes are valid and within the limits',
];

/** The machine's check failures; a row selects the arrow or state it names. */
export function ChecksTab({ m }: { m: Machine }) {
  const checks = checksOf(m);
  if (checks.length === 0) {
    return (
      <div className="sp-col">
        {ALL_GOOD.map((t) => (
          <div key={t} className="sp-status sp-status--ok">
            {t}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="sp-col">
      {checks.map((c, i) => {
        const target = c.arrowId
          ? ({ kind: 'arrow', id: c.arrowId } as const)
          : c.stateId
            ? ({ kind: 'state', id: c.stateId } as const)
            : null;
        return target ? (
          <button
            key={i}
            type="button"
            className="sp-status sp-status--warn sp-check"
            title="Select it on the diagram"
            onClick={() => useStatesStore.getState().select(target)}
          >
            {c.text}
          </button>
        ) : (
          <div key={i} className="sp-status sp-status--warn">
            {c.text}
          </div>
        );
      })}
      <span className="sp-note">
        A missing or overlapping arrow leaves the next state undefined, so equations and Generate
        wait for it.
      </span>
    </div>
  );
}
