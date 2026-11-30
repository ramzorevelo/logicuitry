import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { panelKeepsKey } from '../statesPanelModel';

/** Stops the keys a focused field or button owns from reaching the workbench shortcuts. */
export function keepPanelKeys(e: KeyboardEvent<HTMLElement>): void {
  const target = e.target as HTMLElement;
  if (panelKeepsKey(target.tagName, e.key, e)) e.stopPropagation();
}

/** A text field that commits on Enter or blur, one edit per commit, and reverts on Esc.
 *  `onCommit` returns the refusal to show beside it, or null. */
export function CommitField({
  value,
  onCommit,
  validate,
  hint,
  label,
  placeholder,
  size,
  mono = true,
  clearOnCommit = false,
}: {
  value: string;
  onCommit: (text: string) => string | null;
  validate?: (text: string) => string | null;
  /** Read-back of a valid draft (what the text means), shown where an error would be. */
  hint?: (text: string) => string | null;
  label: string;
  placeholder?: string;
  size?: number;
  mono?: boolean;
  /** An add field: empty again after a commit that worked. */
  clearOnCommit?: boolean;
}) {
  const [draft, setDraft] = useState(value);
  const [base, setBase] = useState(value);
  const [refusal, setRefusal] = useState<string | null>(null);
  // An undo or another view's edit replaces the value: the field follows it.
  if (base !== value) {
    setBase(value);
    setDraft(value);
    setRefusal(null);
  }
  const error = refusal ?? (validate ? validate(draft) : null);
  const commit = (): void => {
    if (draft === value) return setRefusal(null);
    const refused = onCommit(draft);
    setRefusal(refused);
    if (!refused && clearOnCommit) setDraft(value);
  };
  return (
    <span className="sp-commit">
      <input
        type="text"
        className={`sp-input${mono ? ' sp-input--mono' : ''}`}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        value={draft}
        size={size}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => {
          setDraft(e.target.value);
          setRefusal(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setDraft(value);
            setRefusal(null);
          }
        }}
        onBlur={commit}
      />
      {error ? (
        <span className="sp-error">{error}</span>
      ) : (
        hint?.(draft) && <span className="sp-hint">{hint(draft)}</span>
      )}
    </span>
  );
}

export function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="sp-field">
      <span className="sp-field__label">{label}</span>
      {children}
    </div>
  );
}

/** A segmented choice; the pressed button is the current value. */
export function Segmented<T extends string>({
  value,
  options,
  onPick,
  label,
}: {
  value: T;
  options: readonly (readonly [T, string])[];
  onPick: (v: T) => void;
  label: string;
}) {
  return (
    <span className="sp-seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onPick(v)}>
          {text}
        </button>
      ))}
    </span>
  );
}
