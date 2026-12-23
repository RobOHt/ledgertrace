import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  FileUp,
  RotateCcw,
  Sliders,
  Terminal,
  Upload,
} from 'lucide-react';
import { SAMPLE_CUSTOM_CSV, clonePack, parseCsvInvoicesIntoPack } from '../engine/dataset';
import type { LedgerPack, PeriodId, VerificationResult } from '../engine/types';
import { formatBps, formatUsd } from '../engine/verifier';

interface SandboxPanelProps {
  pack: LedgerPack;
  result: VerificationResult;
  onUpdatePack: (nextPack: LedgerPack, isCustomImport?: boolean) => void;
  onJumpToLineage: () => void;
}

const MCP_TOOLS = [
  {
    name: 'list_presets',
    desc: 'List all bundled read-only LedgerTrace close presets (q3-trace, cfo-cico) with metadata.',
  },
  {
    name: 'verify_close_pack',
    desc: 'Run deterministic integer-cent verification, all 8 CICO checks, and return a SHA-256 certificate.',
  },
  {
    name: 'trace_claim',
    desc: 'Trace any workbook cell or deliverable node (C14, C12, bp, em, sl) upstream to invoices & bank wires.',
  },
  {
    name: 'preview_staged_patch',
    desc: 'Dry-run a staged patch in memory and return before/after C12, C14 cascade, and GL deltas.',
  },
  {
    name: 'run_cico_eval_suite',
    desc: 'Execute all 60 CICO benchmark cases and emit a deterministic SHA-256 suite_digest.',
  },
  {
    name: 'verify_audit_certificate',
    desc: 'Re-hash canonical pack inputs and outputs to catch even a $0.01 post-signoff tampering mutation.',
  },
];

export const SandboxPanel: React.FC<SandboxPanelProps> = ({
  pack,
  result,
  onUpdatePack,
  onJumpToLineage,
}) => {
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string>(pack.invoices[0]?.id ?? '');
  const [csvText, setCsvText] = useState<string>(SAMPLE_CUSTOM_CSV);
  const [importFeedback, setImportFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState<string | null>(null);

  useEffect(() => {
    if (!pack.invoices.some((i) => i.id === selectedInvoiceId)) {
      setSelectedInvoiceId(pack.invoices[0]?.id ?? '');
    }
  }, [pack.invoices, selectedInvoiceId]);

  const activeInvoice = pack.invoices.find((i) => i.id === selectedInvoiceId) ?? pack.invoices[0];

  const updateSelectedInvoice = (
    updater: (inv: LedgerPack['invoices'][number]) => void
  ) => {
    if (!activeInvoice) return;
    const next = clonePack(pack);
    const target = next.invoices.find((i) => i.id === activeInvoice.id);
    if (!target) return;
    updater(target);
    onUpdatePack(next);
  };

  const handleUpdateGlControl = (newDollars: number) => {
    if (!Number.isFinite(newDollars) || newDollars < 0) return;
    const next = clonePack(pack);
    next.gl_control.control_revenue_usd_cents = Math.round(newDollars * 100);
    onUpdatePack(next);
  };

  const handleSyncGlToSubledger = () => {
    const next = clonePack(pack);
    next.gl_control.control_revenue_usd_cents = result.metrics.q3_revenue_usd_cents;
    onUpdatePack(next);
  };

  const handlePerturbGl = () => {
    const next = clonePack(pack);
    next.gl_control.control_revenue_usd_cents += 1_000_000; // +$10,000
    onUpdatePack(next);
  };

  const handleImportCsv = () => {
    const parsed = parseCsvInvoicesIntoPack(csvText, pack);
    if (parsed.errors.length > 0 && parsed.importedCount === 0) {
      setImportFeedback({ type: 'error', message: parsed.errors.join(' ') });
      return;
    }
    onUpdatePack(parsed.pack, true);
    setImportFeedback({
      type: 'success',
      message: `Imported ${parsed.importedCount} invoice(s) into custom pack and verified deterministically.${
        parsed.errors.length > 0 ? ` Warnings: ${parsed.errors.join(' ')}` : ''
      }`,
    });
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result ?? '');
      if (file.name.toLowerCase().endsWith('.json')) {
        try {
          const parsed = JSON.parse(content) as LedgerPack;
          if (!parsed.invoices || !parsed.gl_control || !parsed.draft_claims) {
            setImportFeedback({
              type: 'error',
              message: 'JSON file is missing required LedgerPack fields (invoices, gl_control, draft_claims).',
            });
            return;
          }
          onUpdatePack(parsed, true);
          setImportFeedback({
            type: 'success',
            message: `Loaded JSON LedgerPack "${parsed.title || parsed.pack_id}" (${parsed.invoices.length} invoices).`,
          });
        } catch {
          setImportFeedback({ type: 'error', message: 'Could not parse uploaded JSON file.' });
        }
      } else {
        setCsvText(content);
        const parsed = parseCsvInvoicesIntoPack(content, pack);
        if (parsed.importedCount === 0) {
          setImportFeedback({ type: 'error', message: parsed.errors.join(' ') });
        } else {
          onUpdatePack(parsed.pack, true);
          setImportFeedback({
            type: 'success',
            message: `Uploaded & verified ${parsed.importedCount} invoice(s) from ${file.name}.`,
          });
        }
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const copyCommand = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(cmd);
      window.setTimeout(() => setCopiedCmd(null), 1600);
    } catch {
      setCopiedCmd(null);
    }
  };

  return (
    <div data-testid="sandbox-panel">
      <div className="sandbox-top-grid">
        {/* Left: Interactive What-If Controls */}
        <section className="card" data-testid="whatif-panel">
          <div className="card-header">
            <div className="card-title-group">
              <span className="eyebrow">Live Sensitivity &amp; Perturbation Lab</span>
              <h2 className="card-title">Interactive What-If Controls</h2>
            </div>
            <span className="badge badge-cobalt">
              <Sliders size={11} /> Live Recompute
            </span>
          </div>

          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div className="field-group">
              <label className="field-label" htmlFor="whatif-invoice-select">
                Select Invoice to Perturb
              </label>
              <select
                id="whatif-invoice-select"
                className="text-input mono"
                value={activeInvoice?.id ?? ''}
                onChange={(e) => setSelectedInvoiceId(e.target.value)}
                data-testid="whatif-invoice-select"
              >
                {pack.invoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.id} · {inv.customer} ({inv.currency} {(inv.amount_cents / 100).toLocaleString()})
                  </option>
                ))}
              </select>
            </div>

            {activeInvoice && (
              <div className="form-grid">
                <div className="field-group">
                  <label className="field-label" htmlFor="whatif-service-start">
                    Service Start Date
                  </label>
                  <input
                    id="whatif-service-start"
                    type="date"
                    className="text-input mono"
                    value={activeInvoice.service_start}
                    onChange={(e) =>
                      updateSelectedInvoice((inv) => {
                        inv.service_start = e.target.value;
                      })
                    }
                    data-testid="whatif-service-start"
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="whatif-booked-period">
                    Booked Period
                  </label>
                  <select
                    id="whatif-booked-period"
                    className="text-input mono"
                    value={activeInvoice.booked_period}
                    onChange={(e) =>
                      updateSelectedInvoice((inv) => {
                        inv.booked_period = e.target.value as PeriodId;
                      })
                    }
                    data-testid="whatif-booked-period"
                  >
                    <option value="2026-Q2">2026-Q2</option>
                    <option value="2026-Q3">2026-Q3</option>
                    <option value="2026-Q4">2026-Q4</option>
                  </select>
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="whatif-amount">
                    Native Amount ({activeInvoice.currency})
                  </label>
                  <input
                    id="whatif-amount"
                    type="number"
                    step="0.01"
                    min="0"
                    className="text-input mono"
                    value={(activeInvoice.amount_cents / 100).toFixed(2)}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isFinite(val) || val < 0) return;
                      updateSelectedInvoice((inv) => {
                        inv.amount_cents = Math.round(val * 100);
                      });
                    }}
                    data-testid="whatif-amount"
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="whatif-draft-fx">
                    Draft FX Rate ({activeInvoice.currency === 'USD' ? 'USD Base = 1.0000' : `${activeInvoice.currency}/USD`})
                  </label>
                  <input
                    id="whatif-draft-fx"
                    type="number"
                    step="0.0001"
                    min="0.0001"
                    disabled={activeInvoice.currency === 'USD'}
                    className="text-input mono"
                    value={
                      activeInvoice.currency === 'USD'
                        ? '1.0000'
                        : activeInvoice.draft_fx_micro !== null
                        ? (activeInvoice.draft_fx_micro / 1_000_000).toFixed(4)
                        : ''
                    }
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isFinite(val) || val <= 0) return;
                      updateSelectedInvoice((inv) => {
                        inv.draft_fx_micro = Math.round(val * 1_000_000);
                      });
                    }}
                    data-testid="whatif-draft-fx"
                  />
                </div>
              </div>
            )}

            {/* GL Control Adjustment */}
            <div
              style={{
                padding: '12px 14px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--bg-paper)',
                border: '1px solid var(--border-hairline)',
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="field-label" style={{ margin: 0 }}>
                  GL Control {pack.gl_control.account_code} Target Revenue ($)
                </span>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleSyncGlToSubledger}
                    data-testid="whatif-gl-sync-btn"
                  >
                    Tie GL to Subledger
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={handlePerturbGl}
                    data-testid="whatif-gl-perturb-btn"
                  >
                    +$10k GL Variance
                  </button>
                </div>
              </div>
              <input
                type="number"
                step="0.01"
                className="text-input mono"
                value={(pack.gl_control.control_revenue_usd_cents / 100).toFixed(2)}
                onChange={(e) => handleUpdateGlControl(Number(e.target.value))}
                aria-label="GL Control Revenue"
                data-testid="whatif-gl-control"
              />
            </div>

            {/* Instantaneous Live Recompute Readout */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                gap: 8,
                padding: '11px 13px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--bg-subtle)',
                border: '1px solid var(--border-hairline)',
              }}
              data-testid="whatif-live-readout"
            >
              <div>
                <div className="eyebrow">Live C12 Revenue</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: 14.5 }}>
                  {formatUsd(result.metrics.q3_revenue_usd_cents)}
                </div>
              </div>
              <div>
                <div className="eyebrow">Live C14 Gross Margin</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: 14.5 }}>
                  {formatBps(result.metrics.q3_gross_margin_bps)}
                </div>
              </div>
              <div>
                <div className="eyebrow">GL-4000 Variance</div>
                <div
                  className="mono"
                  style={{
                    fontWeight: 700,
                    fontSize: 13.5,
                    color:
                      result.metrics.gl_variance_usd_cents === 0
                        ? 'var(--status-verified)'
                        : 'var(--status-alert)',
                  }}
                >
                  {formatUsd(result.metrics.gl_variance_usd_cents)}
                </div>
              </div>
              <div>
                <div className="eyebrow">Findings / Cert Prefix</div>
                <div className="mono" style={{ fontWeight: 700, fontSize: 12.5 }}>
                  {result.certificate.blocking_findings_count} blocking · {result.certificate.certificate_hash.slice(0, 10)}…
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right: Bring Your Own CSV / JSON Importer */}
        <section className="card" data-testid="csv-importer">
          <div className="card-header">
            <div className="card-title-group">
              <span className="eyebrow">Bring Your Own Ledger</span>
              <h2 className="card-title">CSV / JSON Invoice Importer</h2>
            </div>
            <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
              <FileUp size={13} />
              Upload .csv / .json
              <input
                type="file"
                accept=".csv,.json"
                onChange={handleFileUpload}
                style={{ display: 'none' }}
                data-testid="file-upload-input"
              />
            </label>
          </div>

          <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <p style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              Paste invoice CSV rows below (required columns:{' '}
              <code className="mono">
                id, customer, invoice_date, service_start, service_end, currency, amount_dollars, booked_period
              </code>
              , optional <code className="mono">draft_fx</code>) to run the deterministic CICO verification engine on your own data.
            </p>

            <textarea
              className="csv-textarea"
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              spellCheck={false}
              aria-label="Invoice CSV input"
              data-testid="csv-textarea"
            />

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setCsvText(SAMPLE_CUSTOM_CSV);
                  setImportFeedback(null);
                }}
                data-testid="load-sample-csv-btn"
              >
                <RotateCcw size={13} />
                Load Sample CSV
              </button>

              <button
                type="button"
                className="btn btn-primary"
                onClick={handleImportCsv}
                data-testid="import-csv-btn"
              >
                <Upload size={13} />
                Import &amp; Verify CSV
              </button>
            </div>

            {importFeedback && (
              <div
                data-testid="csv-import-feedback"
                style={{
                  padding: '10px 12px',
                  borderRadius: 'var(--radius-sm)',
                  fontSize: 12.5,
                  background:
                    importFeedback.type === 'success'
                      ? 'var(--status-verified-soft)'
                      : 'var(--status-alert-soft)',
                  border: `1px solid ${
                    importFeedback.type === 'success'
                      ? 'var(--status-verified-border)'
                      : 'var(--status-alert-border)'
                  }`,
                  color:
                    importFeedback.type === 'success'
                      ? 'var(--status-verified)'
                      : 'var(--status-alert)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <span>{importFeedback.message}</span>
                {importFeedback.type === 'success' && (
                  <button
                    type="button"
                    className="btn btn-verified btn-sm"
                    onClick={onJumpToLineage}
                  >
                    Inspect Lineage <ArrowRight size={12} />
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Bottom: Python & MCP Parity Panel */}
      <section className="card" data-testid="parity-panel">
        <div className="card-header">
          <div className="card-title-group">
            <span className="eyebrow">Dual-Runtime Bit-Exact Verification · TypeScript ↔ Python</span>
            <h2 className="card-title">Python Parity CLI &amp; Read-Only MCP Server (6 Tools)</h2>
          </div>
          <span className="badge badge-cobalt mono">
            <Terminal size={11} /> stdio JSON-RPC MCP
          </span>
        </div>

        <div className="card-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="hash-grid">
            <div className="hash-row">
              <span className="hash-key">active_pack</span>
              <span className="hash-val">
                {result.pack_id} · signoff_allowed={String(result.certificate.signoff_allowed)}
              </span>
            </div>
            <div className="hash-row">
              <span className="hash-key">certificate_hash</span>
              <span className="hash-val">{result.certificate.certificate_hash}</span>
            </div>
            <div className="hash-row">
              <span className="hash-key">input_hash</span>
              <span className="hash-val">{result.certificate.input_hash}</span>
            </div>
            <div className="hash-row">
              <span className="hash-key">output_hash</span>
              <span className="hash-val">{result.certificate.output_hash}</span>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="eyebrow">Reproducible CLI &amp; MCP Commands</div>
            {[
              { label: 'Cross-Runtime Parity Check (TS vs Python)', cmd: 'python3 python/verify_parity.py' },
              { label: 'TypeScript Canonical Parity Snapshot', cmd: 'npm run parity:ts' },
              { label: 'Launch Read-Only LedgerTrace MCP Server', cmd: 'python3 python/ledgertrace_mcp.py' },
            ].map((item) => (
              <div key={item.cmd} className="cli-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flexWrap: 'wrap' }}>
                  <span style={{ color: '#b4a5ab', fontSize: 11 }}>{item.label}:</span>
                  <code style={{ color: '#ffffff' }}>{item.cmd}</code>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{
                    background: 'rgba(255,255,255,0.1)',
                    color: '#ffffff',
                    borderColor: 'rgba(255,255,255,0.18)',
                  }}
                  onClick={() => copyCommand(item.cmd)}
                >
                  {copiedCmd === item.cmd ? <Check size={12} /> : <Copy size={12} />}
                  {copiedCmd === item.cmd ? 'Copied' : 'Copy'}
                </button>
              </div>
            ))}
          </div>

          <div>
            <div className="eyebrow">6 Read-Only MCP Tools Exposed by python/ledgertrace_mcp.py</div>
            <div className="mcp-tools-grid">
              {MCP_TOOLS.map((tool) => (
                <div key={tool.name} className="mcp-tool-card">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <code className="mono" style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent-cobalt)' }}>
                      {tool.name}
                    </code>
                    <span className="badge badge-verified" style={{ fontSize: 9.5 }}>
                      read-only
                    </span>
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>{tool.desc}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
