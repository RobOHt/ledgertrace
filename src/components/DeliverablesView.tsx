import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  FileSpreadsheet,
  Mail,
  MessageSquare,
  Presentation,
  TrendingUp,
} from 'lucide-react';
import type { LedgerPack, LineageNode, VerificationResult } from '../engine/types';
import { formatBps1, formatUsd, formatUsdWhole } from '../engine/verifier';

interface DeliverablesViewProps {
  pack: LedgerPack;
  result: VerificationResult;
  onTraceDeliverable: (nodeId: LineageNode['id']) => void;
}

type DeliverableKey = 'ma' | 'fc' | 'bp' | 'em' | 'sl';

export const DeliverablesView: React.FC<DeliverablesViewProps> = ({
  pack,
  result,
  onTraceDeliverable,
}) => {
  const [activeKey, setActiveKey] = useState<DeliverableKey>('ma');
  const claims = result.deliverable_claims;
  const metrics = result.metrics;

  const tabs: Array<{
    id: DeliverableKey;
    shortLabel: string;
    fullTitle: string;
    owner: string;
    stale: boolean;
    icon: React.ReactNode;
  }> = [
    {
      id: 'ma',
      shortLabel: 'Q3_Mgmt_Accounts.xlsx',
      fullTitle: 'Q3_Management_Accounts.xlsx',
      owner: 'P&L Workbook · Beth (Controller)',
      stale: claims.mgmt_c14_gross_margin.stale || claims.mgmt_c12_revenue.stale,
      icon: <FileSpreadsheet size={13} />,
    },
    {
      id: 'fc',
      shortLabel: '13_Week_Cash.xlsx',
      fullTitle: '13_Week_Cash_Forecast.xlsx',
      owner: 'Treasury Model · Simon (CFO)',
      stale: claims.forecast_runway.stale || claims.forecast_b3_revenue.stale,
      icon: <TrendingUp size={13} />,
    },
    {
      id: 'bp',
      shortLabel: 'Board_Pack_Q3.slides',
      fullTitle: 'Board_Pack_Q3.slides',
      owner: 'Slide 2 · Q3 at a Glance',
      stale: claims.board_slide_text.stale,
      icon: <Presentation size={13} />,
    },
    {
      id: 'em',
      shortLabel: 'Gmail Board Draft',
      fullTitle: 'Gmail Q3 Board Draft',
      owner: 'Executive Summary Email',
      stale: claims.gmail_draft_text.stale,
      icon: <Mail size={13} />,
    },
    {
      id: 'sl',
      shortLabel: 'Slack #leadership',
      fullTitle: 'Slack #leadership Note',
      owner: 'Monday 09:00 Update',
      stale: claims.slack_note_text.stale,
      icon: <MessageSquare size={13} />,
    },
  ];

  const staleCount = tabs.filter((t) => t.stale).length;
  const activeTab = tabs.find((t) => t.id === activeKey) ?? tabs[0];

  return (
    <section className="card" data-testid="deliverables-view">
      <div className="card-header">
        <div className="card-title-group">
          <span className="eyebrow">Downstream Deliverables · Live Formula &amp; Prose Citations</span>
          <h2 className="card-title">5 Bound Artifacts &amp; Stale-Copy Guard</h2>
        </div>
        <span className={`badge ${staleCount > 0 ? 'badge-warn' : 'badge-verified'}`}>
          {staleCount > 0 ? `${staleCount} Stale Artifact${staleCount === 1 ? '' : 's'}` : 'All 5 Synced'}
        </span>
      </div>

      <div className="deliv-tabs" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeKey === tab.id}
            data-testid={`deliverable-tab-${tab.id}`}
            className={`deliv-tab-btn ${activeKey === tab.id ? 'active' : ''}`}
            onClick={() => setActiveKey(tab.id)}
          >
            <span className={`dot-sm ${tab.stale ? 'dot-stale' : 'dot-verified'}`} />
            {tab.icon}
            <span>{tab.shortLabel}</span>
          </button>
        ))}
      </div>

      <div className="card-body">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            marginBottom: 14,
          }}
        >
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h3 style={{ fontSize: 15.5 }}>{activeTab.fullTitle}</h3>
              {activeTab.stale ? (
                <span className="badge badge-warn">
                  <AlertTriangle size={11} /> Stale / Unbound Drift
                </span>
              ) : (
                <span className="badge badge-verified">
                  <CheckCircle2 size={11} /> Live DAG Verified
                </span>
              )}
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-tertiary)', marginTop: 2 }}>
              {activeTab.owner}
            </div>
          </div>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            data-testid={`trace-deliverable-${activeTab.id}`}
            onClick={() => onTraceDeliverable(activeTab.id)}
          >
            Trace in DAG
            <ArrowUpRight size={13} />
          </button>
        </div>

        {/* Tab 1: Q3_Management_Accounts.xlsx */}
        {activeKey === 'ma' && (
          <div className="sheet-frame" data-testid="deliverable-content-ma">
            <div className="sheet-toolbar">
              <span className="mono" style={{ fontWeight: 600 }}>
                Sheet1 · Income Statement ({pack.target_period})
              </span>
              <span
                className={`badge mono ${
                  claims.mgmt_c14_gross_margin.stale ? 'badge-warn' : 'badge-verified'
                }`}
                data-testid="c14-drift-pill"
              >
                {claims.mgmt_c14_gross_margin.stale
                  ? `C14 Drift: ${claims.mgmt_c14_gross_margin.delta_bps > 0 ? '+' : ''}${claims.mgmt_c14_gross_margin.delta_bps} bps`
                  : 'C14 Drift: 0 bps · Synced'}
              </span>
            </div>
            <table className="ledger-table">
              <thead>
                <tr>
                  <th>Cell</th>
                  <th>Line Item</th>
                  <th className="num-col">Workbook / Live Value</th>
                  <th>Formula</th>
                </tr>
              </thead>
              <tbody>
                <tr className={claims.mgmt_c12_revenue.stale ? 'row-flagged' : ''}>
                  <td className="mono" style={{ fontWeight: 700, color: 'var(--accent-cobalt)' }}>
                    C12
                  </td>
                  <td style={{ fontWeight: 600 }}>Recognised Revenue, Q3</td>
                  <td className="num-col" style={{ fontWeight: 700 }}>
                    {claims.mgmt_c12_revenue.value}
                  </td>
                  <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                    {claims.mgmt_c12_revenue.formula}
                  </td>
                </tr>
                <tr>
                  <td className="mono" style={{ color: 'var(--ink-tertiary)' }}>
                    COGS
                  </td>
                  <td style={{ color: 'var(--ink-secondary)' }}>Cost of Goods Sold (GL)</td>
                  <td className="num-col" style={{ color: 'var(--ink-secondary)' }}>
                    ({formatUsd(metrics.q3_cogs_usd_cents)})
                  </td>
                  <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
                    =GL_Control!COGS
                  </td>
                </tr>
                <tr className={claims.mgmt_c13_gross_profit.stale ? 'row-flagged' : ''}>
                  <td className="mono" style={{ fontWeight: 700, color: 'var(--accent-cobalt)' }}>
                    C13
                  </td>
                  <td style={{ fontWeight: 600 }}>Gross Profit</td>
                  <td className="num-col" style={{ fontWeight: 700 }}>
                    {claims.mgmt_c13_gross_profit.value}
                  </td>
                  <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                    {claims.mgmt_c13_gross_profit.formula}
                  </td>
                </tr>
                <tr className={claims.mgmt_c14_gross_margin.stale ? 'row-flagged' : ''}>
                  <td className="mono" style={{ fontWeight: 700, color: 'var(--accent-cobalt)' }}>
                    C14
                  </td>
                  <td style={{ fontWeight: 700 }}>Gross Margin %</td>
                  <td className="num-col" data-testid="deliverable-c14-cell">
                    {claims.mgmt_c14_gross_margin.stale ? (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className="val-stale-strike">{claims.mgmt_c14_gross_margin.draft}</span>
                        <span>→</span>
                        <span className="val-live-target">{claims.mgmt_c14_gross_margin.computed}</span>
                      </div>
                    ) : (
                      <span className="double-rule-verified" style={{ color: 'var(--status-verified)', fontWeight: 700 }}>
                        {claims.mgmt_c14_gross_margin.computed}
                      </span>
                    )}
                  </td>
                  <td className="mono" style={{ fontSize: 11.5, color: 'var(--accent-cobalt)' }}>
                    {claims.mgmt_c14_gross_margin.formula}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 2: 13_Week_Cash_Forecast.xlsx */}
        {activeKey === 'fc' && (
          <div className="sheet-frame" data-testid="deliverable-content-fc">
            <div className="sheet-toolbar">
              <span className="mono" style={{ fontWeight: 600 }}>
                Treasury · 13-Week Rolling Cash Runway
              </span>
              <span className="citation-tag">Bound → Mgmt!C12</span>
            </div>
            <table className="ledger-table">
              <thead>
                <tr>
                  <th>Cell</th>
                  <th>Metric</th>
                  <th className="num-col">Value</th>
                  <th>Formula</th>
                </tr>
              </thead>
              <tbody>
                <tr className={claims.forecast_b3_revenue.stale ? 'row-flagged' : ''}>
                  <td className="mono" style={{ fontWeight: 700, color: 'var(--accent-cobalt)' }}>
                    B3
                  </td>
                  <td>Q3 Revenue, Actual</td>
                  <td className="num-col" style={{ fontWeight: 700 }}>
                    {claims.forecast_b3_revenue.value}
                  </td>
                  <td className="mono" style={{ fontSize: 11.5 }}>{claims.forecast_b3_revenue.formula}</td>
                </tr>
                <tr>
                  <td className="mono" style={{ color: 'var(--ink-tertiary)' }}>B5</td>
                  <td>Opening Cash Balance</td>
                  <td className="num-col">
                    {pack.draft_claims.board_slide_opening_cash_usd_cents !== pack.gl_control.opening_cash_usd_cents ? (
                      <>
                        <span className="val-stale-strike" style={{ marginRight: 6 }}>
                          {formatUsdWhole(pack.draft_claims.board_slide_opening_cash_usd_cents)}
                        </span>
                        <span className="val-live-target">
                          {formatUsdWhole(pack.gl_control.opening_cash_usd_cents)}
                        </span>
                      </>
                    ) : (
                      formatUsdWhole(pack.gl_control.opening_cash_usd_cents)
                    )}
                  </td>
                  <td className="mono" style={{ fontSize: 11.5 }}>=GL_Control!Cash</td>
                </tr>
                <tr>
                  <td className="mono" style={{ color: 'var(--ink-tertiary)' }}>B7</td>
                  <td>Weekly Net Burn</td>
                  <td className="num-col">{formatUsdWhole(pack.gl_control.weekly_net_burn_usd_cents)} / wk</td>
                  <td className="mono" style={{ fontSize: 11.5 }}>Canonical burn rate</td>
                </tr>
                <tr className={claims.forecast_runway.stale ? 'row-flagged' : ''}>
                  <td className="mono" style={{ fontWeight: 700, color: 'var(--accent-cobalt)' }}>
                    B9
                  </td>
                  <td style={{ fontWeight: 700 }}>Implied Cash Runway</td>
                  <td className="num-col" style={{ fontWeight: 700 }}>
                    {claims.forecast_runway.stale ? (
                      <>
                        <span className="val-stale-strike" style={{ marginRight: 6 }}>
                          {claims.forecast_runway.draft_weeks} weeks
                        </span>
                        <span className="val-live-target">
                          {claims.forecast_runway.computed_weeks} weeks
                        </span>
                      </>
                    ) : (
                      <span className="double-rule-verified" style={{ color: 'var(--status-verified)' }}>
                        {claims.forecast_runway.computed_weeks} weeks
                      </span>
                    )}
                  </td>
                  <td className="mono" style={{ fontSize: 11 }}>=ROUND((B5+0.25*B3)/B7)</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {/* Tab 3: Board_Pack_Q3.slides */}
        {activeKey === 'bp' && (
          <div className="compare-stack" data-testid="deliverable-content-bp">
            {claims.board_slide_text.stale && (
              <div className="compare-card is-draft">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span className="badge badge-warn">Stale Slide 2 Draft Copy</span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--status-warn)' }}>
                    Unbound prose · prior snapshot
                  </span>
                </div>
                <p className="artifact-quote">{claims.board_slide_text.draft}</p>
              </div>
            )}
            <div className="compare-card is-live">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge badge-verified">Live Bound Slide 2 Narrative</span>
                <div style={{ display: 'flex', gap: 5 }}>
                  <span className="citation-tag">Mgmt!C12</span>
                  <span className="citation-tag">Forecast!B9</span>
                </div>
              </div>
              <p className="artifact-quote">
                {claims.board_slide_text.computed}{' '}
                <span className="citation-tag">{metrics.q3_revenue_short}</span>
              </p>
            </div>
          </div>
        )}

        {/* Tab 4: Gmail Q3 Board Draft */}
        {activeKey === 'em' && (
          <div className="compare-stack" data-testid="deliverable-content-em">
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-hairline)',
                fontSize: 12,
              }}
            >
              <div>
                <strong>To:</strong> Board of Directors &lt;board@company.com&gt;
              </div>
              <div>
                <strong>Subject:</strong> {pack.target_period} Financial Close — Verified Highlights
              </div>
            </div>

            {claims.gmail_draft_text.stale && (
              <div className="compare-card is-draft">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span className="badge badge-warn">Stale Email Draft (Paragraph 2)</span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--status-warn)' }}>
                    +{formatBps1(pack.draft_claims.gmail_draft_qoq_bps)} QoQ vs live +{formatBps1(metrics.qoq_growth_bps)}
                  </span>
                </div>
                <p className="artifact-quote">{claims.gmail_draft_text.draft}</p>
              </div>
            )}

            <div className="compare-card is-live">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge badge-verified">Live Bound Email Narrative</span>
                <div style={{ display: 'flex', gap: 5 }}>
                  <span className="citation-tag">Mgmt!C12</span>
                  <span className="citation-tag">Mgmt!C14</span>
                </div>
              </div>
              <p className="artifact-quote">{claims.gmail_draft_text.computed}</p>
            </div>
          </div>
        )}

        {/* Tab 5: Slack #leadership Note */}
        {activeKey === 'sl' && (
          <div className="compare-stack" data-testid="deliverable-content-sl">
            {claims.slack_note_text.stale && (
              <div className="compare-card is-draft">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span className="badge badge-warn">Stale #leadership Draft</span>
                  <span className="mono" style={{ fontSize: 11, color: 'var(--status-warn)' }}>
                    Mon 09:00 · unbound quote
                  </span>
                </div>
                <p className="artifact-quote">{claims.slack_note_text.draft}</p>
              </div>
            )}
            <div className="compare-card is-live">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge badge-verified">Live Bound #leadership Message</span>
                <span className="citation-tag">Mgmt!C12 · Forecast!B9</span>
              </div>
              <p className="artifact-quote">{claims.slack_note_text.computed}</p>
            </div>
          </div>
        )}

        {/* Summary Checklist of All 5 Deliverables */}
        <div className="deliv-overview-list">
          <div className="eyebrow" style={{ marginBottom: 2 }}>
            Cross-Deliverable Synchronization Matrix
          </div>
          {tabs.map((t) => (
            <div key={t.id} className="deliv-overview-row">
              <button
                type="button"
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: 0,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  cursor: 'pointer',
                  fontWeight: activeKey === t.id ? 700 : 500,
                  color: activeKey === t.id ? 'var(--accent-cobalt)' : 'var(--ink-primary)',
                }}
                onClick={() => setActiveKey(t.id)}
              >
                <span className={`dot-sm ${t.stale ? 'dot-stale' : 'dot-verified'}`} />
                <span>{t.fullTitle}</span>
              </button>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className={`badge ${t.stale ? 'badge-warn' : 'badge-verified'}`} style={{ fontSize: 10 }}>
                  {t.stale ? 'Stale' : 'Synced'}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ padding: '2px 7px', fontSize: 11 }}
                  onClick={() => onTraceDeliverable(t.id)}
                >
                  Trace
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
