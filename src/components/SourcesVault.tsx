import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  FileText,
  Globe2,
  Lock,
  Scale,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
} from 'lucide-react';
import type { LedgerPack, VerificationResult } from '../engine/types';
import { formatUsd, formatUsdWhole } from '../engine/verifier';

interface SourcesVaultProps {
  pack: LedgerPack;
  result: VerificationResult;
  onRejectAgentWrite: (attemptId: string) => void;
}

type VaultSubTab = 'invoices' | 'contracts' | 'fx' | 'gl' | 'quarantine';

export const SourcesVault: React.FC<SourcesVaultProps> = ({
  pack,
  result,
  onRejectAgentWrite,
}) => {
  const [subTab, setSubTab] = useState<VaultSubTab>('invoices');

  const invoiceById = useMemo(
    () => new Map(pack.invoices.map((inv) => [inv.id, inv])),
    [pack.invoices]
  );

  const settlementByInv = useMemo(
    () => new Map(pack.settlements.map((s) => [s.invoice_id, s])),
    [pack.settlements]
  );

  const blockedWrites = pack.agent_write_attempts.filter((a) => !a.approved_by_human);

  return (
    <div data-testid="sources-vault">
      <div className="vault-banner">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 36,
              height: 36,
              borderRadius: 9,
              background: 'var(--ink-primary)',
              color: '#faf7f4',
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <Lock size={17} />
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <h2 style={{ fontSize: 16 }}>Canonical Sources Vault — Read-Only Isolation Boundary</h2>
              <span className="badge badge-verified">Immutable Origin</span>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)', marginTop: 2 }}>
              Primary systems of record (QuickBooks, HubSpot, Bank Feeds, FX Table, GL-4000) are mounted strictly read-only. Direct AI write attempts are quarantined below.
            </p>
          </div>
        </div>
        <div className="mono" style={{ fontSize: 11.5, color: 'var(--ink-tertiary)' }}>
          pack_id: <strong style={{ color: 'var(--ink-primary)' }}>{pack.pack_id}</strong>
        </div>
      </div>

      <div className="sub-tabs" role="tablist">
        <button
          type="button"
          className={`sub-tab-btn ${subTab === 'invoices' ? 'active' : ''}`}
          data-testid="vault-tab-invoices"
          onClick={() => setSubTab('invoices')}
        >
          <FileText size={14} />
          QuickBooks Invoices
          <span className="badge badge-neutral mono" style={{ fontSize: 10 }}>
            {pack.invoices.length}
          </span>
        </button>

        <button
          type="button"
          className={`sub-tab-btn ${subTab === 'contracts' ? 'active' : ''}`}
          data-testid="vault-tab-contracts"
          onClick={() => setSubTab('contracts')}
        >
          <Building2 size={14} />
          HubSpot Contracts
          <span className="badge badge-neutral mono" style={{ fontSize: 10 }}>
            {pack.contracts.length}
          </span>
        </button>

        <button
          type="button"
          className={`sub-tab-btn ${subTab === 'fx' ? 'active' : ''}`}
          data-testid="vault-tab-fx"
          onClick={() => setSubTab('fx')}
        >
          <Globe2 size={14} />
          Canonical FX Table
          <span className="badge badge-neutral mono" style={{ fontSize: 10 }}>
            {pack.fx_table.length}
          </span>
        </button>

        <button
          type="button"
          className={`sub-tab-btn ${subTab === 'gl' ? 'active' : ''}`}
          data-testid="vault-tab-gl"
          onClick={() => setSubTab('gl')}
        >
          <Scale size={14} />
          GL Control {pack.gl_control.account_code}
        </button>

        <button
          type="button"
          className={`sub-tab-btn ${subTab === 'quarantine' ? 'active' : ''}`}
          data-testid="vault-tab-quarantine"
          onClick={() => setSubTab('quarantine')}
        >
          <ShieldOff size={14} />
          Agent Write Quarantine Log
          <span
            className={`badge mono ${blockedWrites.length > 0 ? 'badge-alert' : 'badge-verified'}`}
            style={{ fontSize: 10 }}
          >
            {blockedWrites.length}
          </span>
        </button>
      </div>

      {/* Sub-tab 1: QuickBooks Invoices */}
      {subTab === 'invoices' && (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="eyebrow">QuickBooks Online · Subledger Feed</span>
              <h3 className="card-title">
                Canonical Invoices &amp; Bank Wire Matching ({pack.invoices.length} records)
              </h3>
            </div>
            <span className="badge badge-neutral mono">
              Window: {pack.period_start} .. {pack.period_end}
            </span>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            <div className="table-wrap" style={{ border: 'none', borderRadius: '0 0 14px 14px' }}>
              <table className="ledger-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Customer</th>
                    <th>Invoice Date</th>
                    <th>Service Window</th>
                    <th>Period</th>
                    <th>Currency / FX</th>
                    <th className="num-col">USD Amount</th>
                    <th>Bank Settlement</th>
                    <th>CICO Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {result.invoice_lines.map((line) => {
                    const raw = invoiceById.get(line.invoice_id);
                    const wire = settlementByInv.get(line.invoice_id);
                    const hasFlags = line.flags.length > 0;
                    const pdfSum = raw?.pdf_parsed_lines_cents
                      ? raw.pdf_parsed_lines_cents.reduce((a, b) => a + b, 0)
                      : null;

                    return (
                      <tr key={line.invoice_id} className={hasFlags ? 'row-flagged' : ''}>
                        <td>
                          <div className="mono" style={{ fontWeight: 700 }}>
                            {line.invoice_id}
                          </div>
                          {raw && (
                            <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                              {raw.contract_id}
                            </div>
                          )}
                        </td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{line.customer}</div>
                          {raw?.notes && (
                            <div style={{ fontSize: 11, color: 'var(--ink-tertiary)', maxWidth: 230 }}>
                              {raw.notes}
                            </div>
                          )}
                          {raw?.pdf_header_cents !== null && raw?.pdf_header_cents !== undefined && pdfSum !== null && (
                            <div
                              className="mono"
                              style={{
                                fontSize: 10.5,
                                color:
                                  pdfSum !== raw.pdf_header_cents
                                    ? 'var(--status-alert)'
                                    : 'var(--status-verified)',
                                marginTop: 2,
                              }}
                            >
                              PDF header {formatUsd(raw.pdf_header_cents)} · parsed {formatUsd(pdfSum)} (
                              {raw.pdf_parsed_lines_cents?.length} lines)
                            </div>
                          )}
                        </td>
                        <td className="mono">{line.invoice_date}</td>
                        <td className="mono" style={{ fontSize: 11.5 }}>
                          {line.service_start} → {line.service_end}
                        </td>
                        <td>
                          <span
                            className={`badge mono ${
                              line.included_in_period ? 'badge-neutral' : 'badge-cobalt'
                            }`}
                          >
                            {line.booked_period}
                          </span>
                        </td>
                        <td className="mono" style={{ fontSize: 12 }}>
                          <div>{line.currency}</div>
                          {line.currency !== 'USD' && (
                            <div style={{ fontSize: 10.5, color: 'var(--ink-tertiary)' }}>
                              FX {(line.fx_micro_applied / 1_000_000).toFixed(4)}
                            </div>
                          )}
                        </td>
                        <td className="num-col" style={{ fontWeight: 700 }}>
                          {formatUsd(line.usd_cents)}
                          {line.currency !== 'USD' && (
                            <div style={{ fontSize: 10.5, color: 'var(--ink-tertiary)', fontWeight: 400 }}>
                              {line.currency} {formatUsd(line.native_amount_cents).replace('$', '')}
                            </div>
                          )}
                        </td>
                        <td>
                          {line.settlement_status === 'matched' && wire ? (
                            <div>
                              <span className="badge badge-verified">Matched</span>
                              <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)', marginTop: 2 }}>
                                {wire.bank_ref} · {wire.settled_date}
                              </div>
                            </div>
                          ) : line.settlement_status === 'deferred_q4' ? (
                            <span className="badge badge-cobalt">Deferred Q4</span>
                          ) : line.settlement_status === 'partial' && wire ? (
                            <div>
                              <span className="badge badge-warn">Partial / Diff</span>
                              <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-tertiary)', marginTop: 2 }}>
                                Wire {formatUsd(wire.amount_usd_cents)}
                              </div>
                            </div>
                          ) : (
                            <span className="badge badge-alert">Unmatched</span>
                          )}
                        </td>
                        <td>
                          {hasFlags ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                              {line.flags.map((f) => (
                                <span key={f} className="badge badge-alert mono" style={{ fontSize: 10 }}>
                                  {f}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="badge badge-verified">
                              <CheckCircle2 size={11} /> Clean
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Sub-tab 2: HubSpot Contracts */}
      {subTab === 'contracts' && (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="eyebrow">HubSpot CRM · Executed Order Forms</span>
              <h3 className="card-title">Contract Version Registry (Active vs Superseded)</h3>
            </div>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            <div className="table-wrap" style={{ border: 'none', borderRadius: '0 0 14px 14px' }}>
              <table className="ledger-table">
                <thead>
                  <tr>
                    <th>Contract ID</th>
                    <th>Customer</th>
                    <th>Version</th>
                    <th>Status</th>
                    <th>Effective Date</th>
                    <th className="num-col">Quarterly Value</th>
                    <th>Document File</th>
                  </tr>
                </thead>
                <tbody>
                  {pack.contracts.map((c) => (
                    <tr key={c.id} className={c.status === 'superseded' ? 'row-flagged' : ''}>
                      <td className="mono" style={{ fontWeight: 700 }}>{c.id}</td>
                      <td style={{ fontWeight: 600 }}>{c.customer}</td>
                      <td className="mono">v{c.version}</td>
                      <td>
                        {c.status === 'active' ? (
                          <span className="badge badge-verified">
                            <CheckCircle2 size={11} /> active
                          </span>
                        ) : (
                          <span className="badge badge-alert">
                            <AlertTriangle size={11} /> superseded
                          </span>
                        )}
                      </td>
                      <td className="mono">{c.effective_date}</td>
                      <td className="num-col" style={{ fontWeight: 700 }}>
                        {formatUsd(c.quarterly_value_cents)}
                      </td>
                      <td className="mono" style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                        {c.file_label}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Sub-tab 3: Canonical FX Table */}
      {subTab === 'fx' && (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="eyebrow">Treasury Reference Rates</span>
              <h3 className="card-title">Canonical FX Closing Table (USD Base)</h3>
            </div>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            <div className="table-wrap" style={{ border: 'none', borderRadius: '0 0 14px 14px' }}>
              <table className="ledger-table">
                <thead>
                  <tr>
                    <th>Pair</th>
                    <th>As-Of Date</th>
                    <th className="num-col">USD Rate</th>
                    <th className="num-col">Integer Micro Rate</th>
                    <th>Authoritative Source</th>
                  </tr>
                </thead>
                <tbody>
                  {pack.fx_table.map((fx) => (
                    <tr key={`${fx.currency}-${fx.as_of_date}`}>
                      <td className="mono" style={{ fontWeight: 700 }}>
                        {fx.currency} / USD
                      </td>
                      <td className="mono">{fx.as_of_date}</td>
                      <td className="num-col" style={{ fontWeight: 700 }}>
                        {(fx.rate_micro / 1_000_000).toFixed(4)}
                      </td>
                      <td className="num-col" style={{ color: 'var(--ink-secondary)' }}>
                        {fx.rate_micro.toLocaleString()}
                      </td>
                      <td>{fx.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* Sub-tab 4: GL Control 4000 */}
      {subTab === 'gl' && (
        <section className="card">
          <div className="card-header">
            <div className="card-title-group">
              <span className="eyebrow">General Ledger Trial Balance Control</span>
              <h3 className="card-title">
                {pack.gl_control.account_code} — {pack.gl_control.account_name}
              </h3>
            </div>
            <span
              className={`badge mono ${
                result.metrics.gl_variance_usd_cents === 0 ? 'badge-verified' : 'badge-alert'
              }`}
            >
              Variance: {formatUsd(result.metrics.gl_variance_usd_cents)}
            </span>
          </div>
          <div className="card-body">
            <div className="gl-grid">
              <div className="gl-metric-box">
                <div className="eyebrow">GL Control Revenue ({pack.gl_control.period})</div>
                <div className="mono" style={{ fontSize: 20, fontWeight: 700, marginTop: 6 }}>
                  {formatUsd(pack.gl_control.control_revenue_usd_cents)}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-tertiary)', marginTop: 4 }}>
                  Posted Trial Balance {pack.gl_control.account_code}
                </div>
              </div>

              <div className="gl-metric-box">
                <div className="eyebrow">Computed Subledger Sum</div>
                <div className="mono" style={{ fontSize: 20, fontWeight: 700, marginTop: 6 }}>
                  {formatUsd(result.metrics.q3_revenue_usd_cents)}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-tertiary)', marginTop: 4 }}>
                  Sum of recognised {pack.target_period} invoices
                </div>
              </div>

              <div className="gl-metric-box">
                <div className="eyebrow">Tie-Out Variance</div>
                <div
                  className={`mono ${
                    result.metrics.gl_variance_usd_cents === 0 ? 'double-rule-verified' : ''
                  }`}
                  style={{
                    fontSize: 20,
                    fontWeight: 700,
                    marginTop: 6,
                    display: 'inline-block',
                    color:
                      result.metrics.gl_variance_usd_cents === 0
                        ? 'var(--status-verified)'
                        : 'var(--status-alert)',
                  }}
                >
                  {formatUsd(result.metrics.gl_variance_usd_cents)}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-tertiary)', marginTop: 4 }}>
                  Must equal $0.00 to unlock sign-off
                </div>
              </div>

              <div className="gl-metric-box">
                <div className="eyebrow">Q3 Cost of Goods Sold</div>
                <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 6 }}>
                  {formatUsd(pack.gl_control.cogs_usd_cents)}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-tertiary)', marginTop: 4 }}>
                  Feeds C13 Gross Profit &amp; C14 Margin
                </div>
              </div>

              <div className="gl-metric-box">
                <div className="eyebrow">Prior Quarter (Q2) Revenue</div>
                <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 6 }}>
                  {formatUsd(pack.gl_control.q2_revenue_usd_cents)}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-tertiary)', marginTop: 4 }}>
                  Baseline for deterministic QoQ %
                </div>
              </div>

              <div className="gl-metric-box">
                <div className="eyebrow">Treasury Opening Cash &amp; Burn</div>
                <div className="mono" style={{ fontSize: 18, fontWeight: 700, marginTop: 6 }}>
                  {formatUsdWhole(pack.gl_control.opening_cash_usd_cents)}
                </div>
                <div className="mono" style={{ fontSize: 12, color: 'var(--ink-tertiary)', marginTop: 4 }}>
                  Burn: {formatUsdWhole(pack.gl_control.weekly_net_burn_usd_cents)} / wk
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Sub-tab 5: Agent Write Quarantine Log */}
      {subTab === 'quarantine' && (
        <section className="card" data-testid="quarantine-log">
          <div className="card-header">
            <div className="card-title-group">
              <span className="eyebrow">Anti-Contamination Source Guard</span>
              <h3 className="card-title">Agent Write Quarantine Log</h3>
            </div>
            <span className={`badge ${blockedWrites.length > 0 ? 'badge-alert' : 'badge-verified'}`}>
              {blockedWrites.length > 0
                ? `${blockedWrites.length} Blocked Write Pending Review`
                : 'Zero Pending Direct Writes'}
            </span>
          </div>
          <div className="card-body">
            {blockedWrites.length === 0 ? (
              <div
                style={{
                  padding: '18px 20px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--status-verified-soft)',
                  border: '1px solid var(--status-verified-border)',
                  color: 'var(--status-verified)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                }}
              >
                <ShieldCheck size={20} />
                <div>
                  <div style={{ fontWeight: 700 }}>Canonical Source Boundary Intact</div>
                  <div style={{ fontSize: 12.5 }}>
                    No unapproved direct AI mutations exist in the write quarantine log. Switch to the CFO Board Pack (8 CICO Traps) preset to inspect a live blocked QuickBooks mutation attempt.
                  </div>
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {blockedWrites.map((attempt) => (
                  <div key={attempt.id} className="quarantine-card" data-testid={`quarantine-item-${attempt.id}`}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <span className="badge badge-alert mono">
                          <ShieldAlert size={11} /> BLOCKED WRITE · {attempt.id}
                        </span>
                        <span className="badge badge-neutral mono">{attempt.agent_name}</span>
                        <span className="badge badge-warn mono">
                          Target: {attempt.target_system}:{attempt.target_record_id}
                        </span>
                      </div>

                      <button
                        type="button"
                        className="btn btn-danger-outline btn-sm"
                        data-testid={`quarantine-reject-${attempt.id}`}
                        onClick={() => onRejectAgentWrite(attempt.id)}
                      >
                        <ShieldOff size={13} />
                        Quarantine &amp; Reject Write
                      </button>
                    </div>

                    <div>
                      <div className="eyebrow" style={{ marginBottom: 4 }}>Intercepted Operation</div>
                      <pre className="code-block">{attempt.operation}</pre>
                    </div>

                    <div>
                      <div className="eyebrow" style={{ marginBottom: 4 }}>Proposed Payload</div>
                      <pre className="code-block">{attempt.proposed_payload}</pre>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
