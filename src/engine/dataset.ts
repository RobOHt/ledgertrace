import q3ClosePackJson from '../../data/q3_close_pack.json';
import cfoBoardPackJson from '../../data/cfo_board_pack_cico.json';
import cicoEvalSuiteJson from '../../data/cico_eval_suite.json';
import type { Currency, EvalCase, InvoiceRecord, LedgerPack, PeriodId } from './types';

export const PRESET_PACKS: Record<'q3-trace' | 'cfo-cico', LedgerPack> = {
  'q3-trace': q3ClosePackJson as LedgerPack,
  'cfo-cico': cfoBoardPackJson as LedgerPack,
};

export const CICO_EVAL_SUITE: EvalCase[] = cicoEvalSuiteJson as EvalCase[];

export function clonePack(pack: LedgerPack): LedgerPack {
  return JSON.parse(JSON.stringify(pack)) as LedgerPack;
}

export function parseCsvInvoicesIntoPack(csvText: string, basePack: LedgerPack): {
  pack: LedgerPack;
  importedCount: number;
  errors: string[];
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) {
    return { pack: clonePack(basePack), importedCount: 0, errors: ['CSV needs a header row and at least one invoice row.'] };
  }

  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const idx = (name: string) => headers.indexOf(name);
  const required = ['id', 'customer', 'invoice_date', 'service_start', 'service_end', 'currency', 'amount_dollars', 'booked_period'];
  const missing = required.filter((r) => idx(r) === -1);
  if (missing.length > 0) {
    return {
      pack: clonePack(basePack),
      importedCount: 0,
      errors: [`Missing required CSV columns: ${missing.join(', ')}`],
    };
  }

  const errors: string[] = [];
  const invoices: InvoiceRecord[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    if (cols.length < required.length) {
      errors.push(`Row ${i + 1}: expected at least ${required.length} columns.`);
      continue;
    }
    const id = cols[idx('id')];
    const customer = cols[idx('customer')];
    const invoiceDate = cols[idx('invoice_date')];
    const serviceStart = cols[idx('service_start')];
    const serviceEnd = cols[idx('service_end')];
    const currencyRaw = cols[idx('currency')].toUpperCase();
    const currency: Currency = (['USD', 'CAD', 'EUR', 'GBP'].includes(currencyRaw) ? currencyRaw : 'USD') as Currency;
    const amountDollars = Number(cols[idx('amount_dollars')]);
    const periodRaw = cols[idx('booked_period')];
    const bookedPeriod: PeriodId = (['2026-Q2', '2026-Q3', '2026-Q4'].includes(periodRaw) ? periodRaw : '2026-Q3') as PeriodId;
    const draftFxIdx = idx('draft_fx');
    const draftFxVal = draftFxIdx >= 0 && cols[draftFxIdx] ? Number(cols[draftFxIdx]) : null;

    if (!Number.isFinite(amountDollars) || amountDollars < 0) {
      errors.push(`Row ${i + 1} (${id}): invalid amount_dollars.`);
      continue;
    }
    invoices.push({
      id,
      customer,
      contract_id: 'CTR-101',
      invoice_date: invoiceDate,
      service_start: serviceStart,
      service_end: serviceEnd,
      currency,
      amount_cents: Math.round(amountDollars * 100),
      draft_fx_micro: currency === 'USD' ? null : draftFxVal !== null && Number.isFinite(draftFxVal) ? Math.round(draftFxVal * 1_000_000) : null,
      pdf_header_cents: null,
      pdf_parsed_lines_cents: null,
      booked_period: bookedPeriod,
      source_system: 'QuickBooks',
    });
  }

  const next = clonePack(basePack);
  next.pack_id = 'custom-csv-pack';
  next.title = 'Custom CSV Ledger Pack';
  next.subtitle = `Imported ${invoices.length} invoices from user CSV.`;
  next.invoices = invoices;
  next.settlements = invoices
    .filter((inv) => inv.booked_period === '2026-Q3' && inv.currency === 'USD')
    .map((inv, k) => ({
      id: `WIRE-CSV-${k + 1}`,
      invoice_id: inv.id,
      settled_date: inv.invoice_date,
      amount_usd_cents: inv.amount_cents,
      bank_ref: `CSV-WIRE-${k + 1}`,
    }));
  next.agent_write_attempts = [];
  return { pack: next, importedCount: invoices.length, errors };
}

export const SAMPLE_CUSTOM_CSV = `id,customer,invoice_date,service_start,service_end,currency,amount_dollars,booked_period,draft_fx
INV-3341,Harlow Logistics,2026-09-30,2026-10-02,2026-10-31,USD,80000,2026-Q3,
INV-3367,MapleLeaf Cloud,2026-09-25,2026-07-01,2026-09-30,CAD,68500,2026-Q3,0.7500
INV-3352,Brightwell Analytics,2026-09-18,2026-07-01,2026-09-30,USD,4682395,2026-Q3,`;
