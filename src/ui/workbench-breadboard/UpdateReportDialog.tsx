// What Update from schematic did, in the schematic's own terms.

import type { BbEndpoint } from '../../core/breadboard/types';
import type { UpdateReport } from '../../core/breadboard/update';
import { useModalKeys } from '../modalKeys';

const endpoints = (list: readonly BbEndpoint[]) => list.map((e) => `${e.part}.${e.pin}`).join(', ');
const tail = (path: string) => path.split('/').pop() ?? path;

export function UpdateReportDialog({
  report,
  onClose,
}: {
  report: UpdateReport;
  onClose: () => void;
}) {
  useModalKeys(onClose);
  const nothing =
    report.added.length +
      report.removed.length +
      report.netsChanged.length +
      report.defaulted.length +
      report.skipped.length ===
    0;
  return (
    <div
      className="package-overlay"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="package-dialog bb-report"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bb-report-title"
      >
        <h3 id="bb-report-title">Updated from the schematic</h3>
        <div className="package-scroll bb-report__body">
          {nothing && (
            <p className="label-conflict-hint">Nothing changed. Seated parts stay put.</p>
          )}
          {report.added.length > 0 && (
            <section>
              <h4>Added to the tray</h4>
              <p>{report.added.map((p) => (p.part ? `${p.id} ${p.part}` : p.id)).join(', ')}</p>
            </section>
          )}
          {report.removed.length > 0 && (
            <section>
              <h4>Removed</h4>
              <p>
                {report.removed.map((p) => (p.part ? `${p.id} ${p.part}` : p.id)).join(', ')}. Their
                holes are free; jumpers stay.
              </p>
            </section>
          )}
          {report.netsChanged.length > 0 && (
            <section>
              <h4>Nets changed</h4>
              <table className="bb-report__table">
                <tbody>
                  {report.netsChanged.map((n) => (
                    <tr key={n.name}>
                      <td>{n.name}</td>
                      <td>
                        {n.added.length > 0 && <>gains {endpoints(n.added)}</>}
                        {n.added.length > 0 && n.removed.length > 0 && '; '}
                        {n.removed.length > 0 && <>loses {endpoints(n.removed)}</>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {report.packed.length > 0 && (
            <section>
              <h4>Gates packed</h4>
              <table className="bb-report__table">
                <tbody>
                  {report.packed.map((g) => (
                    <tr key={g.path}>
                      <td>{tail(g.path)}</td>
                      <td>
                        {g.dip} gate {g.section}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
          {report.defaulted.length > 0 && (
            <section>
              <h4>Package defaulted</h4>
              <p>
                {report.defaulted.map((d) => `${d.key}: ${d.part}`).join(', ')}. The Parts list had
                no choice, so the first package was used.
              </p>
            </section>
          )}
          {report.skipped.length > 0 && (
            <section>
              <h4>Skipped</h4>
              <table className="bb-report__table">
                <tbody>
                  {report.skipped.map((s) => (
                    <tr key={s.path}>
                      <td>{tail(s.path)}</td>
                      <td>{s.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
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
