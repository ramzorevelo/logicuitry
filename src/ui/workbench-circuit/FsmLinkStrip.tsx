// The strip over a board with generated groups, Update from diagram's report, and the question
// Ungroup asks before it unlinks one.

import { useModalKeys } from '../modalKeys';
import type { UpdateReport } from './fsmBoard';
import type { LinkRow } from './fsmLinks';
import './fsmLinks.css';

export function FsmLinkStrip({
  rows,
  onUpdate,
  onOpen,
}: {
  rows: readonly LinkRow[];
  onUpdate: (groupId: string) => void;
  onOpen: () => void;
}) {
  if (rows.length === 0) return null;
  return (
    <div className="fsm-links" role="status">
      {rows.map((r) => (
        <div
          key={r.groupId}
          className={`fsm-link${r.status.kind === 'sync' ? '' : ' fsm-link--attention'}`}
        >
          <span className="fsm-link__text">{r.text}</span>
          {r.action === 'update' && (
            <button type="button" className="tool-btn" onClick={() => onUpdate(r.groupId)}>
              Update from diagram
            </button>
          )}
          {r.action === 'open' && (
            <button type="button" className="tool-btn" onClick={onOpen}>
              Open machine...
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function List({ title, items }: { title: string; items: readonly string[] }) {
  if (items.length === 0) return null;
  return (
    <section>
      <h4>{title}</h4>
      <ul className="fsm-report__list">
        {items.map((t, i) => (
          <li key={i}>{t}</li>
        ))}
      </ul>
    </section>
  );
}

export function FsmUpdateReportDialog({
  report,
  onClose,
}: {
  report: UpdateReport;
  onClose: () => void;
}) {
  useModalKeys(onClose);
  const counts = [
    `${report.kept} part${report.kept === 1 ? '' : 's'} kept`,
    `${report.added} added`,
    `${report.dropped} no longer needed`,
  ].join(', ');
  return (
    <div
      className="package-overlay"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="package-dialog fsm-report"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fsm-report-title"
      >
        <h3 id="fsm-report-title">Updated from {report.machineName}</h3>
        <div className="package-scroll fsm-report__body">
          <p className="label-conflict-hint">{counts}. Undo puts the old circuit back.</p>
          <List title="Wires re-attached" items={report.reattached} />
          <List title="Wires removed" items={report.removedWires} />
          <List title="Parts removed from the group" items={report.removedParts} />
        </div>
        <div className="label-conflict-buttons">
          <button type="button" className="tool-btn" autoFocus onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export function UnlinkGroupDialog({
  machines,
  onUngroup,
  onCancel,
}: {
  machines: readonly string[];
  onUngroup: () => void;
  onCancel: () => void;
}) {
  useModalKeys(onCancel);
  return (
    <div
      className="package-overlay"
      onPointerDown={(e) => e.target === e.currentTarget && onCancel()}
    >
      <div className="package-dialog close-tab-dialog" role="dialog" aria-modal="true">
        <h3>Ungroup</h3>
        <p className="label-conflict-hint">
          This unlinks it from {machines.join(' and ')}: Update from diagram will no longer reach
          these parts.
        </p>
        <div className="label-conflict-buttons">
          <button type="button" className="tool-btn" onClick={onUngroup}>
            Ungroup
          </button>
          <button type="button" className="tool-btn" autoFocus onClick={onCancel}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
