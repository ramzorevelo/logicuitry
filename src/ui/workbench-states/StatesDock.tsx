import { useEffect, useRef } from 'react';
import { ChecksTab } from './dock/ChecksTab';
import { EncodingTab } from './dock/EncodingTab';
import { EquationsTab } from './dock/EquationsTab';
import { keepPanelKeys } from './dock/fields';
import { StepTab } from './dock/StepTab';
import { TableTab } from './dock/TableTab';
import { MachineInspector } from './MachineInspector';
import { checksOf } from './statesDerived';
import { activeTab, useStatesStore, type StatesDockTab } from './statesStore';
import './statesPanels.css';

const TABS: readonly (readonly [StatesDockTab, string])[] = [
  ['step', 'Step'],
  ['table', 'State table'],
  ['encoding', 'Encoding'],
  ['equations', 'Equations'],
  ['checks', 'Checks'],
];

/** Step, State table, Encoding, Equations and Checks; on a phone also Selected. */
export function StatesDock({ compact }: { compact: boolean }) {
  const tab = useStatesStore(activeTab);
  const dockTab = useStatesStore((s) => s.dockTab);
  const setDockTab = useStatesStore((s) => s.setDockTab);
  const selection = tab?.selection ?? null;
  const selKey = selection ? `${selection.kind}:${selection.id}` : null;
  const lastSel = useRef(selKey);
  // On a phone the inspector lives in this dock: a new selection opens it.
  useEffect(() => {
    if (compact && selKey && selKey !== lastSel.current) setDockTab('selected');
    lastSel.current = selKey;
  }, [compact, selKey, setDockTab]);

  const tabs = compact ? [['selected', 'Selected'] as const, ...TABS] : TABS;
  const current = !compact && dockTab === 'selected' ? 'step' : dockTab;
  const failures = tab ? checksOf(tab.machine).length : 0;
  return (
    <div className="states-dock" data-compact={compact} onKeyDown={keepPanelKeys}>
      <div className="sp-docktabs" role="tablist" aria-label="Machine panels">
        {tabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            className="sp-docktab"
            aria-selected={current === id}
            onClick={() => setDockTab(id)}
          >
            {label}
            {id === 'checks' && failures > 0 && (
              <span className="sp-badge" aria-label={`${failures} failing`}>
                {failures}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="sp-dockbody" role="tabpanel">
        {!tab ? (
          <p className="sp-note">No machine is open.</p>
        ) : current === 'selected' ? (
          <MachineInspector />
        ) : current === 'table' ? (
          <TableTab tab={tab} />
        ) : current === 'encoding' ? (
          <EncodingTab m={tab.machine} />
        ) : current === 'equations' ? (
          <EquationsTab m={tab.machine} />
        ) : current === 'checks' ? (
          <ChecksTab m={tab.machine} />
        ) : (
          <StepTab tab={tab} />
        )}
      </div>
    </div>
  );
}
