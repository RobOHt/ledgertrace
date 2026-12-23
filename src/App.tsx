import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Database,
  FlaskConical,
  GitBranch,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { BlackBoxStepper, type TamperCheckReport } from './components/BlackBoxStepper';
import { DeliverablesView } from './components/DeliverablesView';
import { EvalWorkbench } from './components/EvalWorkbench';
import { LineageGraph } from './components/LineageGraph';
import { SandboxPanel } from './components/SandboxPanel';
import { SourcesVault } from './components/SourcesVault';
import { PRESET_PACKS, clonePack } from './engine/dataset';
import type { LedgerPack, LineageNode, StagedPatch } from './engine/types';
import {
  applyPatch,
  formatBps,
  formatBps1,
  formatUsd,
  verifyCertificateIntegrity,
  verifyLedgerPack,
} from './engine/verifier';

type PresetKey = 'q3-trace' | 'cfo-cico';
type NavTab = 'lineage' | 'sources' | 'eval' | 'sandbox';

export const App: React.FC = () => {
  const [activePreset, setActivePreset] = useState<PresetKey | 'custom'>('q3-trace');
  const [pack, setPack] = useState<LedgerPack>(() => clonePack(PRESET_PACKS['q3-trace']));
  const [approvedPatchIds, setApprovedPatchIds] = useState<string[]>([]);
  const [approverName, setApproverName] = useState<string>('Beth Adams, Controller');
  const [signedBy, setSignedBy] = useState<string | null>(null);
  const [tamperResult, setTamperResult] = useState<TamperCheckReport | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('lineage');
  const [selectedNodeId, setSelectedNodeId] = useState<LineageNode['id']>('ma');
  const [selectedCellRef, setSelectedCellRef] = useState<string | null>('C14');

  const result = useMemo(
    () => verifyLedgerPack(pack, approvedPatchIds, signedBy),
    [pack, approvedPatchIds, signedBy]
  );

  const handleSelectPreset = (key: PresetKey) => {
    setActivePreset(key);
    setPack(clonePack(PRESET_PACKS[key]));
    setApprovedPatchIds([]);
    setSignedBy(null);
    setTamperResult(null);
    setSelectedNodeId('ma');
    setSelectedCellRef('C14');
  };

  const handleResetPack = () => {
    const key: PresetKey = activePreset === 'cfo-cico' ? 'cfo-cico' : 'q3-trace';
    setActivePreset(key);
    setPack(clonePack(PRESET_PACKS[key]));
    setApprovedPatchIds([]);
    setSignedBy(null);
    setTamperResult(null);
    setSelectedNodeId('ma');
    setSelectedCellRef('C14');
  };

  const handleApprovePatch = (patch: StagedPatch) => {
    setPack((prev) => applyPatch(prev, patch.action));
    setApprovedPatchIds((prev) => (prev.includes(patch.id) ? prev : [...prev, patch.id]));
    setSignedBy(null);
    setTamperResult(null);
  };

  const handleApproveAllPatches = () => {
    let nextPack = clonePack(pack);
    const nextApproved = [...approvedPatchIds];

    for (let round = 0; round < 14; round++) {
      const cur = verifyLedgerPack(nextPack, nextApproved, null);
      const patch = cur.findings.find((f) => f.suggested_patch !== null)?.suggested_patch;
      if (!patch) break;
      nextPack = applyPatch(nextPack, patch.action);
      if (!nextApproved.includes(patch.id)) {
        nextApproved.push(patch.id);
      }
    }

    setPack(nextPack);
    setApprovedPatchIds(nextApproved);
    setSignedBy(null);
    setTamperResult(null);
  };

  const handleRejectAgentWrite = (attemptId: string) => {
    setPack((prev) => applyPatch(prev, { type: 'REJECT_AGENT_WRITE', attempt_id: attemptId }));
    const patchId = `P-WRITE-${attemptId}`;
    setApprovedPatchIds((prev) => (prev.includes(patchId) ? prev : [...prev, patchId]));
    setSignedBy(null);
    setTamperResult(null);
  };

  const handleSignOff = () => {
    if (!result.certificate.signoff_allowed || approverName.trim().length === 0) return;
    setSignedBy(approverName.trim());
    setTamperResult(null);
  };

  const handleRunTamperCheck = () => {
    const tampered = clonePack(pack);
    const targetInv =
      tampered.invoices.find((i) => i.booked_period === tampered.target_period) ??
      tampered.invoices[0];
    if (!targetInv) return;

    targetInv.amount_cents += 1; // +$0.01 tampering simulation
    const check = verifyCertificateIntegrity(tampered, result.certificate);
    setTamperResult({
      valid: check.valid,
      reason: check.reason,
      recomputed_hash: check.recomputed_hash,
      original_hash: result.certificate.certificate_hash,
      invoice_id: targetInv.id,
      customer: targetInv.customer,
    });
  };

  const handleSelectNode = (nodeId: LineageNode['id'], cellRef?: string | null) => {
    setSelectedNodeId(nodeId);
    setSelectedCellRef(cellRef ?? null);
  };

  const handleTraceDeliverable = (nodeId: LineageNode['id']) => {
    setSelectedNodeId(nodeId);
    setSelectedCellRef(null);
    const el = document.getElementById('lineage-dag-section');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleUpdatePack = (nextPack: LedgerPack, isCustomImport = false) => {
    setPack(nextPack);
    if (isCustomImport) {
      setActivePreset('custom');
      setApprovedPatchIds([]);
    }
    setSignedBy(null);
    setTamperResult(null);
  };

  const metrics = result.metrics;
  const c14Claim = result.deliverable_claims.mgmt_c14_gross_margin;
  const blockedWritesCount = pack.agent_write_attempts.filter((a) => !a.approved_by_human).length;
  const isCertified = Boolean(signedBy && result.certificate.signoff_allowed);

  return (
    <div>
      {/* Sticky Topbar */}
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-lockup">
            <div className="brand-mark" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
                <rect x="3" y="3" width="7" height="7" rx="1.5" />
                <rect x="14" y="3" width="7" height="7" rx="1.5" />
                <rect x="14" y="14" width="7" height="7" rx="1.5" />
                <path d="M10 6.5h4M17.5 10v4M6.5 10v7.5h7.5" />
              </svg>
            </div>
            <div className="brand-text">
              <span className="brand-name">LedgerTrace</span>
              <span className="brand-tag">Deterministic Financial Verification IDE</span>
            </div>
          </div>

          <div className="preset-switcher" role="group" aria-label="Ledger Pack Preset">
            <button
              type="button"
              className={`preset-btn ${activePreset === 'q3-trace' ? 'active' : ''}`}
              data-testid="preset-q3-trace"
              onClick={() => handleSelectPreset('q3-trace')}
            >
              Q3 Revenue Trace
            </button>
            <button
              type="button"
              className={`preset-btn ${activePreset === 'cfo-cico' ? 'active' : ''}`}
              data-testid="preset-cfo-cico"
              onClick={() => handleSelectPreset('cfo-cico')}
            >
              CFO Board Pack (8 CICO Traps)
            </button>
            {activePreset === 'custom' && (
              <span className="badge badge-cobalt" style={{ margin: '0 4px' }}>
                Custom Import
              </span>
            )}
          </div>

          <div className="topbar-actions">
            <span
              data-testid="audit-status-pill"
              className={`badge ${
                isCertified
                  ? 'badge-solid-verified'
                  : result.certificate.signoff_allowed
                  ? 'badge-verified'
                  : 'badge-alert'
              }`}
              style={{ padding: '5px 11px', fontSize: 12 }}
            >
              {isCertified ? (
                <>
                  <CheckCircle2 size={13} /> Certified · {signedBy}
                </>
              ) : result.certificate.signoff_allowed ? (
                <>
                  <ShieldCheck size={13} /> Verified · Ready to Sign
                </>
              ) : (
                <>
                  <ShieldAlert size={13} /> Blocked · {result.certificate.blocking_findings_count} Finding
                  {result.certificate.blocking_findings_count === 1 ? '' : 's'}
                </>
              )}
            </span>

            <button
              type="button"
              className="btn btn-ghost"
              data-testid="reset-pack-btn"
              onClick={handleResetPack}
            >
              <RotateCcw size={13} />
              Reset Pack
            </button>
          </div>
        </div>
      </header>

      {/* Navigation Tabs Bar */}
      <nav className="nav-tabs-bar" aria-label="Workspace Sections">
        <div className="nav-tabs-inner">
          <div className="nav-tabs-list" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'lineage'}
              className={`nav-tab ${activeTab === 'lineage' ? 'active' : ''}`}
              data-testid="tab-lineage"
              onClick={() => setActiveTab('lineage')}
            >
              <GitBranch size={14} />
              Lineage &amp; Verification
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'sources'}
              className={`nav-tab ${activeTab === 'sources' ? 'active' : ''}`}
              data-testid="tab-sources"
              onClick={() => setActiveTab('sources')}
            >
              <Database size={14} />
              Canonical Sources
              <span className="badge badge-neutral mono" style={{ fontSize: 10 }}>
                {pack.invoices.length}
              </span>
              {blockedWritesCount > 0 && (
                <span className="badge badge-alert mono" style={{ fontSize: 10 }}>
                  {blockedWritesCount} blocked
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'eval'}
              className={`nav-tab ${activeTab === 'eval' ? 'active' : ''}`}
              data-testid="tab-eval"
              onClick={() => setActiveTab('eval')}
            >
              <FlaskConical size={14} />
              CICO Eval (60)
              <span className="badge badge-verified mono" style={{ fontSize: 10 }}>
                60/60
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'sandbox'}
              className={`nav-tab ${activeTab === 'sandbox' ? 'active' : ''}`}
              data-testid="tab-sandbox"
              onClick={() => setActiveTab('sandbox')}
            >
              <Sliders size={14} />
              Sandbox &amp; MCP
            </button>
          </div>

          <div className="pack-meta-inline mono">
            <span>{pack.target_period}</span>
            <span>·</span>
            <span>{pack.gl_control.account_code}</span>
            <span>·</span>
            <span>cert {result.certificate.certificate_hash.slice(0, 10)}…</span>
          </div>
        </div>
      </nav>

      {/* Main Content */}
      <main className="app-main">
        {activeTab === 'lineage' && (
          <>
            <div className="pack-banner">
              <div>
                <span className="eyebrow">
                  Active Audit Pack · {pack.target_period} ({pack.period_start} to {pack.period_end})
                </span>
                <h1 className="pack-banner-title">{pack.title}</h1>
                <p className="pack-banner-sub">{pack.subtitle}</p>
              </div>
            </div>

            {/* Executive Financial KPI Strip */}
            <div className="kpi-strip" data-testid="kpi-strip">
              <div className="kpi-card">
                <div className="kpi-label">
                  <span>Recognised Q3 Revenue</span>
                  <span className="mono">C12</span>
                </div>
                <div className="kpi-value" data-testid="kpi-q3-revenue">
                  {formatUsd(metrics.q3_revenue_usd_cents)}
                </div>
                <div className="kpi-sub">
                  <span className="mono" style={{ fontWeight: 600 }}>
                    {metrics.q3_revenue_short}
                  </span>
                  <span>·</span>
                  <span className="mono">+{formatBps1(metrics.qoq_growth_bps)} QoQ</span>
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">
                  <span>Gross Margin</span>
                  <span className="mono">C14 = C13/C12</span>
                </div>
                <div
                  className={`kpi-value ${c14Claim.stale ? 'is-warn' : 'is-verified'}`}
                  data-testid="kpi-c14-margin"
                >
                  {formatBps(metrics.q3_gross_margin_bps)}
                </div>
                <div className="kpi-sub">
                  {c14Claim.stale ? (
                    <span className="mono" style={{ color: 'var(--status-warn)', fontWeight: 600 }}>
                      Draft {c14Claim.draft} → Live {c14Claim.computed} ({c14Claim.delta_bps} bps)
                    </span>
                  ) : (
                    <span>Gross profit {formatUsd(metrics.q3_gross_profit_usd_cents)}</span>
                  )}
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">
                  <span>GL-4000 Tie-Out</span>
                  <span className="mono">Control</span>
                </div>
                <div
                  className={`kpi-value ${
                    metrics.gl_variance_usd_cents === 0 ? 'is-verified' : 'is-alert'
                  }`}
                  data-testid="kpi-gl-variance"
                >
                  {formatUsd(metrics.gl_variance_usd_cents)}
                </div>
                <div className="kpi-sub">
                  <span>Target:</span>
                  <span className="mono">{formatUsd(metrics.gl_control_revenue_usd_cents)}</span>
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">
                  <span>Blocking Findings</span>
                  <span className="mono">CICO Gate</span>
                </div>
                <div
                  className={`kpi-value ${
                    result.certificate.blocking_findings_count === 0 ? 'is-verified' : 'is-alert'
                  }`}
                  data-testid="kpi-blocking-count"
                >
                  {result.certificate.blocking_findings_count} Active
                </div>
                <div className="kpi-sub">
                  <span>{metrics.matched_invoice_count} bank-matched</span>
                  {metrics.deferred_q4_cents > 0 && (
                    <span className="mono">· {formatUsd(metrics.deferred_q4_cents)} Q4</span>
                  )}
                </div>
              </div>

              <div className="kpi-card">
                <div className="kpi-label">
                  <span>SHA-256 Certificate</span>
                  <span className="mono">{isCertified ? 'SIGNED' : result.certificate.signoff_allowed ? 'READY' : 'LOCKED'}</span>
                </div>
                <div className="kpi-value" style={{ fontSize: 15.5 }} data-testid="kpi-cert-prefix">
                  {result.certificate.certificate_hash.slice(0, 14)}…
                </div>
                <div className="kpi-sub">
                  <span>Runway:</span>
                  <span className="mono">{metrics.cash_runway_weeks} weeks</span>
                  <span>·</span>
                  <span className="mono">{approvedPatchIds.length} patch(es)</span>
                </div>
              </div>
            </div>

            {/* Interactive 4-Column Number Lineage DAG + Trace Inspector */}
            <LineageGraph
              pack={pack}
              result={result}
              selectedNodeId={selectedNodeId}
              selectedCellRef={selectedCellRef}
              onSelectNode={handleSelectNode}
            />

            {/* Two-Column Operational Workspace: Stepper/Sign-Off + Downstream Deliverables */}
            <div className="workspace-grid">
              <BlackBoxStepper
                pack={pack}
                result={result}
                approvedPatchIds={approvedPatchIds}
                approverName={approverName}
                signedBy={signedBy}
                tamperResult={tamperResult}
                onApproverNameChange={setApproverName}
                onApprovePatch={handleApprovePatch}
                onApproveAllPatches={handleApproveAllPatches}
                onSignOff={handleSignOff}
                onRunTamperCheck={handleRunTamperCheck}
              />

              <DeliverablesView
                pack={pack}
                result={result}
                onTraceDeliverable={handleTraceDeliverable}
              />
            </div>
          </>
        )}

        {activeTab === 'sources' && (
          <SourcesVault
            pack={pack}
            result={result}
            onRejectAgentWrite={handleRejectAgentWrite}
          />
        )}

        {activeTab === 'eval' && <EvalWorkbench />}

        {activeTab === 'sandbox' && (
          <SandboxPanel
            pack={pack}
            result={result}
            onUpdatePack={handleUpdatePack}
            onJumpToLineage={() => setActiveTab('lineage')}
          />
        )}
      </main>
    </div>
  );
};

export default App;
