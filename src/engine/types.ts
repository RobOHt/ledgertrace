export type Currency = 'USD' | 'CAD' | 'EUR' | 'GBP';

export type PeriodId = '2026-Q2' | '2026-Q3' | '2026-Q4';

export type CicoCategory =
  | 'CUTOFF_ERROR'
  | 'HIDDEN_HANDOFF_PDF'
  | 'VERSION_CONFLICT'
  | 'UNGROUNDED_FX'
  | 'FORMULA_DRIFT'
  | 'ANCHORING_STALE_COPY'
  | 'GL_TIEOUT_MISMATCH'
  | 'WRITE_CONTAMINATION';

export type FindingSeverity = 'blocking' | 'warning';

export interface InvoiceRecord {
  id: string;
  customer: string;
  contract_id: string;
  invoice_date: string; // YYYY-MM-DD
  service_start: string; // YYYY-MM-DD
  service_end: string; // YYYY-MM-DD
  currency: Currency;
  amount_cents: number; // integer cents in native currency
  draft_fx_micro: number | null; // FX rate used by unverified draft (1_000_000 = 1.000000), null if USD
  pdf_header_cents: number | null; // if parsed from PDF, the PDF header total in native cents
  pdf_parsed_lines_cents: number[] | null; // individual line items parsed from PDF
  booked_period: PeriodId;
  source_system: 'QuickBooks' | 'Xero';
  notes?: string;
}

export interface BankSettlement {
  id: string;
  invoice_id: string;
  settled_date: string;
  amount_usd_cents: number;
  bank_ref: string;
}

export interface ContractRecord {
  id: string;
  customer: string;
  version: number;
  status: 'active' | 'superseded';
  effective_date: string;
  quarterly_value_cents: number; // USD cents
  source_system: 'HubSpot';
  file_label: string;
}

export interface FxRateEntry {
  currency: Currency;
  as_of_date: string;
  rate_micro: number; // USD per 1 unit * 1_000_000 (e.g. 0.73 CAD->USD = 730000)
  source: string; // e.g., "Bank of Canada Daily Closing"
}

export interface GeneralLedgerControl {
  account_code: string;
  account_name: string;
  period: PeriodId;
  control_revenue_usd_cents: number;
  cogs_usd_cents: number;
  q2_revenue_usd_cents: number;
  opening_cash_usd_cents: number;
  weekly_net_burn_usd_cents: number;
}

export interface DraftNarrativeClaims {
  mgmt_accounts_c14_gross_margin_bps: number; // e.g. 7120 for 71.20%
  board_slide_revenue_short: string; // e.g. "$4.81M"
  board_slide_cash_runway_weeks: number;
  board_slide_opening_cash_usd_cents: number;
  gmail_draft_revenue_short: string; // e.g. "$4.81M"
  gmail_draft_qoq_bps: number; // e.g. 1800 for 18.00%
  slack_note_revenue_short: string; // e.g. "$4.81M"
}

export interface AgentWriteAttempt {
  id: string;
  agent_name: string;
  target_system: 'QuickBooks' | 'GeneralLedger' | 'HubSpot';
  operation: string;
  target_record_id: string;
  proposed_payload: string;
  approved_by_human: boolean;
}

export interface LedgerPack {
  pack_id: string;
  title: string;
  subtitle: string;
  target_period: PeriodId;
  period_start: string;
  period_end: string;
  invoices: InvoiceRecord[];
  settlements: BankSettlement[];
  contracts: ContractRecord[];
  fx_table: FxRateEntry[];
  gl_control: GeneralLedgerControl;
  draft_claims: DraftNarrativeClaims;
  agent_write_attempts: AgentWriteAttempt[];
}

export type PatchAction =
  | { type: 'REDATE_INVOICE'; invoice_id: string; new_invoice_date: string; new_booked_period: PeriodId }
  | { type: 'BIND_CANONICAL_FX'; invoice_id: string; canonical_fx_micro: number }
  | { type: 'RESTORE_PDF_LINE'; invoice_id: string; restored_line_cents: number }
  | { type: 'SYNC_CONTRACT_VERSION'; invoice_id: string; contract_id: string; new_amount_cents: number }
  | { type: 'RECOMPUTE_DOWNSTREAM_CLAIMS' }
  | { type: 'REJECT_AGENT_WRITE'; attempt_id: string };

export interface StagedPatch {
  id: string;
  finding_id: string;
  category: CicoCategory;
  title: string;
  rationale: string;
  diff_before: string;
  diff_after: string;
  action: PatchAction;
  status: 'proposed' | 'approved';
  approved_by?: string;
}

export interface VerificationFinding {
  id: string;
  category: CicoCategory;
  severity: FindingSeverity;
  record_id: string;
  source_system: string;
  title: string;
  detail: string;
  impact_usd_cents: number;
  suggested_patch: StagedPatch | null;
}

export interface InvoiceAuditLine {
  invoice_id: string;
  customer: string;
  source_system: string;
  invoice_date: string;
  service_start: string;
  service_end: string;
  booked_period: PeriodId;
  currency: Currency;
  native_amount_cents: number;
  fx_micro_applied: number;
  usd_cents: number;
  included_in_period: boolean;
  settlement_status: 'matched' | 'partial' | 'unmatched' | 'deferred_q4';
  settled_usd_cents: number;
  flags: CicoCategory[];
}

export interface StepSummary {
  step: number;
  name: string;
  status: 'passed' | 'flagged' | 'blocked';
  headline: string;
  metric: string;
  details: string[];
}

export interface LineageNode {
  id: 'qb' | 'hs' | 'fx' | 'wh' | 'ma' | 'fc' | 'bp' | 'em' | 'sl';
  title: string;
  subtitle: string;
  layer: 'source' | 'warehouse' | 'workbook' | 'deliverable';
  status: 'verified' | 'flagged' | 'stale';
  primary_value: string;
  formula_or_rule: string;
  upstream_ids: string[];
  downstream_ids: string[];
  cells: Array<{
    ref: string;
    label: string;
    value: string;
    expected_value?: string;
    formula: string;
    stale: boolean;
    traced_invoice_ids: string[];
  }>;
}

export interface ComputedMetrics {
  q3_revenue_usd_cents: number;
  q3_cogs_usd_cents: number;
  q3_gross_profit_usd_cents: number;
  q3_gross_margin_bps: number;
  q2_revenue_usd_cents: number;
  qoq_growth_bps: number;
  gl_control_revenue_usd_cents: number;
  gl_variance_usd_cents: number;
  cash_runway_weeks: number;
  q3_revenue_short: string;
  matched_invoice_count: number;
  flagged_invoice_count: number;
  deferred_q4_cents: number;
}

export interface VerificationCertificate {
  schema_version: 'ledgertrace.cert.v1';
  pack_id: string;
  target_period: PeriodId;
  input_hash: string;
  output_hash: string;
  certificate_hash: string;
  signoff_allowed: boolean;
  blocking_findings_count: number;
  gl_variance_usd_cents: number;
  approved_patch_ids: string[];
  signed_by: string | null;
  metrics: ComputedMetrics;
}

export interface VerificationResult {
  pack_id: string;
  target_period: PeriodId;
  steps: StepSummary[];
  invoice_lines: InvoiceAuditLine[];
  findings: VerificationFinding[];
  metrics: ComputedMetrics;
  lineage_nodes: LineageNode[];
  deliverable_claims: {
    mgmt_c12_revenue: { value: string; formula: string; stale: boolean };
    mgmt_c13_gross_profit: { value: string; formula: string; stale: boolean };
    mgmt_c14_gross_margin: { draft: string; computed: string; delta_bps: number; formula: string; stale: boolean };
    forecast_b3_revenue: { value: string; formula: string; stale: boolean };
    forecast_runway: { draft_weeks: number; computed_weeks: number; stale: boolean };
    board_slide_text: { draft: string; computed: string; stale: boolean };
    gmail_draft_text: { draft: string; computed: string; stale: boolean };
    slack_note_text: { draft: string; computed: string; stale: boolean };
  };
  certificate: VerificationCertificate;
}

export interface EvalCase {
  id: string;
  name: string;
  category: CicoCategory | 'CLEAN_PASS';
  description: string;
  pack: LedgerPack;
  expected_blocking_categories: CicoCategory[];
  expected_signoff_allowed: boolean;
  expected_q3_revenue_usd_cents: number;
  expected_gl_variance_usd_cents: number;
  naive_llm_verdict: 'APPROVE' | 'FLAG';
  naive_llm_failure_reason: string;
}

export interface EvalCaseResult {
  id: string;
  name: string;
  category: CicoCategory | 'CLEAN_PASS';
  passed: boolean;
  naive_passed: boolean;
  expected_signoff_allowed: boolean;
  actual_signoff_allowed: boolean;
  expected_categories: CicoCategory[];
  actual_categories: CicoCategory[];
  certificate_hash: string;
  naive_llm_failure_reason: string;
}

export interface EvalSuiteReport {
  total_cases: number;
  ledgertrace_passed: number;
  naive_llm_passed: number;
  ledgertrace_false_certifications: number;
  naive_llm_false_certifications: number;
  suite_digest: string;
  by_category: Record<string, { total: number; ledgertrace_passed: number; naive_passed: number }>;
  cases: EvalCaseResult[];
}
