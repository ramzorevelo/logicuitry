import { moveStateOrder, setCustomCode, setEncoding } from '../../../core/fsm/edit';
import type { EncodingKind, Machine } from '../../../core/fsm/types';
import { encodingOf } from '../statesDerived';
import { customCodeFlags } from '../statesPanelModel';
import { useStatesStore } from '../statesStore';
import { CommitField, Segmented } from './fields';

const KINDS = [
  ['binary', 'Binary'],
  ['gray', 'Gray'],
  ['onehot', 'One-hot'],
  ['custom', 'Custom'],
] as const;

/** Encoding choice, code order for binary and Gray, and the custom codes. */
export function EncodingTab({ m }: { m: Machine }) {
  const store = useStatesStore.getState();
  const enc = encodingOf(m);
  const kind = m.encoding.kind;
  const custom = kind === 'custom';
  const flags = custom ? customCodeFlags(m) : {};
  const pick = (k: EncodingKind): void => {
    store.edit((x) => setEncoding(x, k));
  };
  const commitCode = (id: string, code: string): string | null => {
    const r = store.edit((x) => setCustomCode(x, id, code.trim()));
    return r && !r.ok ? r.error : null;
  };
  return (
    <div className="sp-row sp-row--wide">
      <div className="sp-col">
        <span className="sp-note">State encoding</span>
        <Segmented label="State encoding" value={kind} options={KINDS} onPick={pick} />
        <span className="sp-note">
          {!enc.ok
            ? 'Equations and Generate wait until the codes are fixed.'
            : kind === 'onehot'
              ? `One flip-flop per state: ${enc.bits.length} flip-flops, next-state logic read off the arrows.`
              : `${enc.bits.length} flip-flop${enc.bits.length === 1 ? '' : 's'} for ${m.states.length} state${m.states.length === 1 ? '' : 's'}. Unused codes are don't-cares.`}
        </span>
        {kind !== 'custom' && kind !== 'onehot' && (
          <span className="sp-note">Codes follow the state order; move states to change them.</span>
        )}
        {!enc.ok &&
          enc.errors.map((e, i) => (
            <span key={i} className="sp-status sp-status--warn">
              {e}
            </span>
          ))}
      </div>
      <div className="sp-col">
        <span className="sp-note">Codes{enc.ok ? ` (${enc.bits.join(' ')})` : ''}</span>
        <table className="sp-table sp-table--codes">
          <tbody>
            {m.states.map((s, i) => (
              <tr key={s.id}>
                <td className="sp-order">
                  <button
                    type="button"
                    className="sp-btn sp-btn--icon"
                    aria-label={`Move ${s.name} up`}
                    title="Move up in code order"
                    disabled={i === 0}
                    onClick={() => store.edit((x) => moveStateOrder(x, s.id, -1))}
                  >
                    ▲
                  </button>
                  <button
                    type="button"
                    className="sp-btn sp-btn--icon"
                    aria-label={`Move ${s.name} down`}
                    title="Move down in code order"
                    disabled={i === m.states.length - 1}
                    onClick={() => store.edit((x) => moveStateOrder(x, s.id, 1))}
                  >
                    ▼
                  </button>
                </td>
                <td>{s.name}</td>
                <td>
                  {custom ? (
                    <CommitField
                      label={`Code for ${s.name}`}
                      size={6}
                      value={m.encoding.codes?.[s.id] ?? ''}
                      onCommit={(t) => commitCode(s.id, t)}
                    />
                  ) : enc.ok ? (
                    enc.codes.get(s.id)
                  ) : (
                    ''
                  )}
                </td>
                <td className="sp-bad">{flags[s.id] ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
