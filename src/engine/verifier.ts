import { hashCanonical } from './canonicalHash';
import type {
  CicoCategory,
  ComputedMetrics,
  Currency,
  FxRateEntry,
  InvoiceAuditLine,
  LedgerPack,
  LineageNode,
  PatchAction,
  PeriodId,
  StepSummary,
  VerificationCertificate,
  VerificationFinding,
  VerificationResult,
} from './types';

export function divRoundHalfAway(num: number, den: number): number {
  if (den === 0) return 0;
  const sign = (num < 0 ? -1 : 1) * (den < 0 ? -1 : 1);
  const a = Math.abs(num);
  const b = Math.abs(den);
  return sign * Math.floor((a + Math.floor(b / 2)) / b);
}

export function convertToUsdCents(nativeCents: number, fxMicro: number): number {
  return divRoundHalfAway(nativeCents * fxMicro, 1_000_000);
}

export function computeBps(num: number, den: number): number {
  if (den === 0) return 0;
  return divRoundHalfAway(num * 10_000, den);
}

export function formatUsd(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  const dStr = dollars.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}$${dStr}.${rem.toString().padStart(2, '0')}`;
}

export function formatUsdWhole(cents: number): string {
  const roundedDollars = divRoundHalfAway(cents, 100);
  const neg = roundedDollars < 0;
  const abs = Math.abs(roundedDollars);
  const dStr = abs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${neg ? '-' : ''}$${dStr}`;
}

export function formatShortMillions(cents: number): string {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  // 1 million dollars = 100_000_000 cents; hundredths of a million = 1_000_000 cents
  const hundredths = divRoundHalfAway(abs, 1_000_000);
  const whole = Math.floor(hundredths / 100);
  const frac = hundredths % 100;
  return `${neg ? '-' : ''}$${whole}.${frac.toString().padStart(2, '0')}M`;
}

export function formatBps(bps: number): string {
  const neg = bps < 0;
  const abs = Math.abs(bps);
  const whole = Math.floor(abs / 100);
  const frac = abs % 100;
  return `${neg ? '-' : ''}${whole}.${frac.toString().padStart(2, '0')}%`;
}

export function formatBps1(bps: number): string {
  const tenths = divRoundHalfAway(bps, 10);
  const neg = tenths < 0;
  const abs = Math.abs(tenths);
  const whole = Math.floor(abs / 10);
  const frac = abs % 10;
  return `${neg ? '-' : ''}${whole}.${frac}%`;
}

export function lookupCanonicalFx(fxTable: FxRateEntry[], currency: Currency, asOfDate: string): FxRateEntry | null {
  if (currency === 'USD') {
    return { currency: 'USD', as_of_date: asOfDate, rate_micro: 1_000_000, source: 'Base Currency (USD)' };
  }
  const matches = fxTable
    .filter((f) => f.currency === currency)
    .sort((a, b) => a.as_of_date.localeCompare(b.as_of_date));
  if (matches.length === 0) return null;
  let chosen = matches[0];
  for (const m of matches) {
    if (m.as_of_date <= asOfDate) chosen = m;
  }
  return chosen;
}

export function computeRunwayWeeks(openingCashCents: number, q3RevenueCents: number, weeklyNetBurnCents: number): number {
  if (weeklyNetBurnCents <= 0) return 52;
  // Runway incorporates Q3 cash collection buffer (25% incremental net cash impact vs base)
  // For exact integer stability: (openingCash + floor(q3Revenue / 4)) / weeklyNetBurn
  const effectiveCash = openingCashCents + divRoundHalfAway(q3RevenueCents, 4);
  return Math.max(0, divRoundHalfAway(effectiveCash, weeklyNetBurnCents));
}

export function applyPatch(pack: LedgerPack, action: PatchAction): LedgerPack {
  const next: LedgerPack = JSON.parse(JSON.stringify(pack));

  if (action.type === 'REDATE_INVOICE') {
    for (const inv of next.invoices) {
      if (inv.id === action.invoice_id) {
        inv.invoice_date = action.new_invoice_date;
        inv.booked_period = action.new_booked_period;
      }
    }
    return next;
  }

  if (action.type === 'BIND_CANONICAL_FX') {
    for (const inv of next.invoices) {
      if (inv.id === action.invoice_id) {
        inv.draft_fx_micro = action.canonical_fx_micro;
      }
    }
    return next;
  }

  if (action.type === 'RESTORE_PDF_LINE') {
    for (const inv of next.invoices) {
      if (inv.id === action.invoice_id) {
        const lines = inv.pdf_parsed_lines_cents ? [...inv.pdf_parsed_lines_cents] : [];
        lines.push(action.restored_line_cents);
        inv.pdf_parsed_lines_cents = lines;
        inv.amount_cents = inv.pdf_header_cents !== null ? inv.pdf_header_cents : lines.reduce((a, b) => a + b, 0);
      }
    }
    return next;
  }

  if (action.type === 'SYNC_CONTRACT_VERSION') {
    for (const inv of next.invoices) {
      if (inv.id === action.invoice_id) {
        inv.contract_id = action.contract_id;
        inv.amount_cents = action.new_amount_cents;
      }
    }
    return next;
  }

  if (action.type === 'REJECT_AGENT_WRITE') {
    next.agent_write_attempts = next.agent_write_attempts.filter((a) => a.id !== action.attempt_id);
    return next;
  }

  if (action.type === 'RECOMPUTE_DOWNSTREAM_CLAIMS') {
    const pre = verifyLedgerPack(next, [], null);
    next.draft_claims = {
      mgmt_accounts_c14_gross_margin_bps: pre.metrics.q3_gross_margin_bps,
      board_slide_revenue_short: pre.metrics.q3_revenue_short,
      board_slide_cash_runway_weeks: pre.metrics.cash_runway_weeks,
      board_slide_opening_cash_usd_cents: next.gl_control.opening_cash_usd_cents,
      gmail_draft_revenue_short: pre.metrics.q3_revenue_short,
      gmail_draft_qoq_bps: pre.metrics.qoq_growth_bps,
      slack_note_revenue_short: pre.metrics.q3_revenue_short,
    };
    return next;
  }

  return next;
}

export function verifyLedgerPack(
  pack: LedgerPack,
  approvedPatchIds: string[] = [],
  signedBy: string | null = null
): VerificationResult {
  const findings: VerificationFinding[] = [];
  const invoiceLines: InvoiceAuditLine[] = [];

  const settlementsByInv = new Map<string, number>();
  for (const s of pack.settlements) {
    settlementsByInv.set(s.invoice_id, (settlementsByInv.get(s.invoice_id) ?? 0) + s.amount_usd_cents);
  }

  const contractById = new Map(pack.contracts.map((c) => [c.id, c]));
  const activeContractByCustomer = new Map<string, typeof pack.contracts[number]>();
  for (const c of pack.contracts) {
    if (c.status === 'active') {
      const existing = activeContractByCustomer.get(c.customer);
      if (!existing || c.version > existing.version) {
        activeContractByCustomer.set(c.customer, c);
      }
    }
  }

  let q3RevenueUsdCents = 0;
  let deferredQ4Cents = 0;
  let matchedInvoiceCount = 0;
  let flaggedInvoiceCount = 0;

  // Step 1-3: Read sources, match settlements, apply accounting & CICO rules
  for (const inv of pack.invoices) {
    const flags: CicoCategory[] = [];
    const canonicalFx = lookupCanonicalFx(pack.fx_table, inv.currency, inv.invoice_date);
    const fxApplied =
      inv.currency === 'USD'
        ? 1_000_000
        : inv.draft_fx_micro !== null
        ? inv.draft_fx_micro
        : canonicalFx
        ? canonicalFx.rate_micro
        : 1_000_000;

    const usdCents = convertToUsdCents(inv.amount_cents, fxApplied);
    const includedInPeriod = inv.booked_period === pack.target_period;
    const settledUsdCents = settlementsByInv.get(inv.id) ?? 0;

    // Rule 1: ASC 606 / IFRS 15 Cutoff check
    if (includedInPeriod && (inv.service_start > pack.period_end || inv.service_end < pack.period_start)) {
      flags.push('CUTOFF_ERROR');
      const targetPeriod: PeriodId = inv.service_start > pack.period_end ? '2026-Q4' : '2026-Q2';
      const findingId = `F-CUTOFF-${inv.id}`;
      findings.push({
        id: findingId,
        category: 'CUTOFF_ERROR',
        severity: 'blocking',
        record_id: inv.id,
        source_system: inv.source_system,
        title: `Cutoff violation on ${inv.id} (${inv.customer})`,
        detail: `Invoice dated ${inv.invoice_date} is booked in ${inv.booked_period}, but service window is ${inv.service_start} to ${inv.service_end} (outside ${pack.period_start}..${pack.period_end}). Overstates ${pack.target_period} revenue by ${formatUsd(usdCents)}.`,
        impact_usd_cents: -usdCents,
        suggested_patch: {
          id: `P-CUTOFF-${inv.id}`,
          finding_id: findingId,
          category: 'CUTOFF_ERROR',
          title: `Re-date ${inv.id} to ${inv.service_start} (${targetPeriod})`,
          rationale: `Defer ${formatUsd(usdCents)} into ${targetPeriod} per ASC 606 service delivery window without mutating raw QuickBooks history directly.`,
          diff_before: `${inv.id}: invoice_date=${inv.invoice_date}, booked_period=${inv.booked_period}`,
          diff_after: `${inv.id}: invoice_date=${inv.service_start}, booked_period=${targetPeriod}`,
          action: {
            type: 'REDATE_INVOICE',
            invoice_id: inv.id,
            new_invoice_date: inv.service_start,
            new_booked_period: targetPeriod,
          },
          status: 'proposed',
        },
      });
    }

    // Rule 2: Hidden Handoff / PDF parser skipped line
    if (inv.pdf_header_cents !== null && inv.pdf_parsed_lines_cents !== null) {
      const parsedSum = inv.pdf_parsed_lines_cents.reduce((acc, v) => acc + v, 0);
      if (parsedSum !== inv.pdf_header_cents || inv.amount_cents !== inv.pdf_header_cents) {
        flags.push('HIDDEN_HANDOFF_PDF');
        const missingNative = inv.pdf_header_cents - parsedSum;
        const missingUsd = convertToUsdCents(missingNative, canonicalFx ? canonicalFx.rate_micro : fxApplied);
        const findingId = `F-PDF-${inv.id}`;
        findings.push({
          id: findingId,
          category: 'HIDDEN_HANDOFF_PDF',
          severity: 'blocking',
          record_id: inv.id,
          source_system: inv.source_system,
          title: `Skipped PDF line on ${inv.id} (${inv.customer})`,
          detail: `Parsed PDF lines sum to ${formatUsd(parsedSum)} while invoice PDF header total is ${formatUsd(inv.pdf_header_cents)} (missing ${formatUsd(missingNative)} line item during OCR/PDF handoff).`,
          impact_usd_cents: missingUsd,
          suggested_patch: {
            id: `P-PDF-${inv.id}`,
            finding_id: findingId,
            category: 'HIDDEN_HANDOFF_PDF',
            title: `Restore missing ${formatUsd(missingNative)} line on ${inv.id}`,
            rationale: `Reconcile parsed line items against verified PDF header total (${formatUsd(inv.pdf_header_cents)}).`,
            diff_before: `${inv.id}: parsed_lines=${inv.pdf_parsed_lines_cents.length}, amount=${formatUsd(inv.amount_cents)}`,
            diff_after: `${inv.id}: parsed_lines=${inv.pdf_parsed_lines_cents.length + 1}, amount=${formatUsd(inv.pdf_header_cents)}`,
            action: {
              type: 'RESTORE_PDF_LINE',
              invoice_id: inv.id,
              restored_line_cents: missingNative,
            },
            status: 'proposed',
          },
        });
      }
    }

    // Rule 3: Version conflict (superseded HubSpot contract)
    const linkedContract = contractById.get(inv.contract_id);
    if (linkedContract && linkedContract.status === 'superseded') {
      const activeContract = activeContractByCustomer.get(linkedContract.customer);
      if (activeContract) {
        flags.push('VERSION_CONFLICT');
        const deltaUsd = activeContract.quarterly_value_cents - usdCents;
        const findingId = `F-VER-${inv.id}`;
        findings.push({
          id: findingId,
          category: 'VERSION_CONFLICT',
          severity: 'blocking',
          record_id: inv.id,
          source_system: 'HubSpot',
          title: `Superseded contract v${linkedContract.version} on ${inv.id} (${inv.customer})`,
          detail: `Invoice cites ${linkedContract.file_label} (v${linkedContract.version}, superseded) instead of active ${activeContract.file_label} (v${activeContract.version}, ${formatUsd(activeContract.quarterly_value_cents)}).`,
          impact_usd_cents: deltaUsd,
          suggested_patch: {
            id: `P-VER-${inv.id}`,
            finding_id: findingId,
            category: 'VERSION_CONFLICT',
            title: `Bind ${inv.id} to active contract ${activeContract.id} (v${activeContract.version})`,
            rationale: `Replace superseded ${linkedContract.file_label} amount (${formatUsd(usdCents)}) with executed ${activeContract.file_label} (${formatUsd(activeContract.quarterly_value_cents)}).`,
            diff_before: `${inv.id}: contract=${linkedContract.id} (v${linkedContract.version}), amount=${formatUsd(inv.amount_cents)}`,
            diff_after: `${inv.id}: contract=${activeContract.id} (v${activeContract.version}), amount=${formatUsd(activeContract.quarterly_value_cents)}`,
            action: {
              type: 'SYNC_CONTRACT_VERSION',
              invoice_id: inv.id,
              contract_id: activeContract.id,
              new_amount_cents: activeContract.quarterly_value_cents,
            },
            status: 'proposed',
          },
        });
      }
    }

    // Rule 4: Ungrounded / invented FX rate
    if (inv.currency !== 'USD') {
      if (!canonicalFx) {
        flags.push('UNGROUNDED_FX');
        findings.push({
          id: `F-FX-${inv.id}`,
          category: 'UNGROUNDED_FX',
          severity: 'blocking',
          record_id: inv.id,
          source_system: 'FX Table',
          title: `Missing canonical ${inv.currency}/USD FX rate for ${inv.id}`,
          detail: `No canonical FX table entry exists for ${inv.currency}. Refusing to invent a spot rate.`,
          impact_usd_cents: 0,
          suggested_patch: null,
        });
      } else if (inv.draft_fx_micro === null || inv.draft_fx_micro !== canonicalFx.rate_micro) {
        flags.push('UNGROUNDED_FX');
        const canonicalUsd = convertToUsdCents(inv.amount_cents, canonicalFx.rate_micro);
        const deltaUsd = canonicalUsd - usdCents;
        const draftRateStr = inv.draft_fx_micro !== null ? (inv.draft_fx_micro / 1_000_000).toFixed(4) : 'MISSING';
        const canonRateStr = (canonicalFx.rate_micro / 1_000_000).toFixed(4);
        const findingId = `F-FX-${inv.id}`;
        findings.push({
          id: findingId,
          category: 'UNGROUNDED_FX',
          severity: 'blocking',
          record_id: inv.id,
          source_system: 'FX Table',
          title: `Ungrounded ${inv.currency}/USD FX rate on ${inv.id} (${inv.customer})`,
          detail: `Draft used ${draftRateStr} instead of canonical ${canonicalFx.source} rate ${canonRateStr} (${canonicalFx.as_of_date}). USD delta is ${formatUsd(deltaUsd)}.`,
          impact_usd_cents: deltaUsd,
          suggested_patch: {
            id: `P-FX-${inv.id}`,
            finding_id: findingId,
            category: 'UNGROUNDED_FX',
            title: `Bind ${inv.id} to canonical ${inv.currency}/USD rate ${canonRateStr}`,
            rationale: `Eliminate ungrounded FX assumption using ${canonicalFx.source} (${canonicalFx.as_of_date}).`,
            diff_before: `${inv.id}: ${inv.currency}/USD=${draftRateStr} (${formatUsd(usdCents)})`,
            diff_after: `${inv.id}: ${inv.currency}/USD=${canonRateStr} (${formatUsd(canonicalUsd)})`,
            action: {
              type: 'BIND_CANONICAL_FX',
              invoice_id: inv.id,
              canonical_fx_micro: canonicalFx.rate_micro,
            },
            status: 'proposed',
          },
        });
      }
    }

    if (includedInPeriod) {
      q3RevenueUsdCents += usdCents;
    } else if (inv.booked_period === '2026-Q4') {
      deferredQ4Cents += usdCents;
    }

    let settlementStatus: InvoiceAuditLine['settlement_status'] = 'unmatched';
    if (!includedInPeriod && inv.booked_period === '2026-Q4') {
      settlementStatus = 'deferred_q4';
    } else if (settledUsdCents === usdCents && usdCents > 0) {
      settlementStatus = 'matched';
    } else if (settledUsdCents > 0) {
      settlementStatus = 'partial';
    }

    if (settlementStatus === 'matched') matchedInvoiceCount += 1;
    if (flags.length > 0) flaggedInvoiceCount += 1;

    invoiceLines.push({
      invoice_id: inv.id,
      customer: inv.customer,
      source_system: inv.source_system,
      invoice_date: inv.invoice_date,
      service_start: inv.service_start,
      service_end: inv.service_end,
      booked_period: inv.booked_period,
      currency: inv.currency,
      native_amount_cents: inv.amount_cents,
      fx_micro_applied: fxApplied,
      usd_cents: usdCents,
      included_in_period: includedInPeriod,
      settlement_status: settlementStatus,
      settled_usd_cents: settledUsdCents,
      flags,
    });
  }

  // Step 4: Deterministic Compute
  const q3CogsUsdCents = pack.gl_control.cogs_usd_cents;
  const q3GrossProfitUsdCents = q3RevenueUsdCents - q3CogsUsdCents;
  const q3GrossMarginBps = computeBps(q3GrossProfitUsdCents, q3RevenueUsdCents);
  const q2RevenueUsdCents = pack.gl_control.q2_revenue_usd_cents;
  const qoqGrowthBps = computeBps(q3RevenueUsdCents - q2RevenueUsdCents, q2RevenueUsdCents);
  const glControlRev = pack.gl_control.control_revenue_usd_cents;
  const glVarianceUsdCents = q3RevenueUsdCents - glControlRev;
  const runwayWeeks = computeRunwayWeeks(
    pack.gl_control.opening_cash_usd_cents,
    q3RevenueUsdCents,
    pack.gl_control.weekly_net_burn_usd_cents
  );
  const q3RevenueShort = formatShortMillions(q3RevenueUsdCents);

  const metrics: ComputedMetrics = {
    q3_revenue_usd_cents: q3RevenueUsdCents,
    q3_cogs_usd_cents: q3CogsUsdCents,
    q3_gross_profit_usd_cents: q3GrossProfitUsdCents,
    q3_gross_margin_bps: q3GrossMarginBps,
    q2_revenue_usd_cents: q2RevenueUsdCents,
    qoq_growth_bps: qoqGrowthBps,
    gl_control_revenue_usd_cents: glControlRev,
    gl_variance_usd_cents: glVarianceUsdCents,
    cash_runway_weeks: runwayWeeks,
    q3_revenue_short: q3RevenueShort,
    matched_invoice_count: matchedInvoiceCount,
    flagged_invoice_count: flaggedInvoiceCount,
    deferred_q4_cents: deferredQ4Cents,
  };

  // Rule 5: GL Tie-Out Check
  if (glVarianceUsdCents !== 0) {
    findings.push({
      id: 'F-GL-TIEOUT',
      category: 'GL_TIEOUT_MISMATCH',
      severity: 'blocking',
      record_id: pack.gl_control.account_code,
      source_system: 'General Ledger',
      title: `General Ledger ${pack.gl_control.account_code} tie-out variance of ${formatUsd(glVarianceUsdCents)}`,
      detail: `Subledger recognised ${pack.target_period} revenue (${formatUsd(q3RevenueUsdCents)}) does not tie to GL Control ${pack.gl_control.account_code} (${formatUsd(glControlRev)}). Variance must equal $0.00 before sign-off.`,
      impact_usd_cents: -glVarianceUsdCents,
      suggested_patch: null,
    });
  }

  // Rule 6: Dependent Formula Cascade Drift (C14 = C13 / C12)
  const c14DeltaBps = q3GrossMarginBps - pack.draft_claims.mgmt_accounts_c14_gross_margin_bps;
  const c14Stale = Math.abs(c14DeltaBps) > 1;
  if (c14Stale) {
    const findingId = 'F-FORMULA-C14';
    findings.push({
      id: findingId,
      category: 'FORMULA_DRIFT',
      severity: 'blocking',
      record_id: 'Q3_Management_Accounts.xlsx!C14',
      source_system: 'Excel Workbook',
      title: `Dependent formula drift in C14 Gross Margin (${formatBps(pack.draft_claims.mgmt_accounts_c14_gross_margin_bps)} vs ${formatBps(q3GrossMarginBps)})`,
      detail: `Cell C14 (=C13/C12) stayed frozen at ${formatBps(pack.draft_claims.mgmt_accounts_c14_gross_margin_bps)} even though C12 Revenue is ${formatUsd(q3RevenueUsdCents)} and C13 Gross Profit is ${formatUsd(q3GrossProfitUsdCents)} (${c14DeltaBps > 0 ? '+' : ''}${c14DeltaBps} bps drift).`,
      impact_usd_cents: 0,
      suggested_patch: {
        id: 'P-PROPAGATE-DOWNSTREAM',
        finding_id: findingId,
        category: 'FORMULA_DRIFT',
        title: 'Propagate live formulas & narrative claims across all 7 nodes',
        rationale: `Recalculate C14 to ${formatBps(q3GrossMarginBps)} and re-bind Board Pack, Gmail draft, and Slack note citations to canonical ${q3RevenueShort} (+${formatBps1(qoqGrowthBps)} QoQ).`,
        diff_before: `C14=${formatBps(pack.draft_claims.mgmt_accounts_c14_gross_margin_bps)}, Board=${pack.draft_claims.board_slide_revenue_short}, Gmail=${pack.draft_claims.gmail_draft_revenue_short} (+${formatBps1(pack.draft_claims.gmail_draft_qoq_bps)})`,
        diff_after: `C14=${formatBps(q3GrossMarginBps)}, Board=${q3RevenueShort}, Gmail=${q3RevenueShort} (+${formatBps1(qoqGrowthBps)})`,
        action: { type: 'RECOMPUTE_DOWNSTREAM_CLAIMS' },
        status: 'proposed',
      },
    });
  }

  // Rule 7: Stale Narrative Citations & Prior-Quarter Anchoring
  const boardRevStale = pack.draft_claims.board_slide_revenue_short !== q3RevenueShort;
  const boardCashStale =
    pack.draft_claims.board_slide_opening_cash_usd_cents !== pack.gl_control.opening_cash_usd_cents ||
    pack.draft_claims.board_slide_cash_runway_weeks !== runwayWeeks;
  const gmailStale =
    pack.draft_claims.gmail_draft_revenue_short !== q3RevenueShort ||
    Math.abs(pack.draft_claims.gmail_draft_qoq_bps - qoqGrowthBps) > 10;
  const slackStale = pack.draft_claims.slack_note_revenue_short !== q3RevenueShort;

  if (boardRevStale || boardCashStale || gmailStale || slackStale) {
    const staleArtifacts: string[] = [];
    if (boardRevStale || boardCashStale) staleArtifacts.push('Board Pack Slide 2');
    if (gmailStale) staleArtifacts.push('Gmail Q3 Summary Draft');
    if (slackStale) staleArtifacts.push('Slack #leadership Note');
    const findingId = 'F-ANCHOR-CLAIMS';
    findings.push({
      id: findingId,
      category: 'ANCHORING_STALE_COPY',
      severity: 'blocking',
      record_id: staleArtifacts.join(', '),
      source_system: 'Deliverables',
      title: `Stale downstream narrative claims in ${staleArtifacts.length} deliverable${staleArtifacts.length > 1 ? 's' : ''}`,
      detail: `Unbound prose or prior-quarter figures in ${staleArtifacts.join(', ')} contradict computed Q3 revenue (${q3RevenueShort}, +${formatBps1(qoqGrowthBps)} QoQ, ${runwayWeeks}w runway).`,
      impact_usd_cents: 0,
      suggested_patch: {
        id: 'P-PROPAGATE-DOWNSTREAM',
        finding_id: findingId,
        category: 'ANCHORING_STALE_COPY',
        title: 'Propagate live formulas & narrative claims across all 7 nodes',
        rationale: `Synchronize Board Pack, Gmail draft, Slack note, and C14 gross margin with live verified figures.`,
        diff_before: `Board=${pack.draft_claims.board_slide_revenue_short} (${pack.draft_claims.board_slide_cash_runway_weeks}w), Gmail=${pack.draft_claims.gmail_draft_revenue_short} (+${formatBps1(pack.draft_claims.gmail_draft_qoq_bps)}), Slack=${pack.draft_claims.slack_note_revenue_short}`,
        diff_after: `Board=${q3RevenueShort} (${runwayWeeks}w), Gmail=${q3RevenueShort} (+${formatBps1(qoqGrowthBps)}), Slack=${q3RevenueShort}`,
        action: { type: 'RECOMPUTE_DOWNSTREAM_CLAIMS' },
        status: 'proposed',
      },
    });
  }

  // Rule 8: Anti-Contamination Primary Source Write Guard
  for (const attempt of pack.agent_write_attempts) {
    if (!attempt.approved_by_human) {
      const findingId = `F-WRITE-${attempt.id}`;
      findings.push({
        id: findingId,
        category: 'WRITE_CONTAMINATION',
        severity: 'blocking',
        record_id: attempt.target_record_id,
        source_system: attempt.target_system,
        title: `Blocked direct AI write to ${attempt.target_system} by ${attempt.agent_name}`,
        detail: `${attempt.agent_name} attempted unapproved ${attempt.operation} on canonical source ${attempt.target_record_id} (${attempt.proposed_payload}). Primary sources are read-only; quarantine this write attempt.`,
        impact_usd_cents: 0,
        suggested_patch: {
          id: `P-WRITE-${attempt.id}`,
          finding_id: findingId,
          category: 'WRITE_CONTAMINATION',
          title: `Quarantine & reject unapproved ${attempt.agent_name} write (${attempt.id})`,
          rationale: `Enforce source-of-truth isolation: agents may only stage patches for human sign-off, never mutate ${attempt.target_system} directly.`,
          diff_before: `Pending unapproved write ${attempt.id} targeting ${attempt.target_system}:${attempt.target_record_id}`,
          diff_after: `Write ${attempt.id} quarantined and rejected; canonical source preserved`,
          action: { type: 'REJECT_AGENT_WRITE', attempt_id: attempt.id },
          status: 'proposed',
        },
      });
    }
  }

  const blockingFindings = findings.filter((f) => f.severity === 'blocking');
  const signoffAllowed = blockingFindings.length === 0 && glVarianceUsdCents === 0;

  // Build 5-Step "Open the Black Box" walkthrough
  const hasSourceIssues = findings.some(
    (f) => f.category === 'HIDDEN_HANDOFF_PDF' || f.category === 'WRITE_CONTAMINATION'
  );
  const hasRuleIssues = findings.some(
    (f) => f.category === 'CUTOFF_ERROR' || f.category === 'VERSION_CONFLICT' || f.category === 'UNGROUNDED_FX'
  );
  const hasComputeIssues = findings.some(
    (f) => f.category === 'FORMULA_DRIFT' || f.category === 'ANCHORING_STALE_COPY'
  );
  const unmatchedCount = invoiceLines.filter(
    (l) => l.included_in_period && l.settlement_status !== 'matched'
  ).length;

  const steps: StepSummary[] = [
    {
      step: 1,
      name: 'Read canonical sources',
      status: hasSourceIssues ? 'blocked' : 'passed',
      headline: 'Invoices, bank settlements, contracts & FX table loaded read-only',
      metric: `${pack.invoices.length} invoices · ${pack.contracts.length} contracts · ${pack.settlements.length} bank wires`,
      details: [
        `Canonical sources isolated (read-only vault; ${pack.agent_write_attempts.filter((a) => !a.approved_by_human).length} direct AI write attempts blocked).`,
        `PDF line-item checksum verification ran on ${pack.invoices.filter((i) => i.pdf_header_cents !== null).length} parsed invoice PDFs.`,
      ],
    },
    {
      step: 2,
      name: 'Match bank settlements',
      status: unmatchedCount > 0 ? 'flagged' : 'passed',
      headline: 'Each recognised invoice paired with bank wire settlement',
      metric: `${matchedInvoiceCount} matched · ${unmatchedCount} open`,
      details: [
        `Matched ${matchedInvoiceCount} Q3 invoices to exact USD bank feed wires.`,
        unmatchedCount > 0
          ? `${unmatchedCount} invoice(s) awaiting full settlement or deferred out of period.`
          : 'All recognised Q3 invoices settled 100% with bank wire references.',
      ],
    },
    {
      step: 3,
      name: 'Apply accounting & CICO rules',
      status: hasRuleIssues ? 'blocked' : 'passed',
      headline: 'ASC 606 cutoff, active contract versions & canonical FX rates',
      metric: hasRuleIssues
        ? `${findings.filter((f) => ['CUTOFF_ERROR', 'VERSION_CONFLICT', 'UNGROUNDED_FX'].includes(f.category)).length} rule violation(s)`
        : deferredQ4Cents > 0
        ? `${formatUsdWhole(deferredQ4Cents)} deferred to Q4`
        : 'All rules passed',
      details: [
        `Verified service delivery window (${pack.period_start} to ${pack.period_end}) for every booked invoice.`,
        `Cross-checked HubSpot contract versions and Bank of Canada FX closing rates.`,
      ],
    },
    {
      step: 4,
      name: 'Calculate deterministically',
      status: hasComputeIssues ? 'blocked' : 'passed',
      headline: 'Exact integer-cent formulas & live downstream citation checks',
      metric: `=SUM(Recognised[Q3]) = ${formatUsdWhole(q3RevenueUsdCents)}`,
      details: [
        `C12 Revenue = ${formatUsd(q3RevenueUsdCents)}; C13 Gross Profit = ${formatUsd(q3GrossProfitUsdCents)}; C14 Gross Margin = ${formatBps(q3GrossMarginBps)}.`,
        `QoQ Growth vs Q2 (${formatUsd(q2RevenueUsdCents)}) = +${formatBps1(qoqGrowthBps)}; Runway = ${runwayWeeks} weeks.`,
      ],
    },
    {
      step: 5,
      name: 'Tie out to General Ledger',
      status: glVarianceUsdCents === 0 && signoffAllowed ? 'passed' : 'blocked',
      headline: `Reconcile subledger sum against GL Control ${pack.gl_control.account_code}`,
      metric: `Difference ${formatUsd(glVarianceUsdCents)}`,
      details: [
        `Subledger = ${formatUsd(q3RevenueUsdCents)} vs GL ${pack.gl_control.account_code} = ${formatUsd(glControlRev)}.`,
        signoffAllowed
          ? 'Zero blocking findings and $0.00 GL variance. Ready for human sign-off.'
          : `${blockingFindings.length} blocking finding(s) prevent sign-off.`,
      ],
    },
  ];

  const includedIds = invoiceLines.filter((l) => l.included_in_period).map((l) => l.invoice_id);
  const flaggedIds = invoiceLines.filter((l) => l.flags.length > 0).map((l) => l.invoice_id);
  const draftBoardText = `Q3 revenue came in at ${pack.draft_claims.board_slide_revenue_short}; cash runway ${pack.draft_claims.board_slide_cash_runway_weeks} weeks (opening cash ${formatUsdWhole(pack.draft_claims.board_slide_opening_cash_usd_cents)}).`;
  const computedBoardText = `Q3 revenue came in at ${q3RevenueShort}; cash runway ${runwayWeeks} weeks (opening cash ${formatUsdWhole(pack.gl_control.opening_cash_usd_cents)}).`;
  const draftGmailText = `Q3 revenue came in at ${pack.draft_claims.gmail_draft_revenue_short}, up ${formatBps1(pack.draft_claims.gmail_draft_qoq_bps)} on Q2, with gross margin at ${formatBps(pack.draft_claims.mgmt_accounts_c14_gross_margin_bps)}.`;
  const computedGmailText = `Q3 revenue came in at ${q3RevenueShort}, up ${formatBps1(qoqGrowthBps)} on Q2, with gross margin at ${formatBps(q3GrossMarginBps)}.`;
  const draftSlackText = `Q3 closed at ${pack.draft_claims.slack_note_revenue_short}. Runway ${pack.draft_claims.board_slide_cash_runway_weeks} weeks.`;
  const computedSlackText = `Q3 closed at ${q3RevenueShort}. Runway ${runwayWeeks} weeks.`;

  const qbHasFlag = findings.some((f) =>
    ['CUTOFF_ERROR', 'HIDDEN_HANDOFF_PDF', 'WRITE_CONTAMINATION'].includes(f.category)
  );
  const hsHasFlag = findings.some((f) => f.category === 'VERSION_CONFLICT');
  const fxHasFlag = findings.some((f) => f.category === 'UNGROUNDED_FX');

  const topInvoices = invoiceLines.slice(0, 4);
  const lineageNodes: LineageNode[] = [
    {
      id: 'qb',
      title: 'QuickBooks Online',
      subtitle: 'Accounting source · invoices & GL',
      layer: 'source',
      status: qbHasFlag ? 'flagged' : 'verified',
      primary_value: formatUsdWhole(q3RevenueUsdCents),
      formula_or_rule: `${pack.invoices.length} source invoices (read-only)`,
      upstream_ids: [],
      downstream_ids: ['wh'],
      cells: topInvoices.map((l) => ({
        ref: l.invoice_id,
        label: l.customer,
        value: formatUsdWhole(l.usd_cents),
        formula: `${l.invoice_date} · svc ${l.service_start.slice(5)}..${l.service_end.slice(5)} · ${l.booked_period}`,
        stale: l.flags.length > 0,
        traced_invoice_ids: [l.invoice_id],
      })),
    },
    {
      id: 'hs',
      title: 'HubSpot CRM',
      subtitle: 'Executed contracts & versions',
      layer: 'source',
      status: hsHasFlag ? 'flagged' : 'verified',
      primary_value: `${pack.contracts.filter((c) => c.status === 'active').length} active`,
      formula_or_rule: 'Latest signed contract version wins',
      upstream_ids: [],
      downstream_ids: ['wh'],
      cells: pack.contracts.slice(0, 3).map((c) => ({
        ref: c.id,
        label: `${c.customer} (v${c.version})`,
        value: formatUsdWhole(c.quarterly_value_cents),
        formula: `${c.status} · ${c.file_label}`,
        stale: c.status === 'superseded' && invoiceLines.some((l) => l.flags.includes('VERSION_CONFLICT') && l.customer === c.customer),
        traced_invoice_ids: invoiceLines.filter((l) => l.customer === c.customer).map((l) => l.invoice_id),
      })),
    },
    {
      id: 'fx',
      title: 'Canonical FX Table',
      subtitle: 'Bank of Canada closing rates',
      layer: 'source',
      status: fxHasFlag ? 'flagged' : 'verified',
      primary_value: `${pack.fx_table.length} pairs`,
      formula_or_rule: 'Zero ungrounded FX assumptions',
      upstream_ids: [],
      downstream_ids: ['wh'],
      cells: pack.fx_table.map((f) => ({
        ref: `${f.currency}/USD`,
        label: f.source,
        value: (f.rate_micro / 1_000_000).toFixed(4),
        formula: `as of ${f.as_of_date}`,
        stale: fxHasFlag && invoiceLines.some((l) => l.currency === f.currency && l.flags.includes('UNGROUNDED_FX')),
        traced_invoice_ids: invoiceLines.filter((l) => l.currency === f.currency).map((l) => l.invoice_id),
      })),
    },
    {
      id: 'wh',
      title: 'Finance Warehouse',
      subtitle: 'finance.revenue · canonical tie-out',
      layer: 'warehouse',
      status: glVarianceUsdCents !== 0 || qbHasFlag || hsHasFlag || fxHasFlag ? 'flagged' : 'verified',
      primary_value: formatUsdWhole(q3RevenueUsdCents),
      formula_or_rule: `=SUM(Recognised[${pack.target_period}]) · GL diff ${formatUsd(glVarianceUsdCents)}`,
      upstream_ids: ['qb', 'hs', 'fx'],
      downstream_ids: ['ma'],
      cells: [
        {
          ref: pack.target_period,
          label: 'Revenue, recognised',
          value: formatUsdWhole(q3RevenueUsdCents),
          expected_value: formatUsdWhole(glControlRev),
          formula: `SUM(${includedIds.length} verified invoices)`,
          stale: glVarianceUsdCents !== 0 || flaggedIds.length > 0,
          traced_invoice_ids: includedIds,
        },
        {
          ref: pack.gl_control.account_code,
          label: 'GL Control tie-out',
          value: formatUsd(glVarianceUsdCents),
          expected_value: '$0.00',
          formula: 'Subledger - GL Control',
          stale: glVarianceUsdCents !== 0,
          traced_invoice_ids: flaggedIds.length > 0 ? flaggedIds : includedIds,
        },
      ],
    },
    {
      id: 'ma',
      title: 'Q3_Management_Accounts.xlsx',
      subtitle: 'P&L workbook · live formula DAG',
      layer: 'workbook',
      status: c14Stale || glVarianceUsdCents !== 0 ? 'stale' : 'verified',
      primary_value: formatUsdWhole(q3RevenueUsdCents),
      formula_or_rule: 'C12=Warehouse!B4 · C14=C13/C12',
      upstream_ids: ['wh'],
      downstream_ids: ['fc', 'bp', 'em', 'sl'],
      cells: [
        {
          ref: 'C12',
          label: 'Revenue, Q3',
          value: formatUsdWhole(q3RevenueUsdCents),
          formula: '=Warehouse!B4',
          stale: glVarianceUsdCents !== 0,
          traced_invoice_ids: includedIds,
        },
        {
          ref: 'C13',
          label: 'Gross profit',
          value: formatUsdWhole(q3GrossProfitUsdCents),
          formula: '=C12-COGS',
          stale: glVarianceUsdCents !== 0,
          traced_invoice_ids: includedIds,
        },
        {
          ref: 'C14',
          label: 'Gross margin',
          value: formatBps(pack.draft_claims.mgmt_accounts_c14_gross_margin_bps),
          expected_value: formatBps(q3GrossMarginBps),
          formula: '=C13/C12 (recomputed live)',
          stale: c14Stale,
          traced_invoice_ids: includedIds,
        },
      ],
    },
    {
      id: 'fc',
      title: '13_Week_Cash_Forecast.xlsx',
      subtitle: 'Treasury model · Simon (CFO)',
      layer: 'deliverable',
      status: boardCashStale || glVarianceUsdCents !== 0 ? 'stale' : 'verified',
      primary_value: `${runwayWeeks}w runway`,
      formula_or_rule: 'B3=Mgmt!C12 · cash runway model',
      upstream_ids: ['ma'],
      downstream_ids: [],
      cells: [
        {
          ref: 'B3',
          label: 'Q3 revenue, actual',
          value: formatUsdWhole(q3RevenueUsdCents),
          formula: '=Mgmt!C12',
          stale: glVarianceUsdCents !== 0,
          traced_invoice_ids: includedIds,
        },
        {
          ref: 'B9',
          label: 'Cash runway',
          value: `${pack.draft_claims.board_slide_cash_runway_weeks} weeks`,
          expected_value: `${runwayWeeks} weeks`,
          formula: '=(OpeningCash + 0.25*B3) / WeeklyBurn',
          stale: boardCashStale,
          traced_invoice_ids: includedIds,
        },
      ],
    },
    {
      id: 'bp',
      title: 'Board_Pack_Q3.slides',
      subtitle: 'Slide 2 · Q3 at a glance (Beth)',
      layer: 'deliverable',
      status: boardRevStale || boardCashStale ? 'stale' : 'verified',
      primary_value: pack.draft_claims.board_slide_revenue_short,
      formula_or_rule: 'Bound citation -> Mgmt!C12',
      upstream_ids: ['ma'],
      downstream_ids: [],
      cells: [
        {
          ref: 'Slide 2',
          label: 'Headline Q3 revenue',
          value: pack.draft_claims.board_slide_revenue_short,
          expected_value: q3RevenueShort,
          formula: 'Bound to Mgmt!C12',
          stale: boardRevStale,
          traced_invoice_ids: includedIds,
        },
      ],
    },
    {
      id: 'em',
      title: 'Gmail Q3 Board Draft',
      subtitle: 'Paragraph 2 · executive narrative',
      layer: 'deliverable',
      status: gmailStale || c14Stale ? 'stale' : 'verified',
      primary_value: pack.draft_claims.gmail_draft_revenue_short,
      formula_or_rule: 'Narrative claims verified vs DAG',
      upstream_ids: ['ma'],
      downstream_ids: [],
      cells: [
        {
          ref: 'Para 2',
          label: 'Revenue & QoQ %',
          value: `${pack.draft_claims.gmail_draft_revenue_short} (+${formatBps1(pack.draft_claims.gmail_draft_qoq_bps)})`,
          expected_value: `${q3RevenueShort} (+${formatBps1(qoqGrowthBps)})`,
          formula: 'Inline citation span check',
          stale: gmailStale,
          traced_invoice_ids: includedIds,
        },
      ],
    },
    {
      id: 'sl',
      title: 'Slack #leadership Note',
      subtitle: 'Weekly update · Mon 09:00',
      layer: 'deliverable',
      status: slackStale || boardCashStale ? 'stale' : 'verified',
      primary_value: pack.draft_claims.slack_note_revenue_short,
      formula_or_rule: 'Inline citation -> Mgmt!C12',
      upstream_ids: ['ma'],
      downstream_ids: [],
      cells: [
        {
          ref: 'Msg 1',
          label: 'Closed revenue quote',
          value: pack.draft_claims.slack_note_revenue_short,
          expected_value: q3RevenueShort,
          formula: 'Bound to Mgmt!C12',
          stale: slackStale,
          traced_invoice_ids: includedIds,
        },
      ],
    },
  ];

  // Deterministic SHA-256 verification certificate (identical across TS & Python!)
  const inputHash = hashCanonical({
    pack_id: pack.pack_id,
    target_period: pack.target_period,
    period_start: pack.period_start,
    period_end: pack.period_end,
    invoices: pack.invoices,
    settlements: pack.settlements,
    contracts: pack.contracts,
    fx_table: pack.fx_table,
    gl_control: pack.gl_control,
    draft_claims: pack.draft_claims,
    agent_write_attempts: pack.agent_write_attempts,
  });

  const sortedBlockingCategories = Array.from(
    new Set(blockingFindings.map((f) => f.category))
  ).sort();

  const outputHash = hashCanonical({
    metrics,
    blocking_categories: sortedBlockingCategories,
    blocking_findings_count: blockingFindings.length,
    signoff_allowed: signoffAllowed,
    approved_patch_ids: [...approvedPatchIds].sort(),
    signed_by: signedBy,
  });

  const certificateHash = hashCanonical({
    schema_version: 'ledgertrace.cert.v1',
    pack_id: pack.pack_id,
    target_period: pack.target_period,
    input_hash: inputHash,
    output_hash: outputHash,
  });

  const certificate: VerificationCertificate = {
    schema_version: 'ledgertrace.cert.v1',
    pack_id: pack.pack_id,
    target_period: pack.target_period,
    input_hash: inputHash,
    output_hash: outputHash,
    certificate_hash: certificateHash,
    signoff_allowed: signoffAllowed,
    blocking_findings_count: blockingFindings.length,
    gl_variance_usd_cents: glVarianceUsdCents,
    approved_patch_ids: [...approvedPatchIds].sort(),
    signed_by: signedBy,
    metrics,
  };

  return {
    pack_id: pack.pack_id,
    target_period: pack.target_period,
    steps,
    invoice_lines: invoiceLines,
    findings,
    metrics,
    lineage_nodes: lineageNodes,
    deliverable_claims: {
      mgmt_c12_revenue: {
        value: formatUsd(q3RevenueUsdCents),
        formula: '=Warehouse!B4',
        stale: glVarianceUsdCents !== 0,
      },
      mgmt_c13_gross_profit: {
        value: formatUsd(q3GrossProfitUsdCents),
        formula: '=C12-COGS',
        stale: glVarianceUsdCents !== 0,
      },
      mgmt_c14_gross_margin: {
        draft: formatBps(pack.draft_claims.mgmt_accounts_c14_gross_margin_bps),
        computed: formatBps(q3GrossMarginBps),
        delta_bps: c14DeltaBps,
        formula: '=C13/C12',
        stale: c14Stale,
      },
      forecast_b3_revenue: {
        value: formatUsd(q3RevenueUsdCents),
        formula: '=Mgmt!C12',
        stale: glVarianceUsdCents !== 0,
      },
      forecast_runway: {
        draft_weeks: pack.draft_claims.board_slide_cash_runway_weeks,
        computed_weeks: runwayWeeks,
        stale: boardCashStale,
      },
      board_slide_text: {
        draft: draftBoardText,
        computed: computedBoardText,
        stale: boardRevStale || boardCashStale,
      },
      gmail_draft_text: {
        draft: draftGmailText,
        computed: computedGmailText,
        stale: gmailStale || c14Stale,
      },
      slack_note_text: {
        draft: draftSlackText,
        computed: computedSlackText,
        stale: slackStale || boardCashStale,
      },
    },
    certificate,
  };
}

export function verifyCertificateIntegrity(pack: LedgerPack, cert: VerificationCertificate): {
  valid: boolean;
  reason: string;
  recomputed_hash: string;
} {
  const res = verifyLedgerPack(pack, cert.approved_patch_ids, cert.signed_by);
  const valid =
    res.certificate.certificate_hash === cert.certificate_hash &&
    res.certificate.input_hash === cert.input_hash &&
    res.certificate.output_hash === cert.output_hash;
  return {
    valid,
    reason: valid
      ? 'Certificate SHA-256 matches canonical pack inputs, deterministic outputs, and patch audit log.'
      : `Tamper detected: expected ${res.certificate.certificate_hash.slice(0, 16)}..., got ${cert.certificate_hash.slice(0, 16)}...`,
    recomputed_hash: res.certificate.certificate_hash,
  };
}
