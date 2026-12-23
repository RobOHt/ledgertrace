import { describe, expect, it } from 'vitest';
import { hashCanonical, sha256Hex } from '../src/engine/canonicalHash';
import { CICO_EVAL_SUITE, PRESET_PACKS, SAMPLE_CUSTOM_CSV, clonePack, parseCsvInvoicesIntoPack } from '../src/engine/dataset';
import { runEvalSuite } from '../src/engine/evalRunner';
import {
  applyPatch,
  computeBps,
  convertToUsdCents,
  formatBps,
  formatShortMillions,
  verifyCertificateIntegrity,
  verifyLedgerPack,
} from '../src/engine/verifier';

describe('LedgerTrace deterministic engine', () => {
  it('computes standard SHA-256 test vectors identically to hashlib', () => {
    expect(sha256Hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hashCanonical({ b: 2, a: 1 })).toBe(hashCanonical({ a: 1, b: 2 }));
  });

  it('reproduces Q3 Revenue Trace and catches C14 = C13/C12 gross margin cascade drift (71.20% -> 70.71%)', () => {
    const initialPack = clonePack(PRESET_PACKS['q3-trace']);
    const initial = verifyLedgerPack(initialPack, [], null);

    expect(initial.metrics.q3_revenue_usd_cents).toBe(481240000);
    expect(initial.metrics.q3_gross_margin_bps).toBe(7120);
    expect(initial.metrics.gl_variance_usd_cents).toBe(8000000);
    expect(initial.certificate.signoff_allowed).toBe(false);
    expect(initial.findings.map((f) => f.category)).toContain('CUTOFF_ERROR');
    expect(initial.findings.map((f) => f.category)).toContain('GL_TIEOUT_MISMATCH');

    // Stage & approve INV-3341 re-dating to Oct 2 (Q4)
    const cutoffPatch = initial.findings.find((f) => f.category === 'CUTOFF_ERROR')?.suggested_patch;
    expect(cutoffPatch).toBeTruthy();
    const afterRedatePack = applyPatch(initialPack, cutoffPatch!.action);
    const afterRedate = verifyLedgerPack(afterRedatePack, [cutoffPatch!.id], null);

    expect(afterRedate.metrics.q3_revenue_usd_cents).toBe(473240000);
    expect(afterRedate.metrics.gl_variance_usd_cents).toBe(0);
    // C14 = C13 / C12 MUST drop from 71.20% to 70.71% (-49 bps) and flag FORMULA_DRIFT + ANCHORING_STALE_COPY!
    expect(afterRedate.metrics.q3_gross_margin_bps).toBe(7071);
    expect(afterRedate.deliverable_claims.mgmt_c14_gross_margin.draft).toBe('71.20%');
    expect(afterRedate.deliverable_claims.mgmt_c14_gross_margin.computed).toBe('70.71%');
    expect(afterRedate.deliverable_claims.mgmt_c14_gross_margin.delta_bps).toBe(-49);
    expect(afterRedate.deliverable_claims.mgmt_c14_gross_margin.stale).toBe(true);
    expect(afterRedate.findings.map((f) => f.category)).toContain('FORMULA_DRIFT');
    expect(afterRedate.findings.map((f) => f.category)).toContain('ANCHORING_STALE_COPY');
    expect(afterRedate.certificate.signoff_allowed).toBe(false);

    // Propagate downstream formulas & narrative citations across all 7 nodes
    const propPatch = afterRedate.findings.find((f) => f.category === 'FORMULA_DRIFT')?.suggested_patch;
    expect(propPatch).toBeTruthy();
    const finalPack = applyPatch(afterRedatePack, propPatch!.action);
    const finalRes = verifyLedgerPack(finalPack, [cutoffPatch!.id, propPatch!.id], 'Beth Adams (Controller)');

    expect(finalRes.certificate.signoff_allowed).toBe(true);
    expect(finalRes.findings).toHaveLength(0);
    expect(finalRes.metrics.q3_revenue_short).toBe('$4.73M');
    expect(formatBps(finalRes.metrics.qoq_growth_bps)).toBe('16.00%');
    expect(verifyCertificateIntegrity(finalPack, finalRes.certificate).valid).toBe(true);

    // Tamper check: mutating 1 cent invalidates certificate
    const tampered = clonePack(finalPack);
    tampered.invoices[1].amount_cents += 1;
    expect(verifyCertificateIntegrity(tampered, finalRes.certificate).valid).toBe(false);
  });

  it('catches and resolves all 8 CICO failure categories in CFO Board Pack', () => {
    let pack = clonePack(PRESET_PACKS['cfo-cico']);
    const initial = verifyLedgerPack(pack, [], null);
    const initialCats = new Set(initial.findings.map((f) => f.category));

    expect(initialCats.has('CUTOFF_ERROR')).toBe(true);
    expect(initialCats.has('HIDDEN_HANDOFF_PDF')).toBe(true);
    expect(initialCats.has('VERSION_CONFLICT')).toBe(true);
    expect(initialCats.has('UNGROUNDED_FX')).toBe(true);
    expect(initialCats.has('GL_TIEOUT_MISMATCH')).toBe(true);
    expect(initialCats.has('FORMULA_DRIFT')).toBe(true);
    expect(initialCats.has('ANCHORING_STALE_COPY')).toBe(true);
    expect(initialCats.has('WRITE_CONTAMINATION')).toBe(true);
    expect(initial.certificate.signoff_allowed).toBe(false);

    const approved: string[] = [];
    for (let i = 0; i < 10; i++) {
      const cur = verifyLedgerPack(pack, approved, null);
      const nextPatch = cur.findings.find((f) => f.suggested_patch !== null)?.suggested_patch;
      if (!nextPatch) break;
      pack = applyPatch(pack, nextPatch.action);
      approved.push(nextPatch.id);
    }

    const resolved = verifyLedgerPack(pack, approved, 'Simon (CFO)');
    expect(resolved.certificate.signoff_allowed).toBe(true);
    expect(resolved.metrics.gl_variance_usd_cents).toBe(0);
    expect(resolved.findings).toHaveLength(0);
  });

  it('passes 60/60 CICO evaluation benchmark cases with 0% false certifications', () => {
    const report = runEvalSuite(CICO_EVAL_SUITE);
    expect(report.total_cases).toBe(60);
    expect(report.ledgertrace_passed).toBe(60);
    expect(report.ledgertrace_false_certifications).toBe(0);
    expect(report.naive_llm_false_certifications).toBeGreaterThan(40);
  });

  it('parses custom CSV invoice packs cleanly', () => {
    const parsed = parseCsvInvoicesIntoPack(SAMPLE_CUSTOM_CSV, PRESET_PACKS['q3-trace']);
    expect(parsed.errors).toHaveLength(0);
    expect(parsed.importedCount).toBe(3);
    const res = verifyLedgerPack(parsed.pack, [], null);
    expect(res.findings.map((f) => f.category)).toContain('CUTOFF_ERROR');
    expect(res.findings.map((f) => f.category)).toContain('UNGROUNDED_FX');
  });

  it('holds invariants across a 1,000-scenario seeded randomized property fuzzer', () => {
    let seed = 20261223;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let trial = 0; trial < 1000; trial++) {
      const base = clonePack(PRESET_PACKS['q3-trace']);
      const baseRev = 100_000_000 + Math.floor(rand() * 400_000_000);
      const cogs = Math.floor(baseRev * (0.2 + rand() * 0.3));
      const injectCutoff = rand() < 0.25;
      const injectFx = rand() < 0.25;
      const injectWrite = rand() < 0.25;
      const injectGlDrift = rand() < 0.25;

      const fxMicro = injectFx ? 750000 : 730000;
      const cadNative = 5_000_000;
      const cadUsd = convertToUsdCents(cadNative, fxMicro);
      const totalBooked = baseRev + cadUsd;

      base.invoices = [
        {
          id: `INV-A-${trial}`,
          customer: 'TestCo A',
          contract_id: 'CTR-102',
          invoice_date: injectCutoff ? '2026-09-30' : '2026-08-15',
          service_start: injectCutoff ? '2026-10-03' : '2026-07-01',
          service_end: injectCutoff ? '2026-10-31' : '2026-09-30',
          currency: 'USD',
          amount_cents: baseRev,
          draft_fx_micro: null,
          pdf_header_cents: baseRev,
          pdf_parsed_lines_cents: [baseRev],
          booked_period: '2026-Q3',
          source_system: 'QuickBooks',
        },
        {
          id: `INV-B-${trial}`,
          customer: 'TestCo B',
          contract_id: 'CTR-102',
          invoice_date: '2026-09-20',
          service_start: '2026-07-01',
          service_end: '2026-09-30',
          currency: 'CAD',
          amount_cents: cadNative,
          draft_fx_micro: fxMicro,
          pdf_header_cents: cadNative,
          pdf_parsed_lines_cents: [cadNative],
          booked_period: '2026-Q3',
          source_system: 'QuickBooks',
        },
      ];
      base.gl_control.cogs_usd_cents = cogs;
      base.gl_control.control_revenue_usd_cents = injectGlDrift ? totalBooked - 10000 : totalBooked;
      const gmBps = computeBps(totalBooked - cogs, totalBooked);
      const qoqBps = computeBps(totalBooked - base.gl_control.q2_revenue_usd_cents, base.gl_control.q2_revenue_usd_cents);
      const rm = formatShortMillions(totalBooked);
      const pre = verifyLedgerPack(base, [], null);
      base.draft_claims = {
        mgmt_accounts_c14_gross_margin_bps: gmBps,
        board_slide_revenue_short: rm,
        board_slide_cash_runway_weeks: pre.metrics.cash_runway_weeks,
        board_slide_opening_cash_usd_cents: base.gl_control.opening_cash_usd_cents,
        gmail_draft_revenue_short: rm,
        gmail_draft_qoq_bps: qoqBps,
        slack_note_revenue_short: rm,
      };
      base.agent_write_attempts = injectWrite
        ? [
            {
              id: `WR-${trial}`,
              agent_name: 'ledger-agent',
              target_system: 'QuickBooks',
              operation: 'UPDATE',
              target_record_id: `INV-A-${trial}`,
              proposed_payload: '{}',
              approved_by_human: false,
            },
          ]
        : [];

      const res = verifyLedgerPack(base, [], null);
      const anyTrap = injectCutoff || injectFx || injectWrite || injectGlDrift;

      // Invariant 1: Never false-certify any trap
      expect(res.certificate.signoff_allowed).toBe(!anyTrap);
      // Invariant 2: Gross profit = Revenue - COGS
      expect(res.metrics.q3_gross_profit_usd_cents).toBe(res.metrics.q3_revenue_usd_cents - cogs);
      // Invariant 3: Determinism (identical re-run hash)
      const res2 = verifyLedgerPack(base, [], null);
      expect(res.certificate.certificate_hash).toBe(res2.certificate.certificate_hash);
      // Invariant 4: Sign-off implies $0.00 GL variance
      if (res.certificate.signoff_allowed) {
        expect(res.metrics.gl_variance_usd_cents).toBe(0);
      }
    }
  });
});
