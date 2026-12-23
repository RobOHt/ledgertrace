import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileCheck2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { LedgerPack, StagedPatch, VerificationResult } from '../engine/types';
import { formatUsd } from '../engine/verifier';

export interface TamperCheckReport {
  valid: boolean;
  reason: string;
  recomputed_hash: string;
  original_hash: string;
  invoice_id: string;
  customer: string;
}

interface BlackBoxStepperProps {
  pack: LedgerPack;
  result: VerificationResult;
  approvedPatchIds: string[];
  approverName: string;
  signedBy: string | null;
  tamperResult: TamperCheckReport | null;
  onApproverNameChange: (name: string) => void;
  onApprovePatch: (patch: StagedPatch) => void;
  onApproveAllPatches: () => void;
  onSignOff: () => void;
  onRunTamperCheck: () => void;
}

export const BlackBoxStepper: React.FC<BlackBoxStepperProps> = ({
  result,
  approvedPatchIds,
  approverName,
  signedBy,
  tamperResult,
  onApproverNameChange,
  onApprovePatch,
  onApproveAllPatches,
  onSignOff,
  onRunTamperCheck,
}) => {
  const [expandedSteps, setExpandedSteps] = useState<Record<number, boolean>>({
    3: true,
    4: true,
    5: true,
  });
  const [copiedCert, setCopiedCert] = useState(false);

  const toggleStep = (stepNum: number) => {
    setExpandedSteps((prev) => ({ ...prev, [stepNum]: !prev[stepNum] }));
  };

  const patchableFindings = result.findings.filter((f) => f.suggested_patch !== null);

  const handleCopyJson = async () => {
    const json = JSON.stringify(result.certificate, null, 2);
    try {
      await navigator.clipboard.writeText(json);
      setCopiedCert(true);
      window.setTimeout(() => setCopiedCert(false), 1800);
    } catch {
      setCopiedCert(false);
    }
  };

  const handleDownloadJson = () => {
    const json = JSON.stringify(result.certificate, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledgertrace-certificate-${result.pack_id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const cert = result.certificate;
  const isSigned = Boolean(signedBy && cert.signoff_allowed);

  return (
    <section className="card" data-testid="blackbox-stepper">
      <div className="card-header">
        <div className="card-title-group">
          <span className="eyebrow">Open the Black Box · Deterministic Audit Pipeline</span>
          <h2 className="card-title">5-Step Verification, Staged Patches &amp; Sign-Off</h2>
        </div>
        <span className={`badge ${cert.signoff_allowed ? 'badge-verified' : 'badge-alert'}`}>
          {cert.signoff_allowed
            ? 'All 5 Steps Reconciled'
            : `${cert.blocking_findings_count} Blocking Finding${cert.blocking_findings_count === 1 ? '' : 's'}`}
        </span>
      </div>

      <div className="card-body">
        {/* 5-Step Stepper */}
        <div className="stepper-list">
          {result.steps.map((step) => {
            const isOpen = Boolean(expandedSteps[step.step]);
            return (
              <div
                key={step.step}
                className={`step-item status-${step.status}`}
                data-testid={`stepper-step-${step.step}`}
              >
                <button
                  type="button"
                  className="step-trigger"
                  onClick={() => toggleStep(step.step)}
                  aria-expanded={isOpen}
                >
                  <div className="step-left">
                    <span className={`step-index ${step.status}`}>
                      {step.status === 'passed' ? (
                        <CheckCircle2 size={14} />
                      ) : step.status === 'flagged' ? (
                        <AlertTriangle size={13} />
                      ) : (
                        <ShieldAlert size={13} />
                      )}
                    </span>
                    <div className="step-text">
                      <div className="step-name">
                        Step {step.step} · {step.name}
                      </div>
                      <div className="step-headline">{step.headline}</div>
                    </div>
                  </div>
                  <div className="step-right">
                    <span className="step-metric" title={step.metric}>
                      {step.metric}
                    </span>
                    {isOpen ? (
                      <ChevronDown size={15} style={{ color: 'var(--ink-tertiary)' }} />
                    ) : (
                      <ChevronRight size={15} style={{ color: 'var(--ink-tertiary)' }} />
                    )}
                  </div>
                </button>

                {isOpen && (
                  <div className="step-details">
                    {step.details.map((line, i) => (
                      <div key={i} style={{ display: 'flex', gap: 6 }}>
                        <span style={{ color: 'var(--ink-tertiary)' }}>•</span>
                        <span>{line}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="section-divider" />

        {/* Staged Patch Approval Queue */}
        <div data-testid="patch-queue">
          <div className="patch-queue-header">
            <div>
              <span className="eyebrow">Source-Isolated Staged Patch Queue</span>
              <h3 style={{ fontSize: 15.5, marginTop: 2 }}>
                {result.findings.length > 0
                  ? `${result.findings.length} Active Blocking Finding${result.findings.length === 1 ? '' : 's'}`
                  : 'Zero Blocking Findings'}
              </h3>
            </div>

            {patchableFindings.length > 0 && (
              <button
                type="button"
                className="btn btn-primary"
                data-testid="approve-all-patches-btn"
                onClick={onApproveAllPatches}
              >
                <Sparkles size={14} />
                Approve All Staged Fixes
              </button>
            )}
          </div>

          {approvedPatchIds.length > 0 && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                flexWrap: 'wrap',
                marginBottom: 12,
                padding: '8px 10px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--status-verified-soft)',
                border: '1px solid var(--status-verified-border)',
                fontSize: 11.5,
              }}
            >
              <CheckCheck size={14} style={{ color: 'var(--status-verified)' }} />
              <span style={{ fontWeight: 600, color: 'var(--status-verified)' }}>
                Applied Audit Patches ({approvedPatchIds.length}):
              </span>
              {approvedPatchIds.map((pid) => (
                <span key={pid} className="badge badge-verified mono" style={{ fontSize: 10 }}>
                  {pid}
                </span>
              ))}
            </div>
          )}

          {result.findings.length === 0 ? (
            <div
              style={{
                padding: '14px 16px',
                borderRadius: 'var(--radius-md)',
                background: 'var(--status-verified-soft)',
                border: '1px solid var(--status-verified-border)',
                color: 'var(--status-verified)',
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                fontSize: 13,
                fontWeight: 500,
              }}
            >
              <ShieldCheck size={18} />
              <span>
                All accounting cutoff, PDF line-item, contract version, FX rate, GL tie-out, and downstream narrative checks pass with $0.00 variance.
              </span>
            </div>
          ) : (
            <div className="patch-list">
              {(() => {
                const seenPatchIds = new Set<string>();
                return result.findings.map((finding) => {
                  const patch = finding.suggested_patch;
                  const isDuplicatePatch = Boolean(patch && seenPatchIds.has(patch.id));
                  if (patch) seenPatchIds.add(patch.id);
                  const impactLabel =
                    finding.impact_usd_cents !== 0
                      ? `${finding.impact_usd_cents > 0 ? '+' : ''}${formatUsd(finding.impact_usd_cents)}`
                      : finding.category === 'WRITE_CONTAMINATION'
                      ? 'Source Guard'
                      : 'Formula / Copy';

                  return (
                    <div
                      key={finding.id}
                      className="patch-card"
                      data-testid={`finding-card-${finding.id}`}
                    >
                      <div className="patch-card-top">
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span className="badge badge-alert mono" style={{ fontSize: 10 }}>
                              {finding.category}
                            </span>
                            <span className="badge badge-neutral mono" style={{ fontSize: 10 }}>
                              {finding.record_id}
                            </span>
                            <span style={{ fontSize: 11, color: 'var(--ink-tertiary)' }}>
                              {finding.source_system}
                            </span>
                          </div>
                          <div className="patch-title">{finding.title}</div>
                        </div>
                        <span
                          className={`badge mono ${
                            finding.impact_usd_cents !== 0 ? 'badge-alert' : 'badge-warn'
                          }`}
                        >
                          {impactLabel}
                        </span>
                      </div>

                      <p className="patch-detail">{finding.detail}</p>

                      {patch && !isDuplicatePatch ? (
                        <>
                          <div className="diff-box">
                            <div className="diff-line diff-before">
                              <span style={{ fontWeight: 700 }}>−</span>
                              <span>{patch.diff_before}</span>
                            </div>
                            <div className="diff-line diff-after">
                              <span style={{ fontWeight: 700 }}>+</span>
                              <span>{patch.diff_after}</span>
                            </div>
                          </div>

                          <div className="patch-footer">
                            <span className="patch-rationale">{patch.rationale}</span>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              data-testid={`approve-patch-${patch.id}`}
                              onClick={() => onApprovePatch(patch)}
                            >
                              <Check size={13} />
                              Approve Staged Patch
                            </button>
                          </div>
                        </>
                      ) : patch && isDuplicatePatch ? (
                        <div
                          style={{
                            fontSize: 11.5,
                            color: 'var(--ink-secondary)',
                            background: 'var(--bg-subtle)',
                            padding: '7px 10px',
                            borderRadius: 'var(--radius-sm)',
                          }}
                        >
                          Resolved together when staged patch <code className="mono">{patch.id}</code> above is approved.
                        </div>
                      ) : (
                        <div
                          style={{
                            fontSize: 11.5,
                            color: 'var(--ink-secondary)',
                            background: 'var(--bg-subtle)',
                            padding: '7px 10px',
                            borderRadius: 'var(--radius-sm)',
                          }}
                        >
                          Direct GL overrides are prohibited. Approve the upstream subledger staged patch(es) above so GL tie-out resolves naturally to $0.00.
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          )}
        </div>

        <div className="section-divider" />

        {/* Human Sign-Off & SHA-256 Verification Certificate Panel */}
        <div
          className={`cert-panel ${
            isSigned ? 'is-certified' : !cert.signoff_allowed ? 'is-locked' : ''
          }`}
          data-testid="signoff-panel"
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <span className="eyebrow">Cryptographic Audit Attestation · {cert.schema_version}</span>
              <h3 style={{ fontSize: 15.5, marginTop: 2 }}>
                Human Sign-Off &amp; SHA-256 Verification Certificate
              </h3>
            </div>
            {isSigned ? (
              <span className="badge badge-solid-verified" data-testid="cert-status-badge">
                <FileCheck2 size={12} /> Certified by {signedBy}
              </span>
            ) : cert.signoff_allowed ? (
              <span className="badge badge-verified" data-testid="cert-status-badge">
                <ShieldCheck size={12} /> Unlocked · Ready to Sign
              </span>
            ) : (
              <span className="badge badge-alert" data-testid="cert-status-badge">
                <Lock size={12} /> Sign-Off Locked
              </span>
            )}
          </div>

          {!cert.signoff_allowed && (
            <div style={{ fontSize: 12.5, color: 'var(--status-alert)' }}>
              Sign-off is blocked until blocking findings equal 0 (currently{' '}
              <strong className="mono">{cert.blocking_findings_count}</strong>) and GL variance equals $0.00 (currently{' '}
              <strong className="mono">{formatUsd(cert.gl_variance_usd_cents)}</strong>).
            </div>
          )}

          <div className="cert-signoff-row">
            <input
              type="text"
              className="text-input"
              style={{ flex: 1, minWidth: 200 }}
              value={approverName}
              disabled={!cert.signoff_allowed}
              onChange={(e) => onApproverNameChange(e.target.value)}
              placeholder="Approver Name & Title"
              aria-label="Approver Name"
              data-testid="approver-name-input"
            />
            <button
              type="button"
              className="btn btn-verified"
              disabled={!cert.signoff_allowed || approverName.trim().length === 0}
              onClick={onSignOff}
              data-testid="signoff-btn"
            >
              <FileCheck2 size={14} />
              {isSigned ? 'Re-Issue Signed Certificate' : 'Sign Off & Issue Certificate'}
            </button>
          </div>

          <div className="hash-grid">
            <div className="hash-row">
              <span className="hash-key">certificate_hash</span>
              <span className="hash-val" data-testid="cert-hash">
                {cert.certificate_hash}
              </span>
            </div>
            <div className="hash-row">
              <span className="hash-key">input_hash</span>
              <span className="hash-val" data-testid="input-hash">
                {cert.input_hash}
              </span>
            </div>
            <div className="hash-row">
              <span className="hash-key">output_hash</span>
              <span className="hash-val" data-testid="output-hash">
                {cert.output_hash}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleCopyJson}
              data-testid="copy-cert-btn"
            >
              {copiedCert ? <Check size={13} /> : <Copy size={13} />}
              {copiedCert ? 'Copied JSON' : 'Copy JSON'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleDownloadJson}
              data-testid="download-cert-btn"
            >
              <Download size={13} />
              Download JSON
            </button>
            <button
              type="button"
              className="btn btn-danger-outline btn-sm"
              onClick={onRunTamperCheck}
              data-testid="tamper-check-btn"
            >
              <ShieldAlert size={13} />
              Run $0.01 Tamper Check
            </button>
          </div>

          {tamperResult && (
            <div className="tamper-box" data-testid="tamper-check-result">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <span className="badge badge-alert">
                  <ShieldAlert size={11} />
                  {tamperResult.valid ? 'INTEGRITY INTACT' : 'TAMPER CAUGHT — HASH MISMATCH'}
                </span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--status-alert)' }}>
                  Simulated +$0.01 mutation on {tamperResult.invoice_id} ({tamperResult.customer})
                </span>
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-primary)' }}>{tamperResult.reason}</div>
              <div className="hash-grid" style={{ background: '#ffffff' }}>
                <div className="hash-row">
                  <span className="hash-key">certified_hash</span>
                  <span className="hash-val" style={{ color: 'var(--status-verified)' }}>
                    {tamperResult.original_hash}
                  </span>
                </div>
                <div className="hash-row">
                  <span className="hash-key">tampered_hash</span>
                  <span className="hash-val" style={{ color: 'var(--status-alert)' }}>
                    {tamperResult.recomputed_hash}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
