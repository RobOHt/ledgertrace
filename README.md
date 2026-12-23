# LedgerTrace — Deterministic Financial Verification IDE & Number-Lineage Workbench

**Live Demo:** https://roboht.github.io/ledgertrace/

LedgerTrace is a deterministic financial close and verification workbench built for traceable, auditable finance workflows. Every number in a management accounts workbook, 13-week cash forecast, board pack slide, email draft, or Slack summary traces upstream to read-only canonical sources (QuickBooks invoices, bank wire settlements, executed HubSpot contracts, canonical Bank of Canada/ECB/BoE FX tables, and General Ledger Control 4000). Agents never mutate primary sources directly; every proposed fix is staged as a reviewable diff requiring explicit human sign-off before regenerating downstream deliverables and issuing a tamper-evident SHA-256 verification certificate.

![LedgerTrace Interactive Lineage & Verification IDE](docs/uat/01-lineage-initial.png)

## Why This Exists

1. **Dependent Formula Cascade (`C14 = C13 / C12`) & Narrative Citation Sync:** When an upstream source invoice moves periods (such as re-dating `INV-3341`, Harlow Logistics `$80,000`, from Sep 30 to Oct 2 so Q3 revenue moves from `$4,812,400` to `$4,732,400`), dependent spreadsheet formulas (`C14 Gross Margin = C13 / C12`, dropping `-49 bps` from `71.20%` to `70.71%`) and executive prose claims (`$4.81M, up 18.0% on Q2` -> `$4.73M, up 16.0% on Q2`) must recompute deterministically instead of staying frozen as stale copy.
2. **Defeating "Careless In, Convincing Out" (CICO):** LedgerTrace enforces 8 deterministic verification rules across every close pack:
   - `CUTOFF_ERROR` — ASC 606 / IFRS 15 service-period vs. invoice-date attribution
   - `HIDDEN_HANDOFF_PDF` — PDF header total vs. sum of parsed invoice lines checksum
   - `VERSION_CONFLICT` — Active vs. superseded HubSpot contract detection
   - `UNGROUNDED_FX` — Rejects ungrounded/invented FX rates and binds to canonical closing tables
   - `FORMULA_DRIFT` — Catches stale denominator-dependent workbook cells (`C14 = C13/C12`)
   - `ANCHORING_STALE_COPY` — Catches unbound or prior-quarter figures in slides, Gmail drafts, and Slack notes
   - `GL_TIEOUT_MISMATCH` — Enforces exact `$0.00` subledger-to-GL Control reconciliation before sign-off
   - `WRITE_CONTAMINATION` — Quarantines unapproved direct AI writes targeting primary accounting/CRM records
3. **Dual-Runtime TypeScript + Python Bit-Exact SHA-256 Parity & Read-Only MCP Server:** Both the browser TypeScript engine (`src/engine/verifier.ts`) and the zero-dependency Python engine (`python/ledgertrace_engine.py`) use exact integer-cent and integer-basis-point arithmetic and canonical ASCII JSON hashing, verified bit-for-bit identical across all presets and all 60 CICO evaluation cases.

## Verification & Test Evidence

| Check | Command | Result |
|---|---|---|
| TypeScript & Vite production build | `npm run build` | `0` errors (`tsc --noEmit && vite build`) |
| TypeScript unit, 60-case CICO eval & 1,000-scenario fuzzer | `npm test` | `6/6` suites passed (`60/60` eval cases, `0%` false certifications, `1,000` fuzzer trials) |
| Cross-runtime TS <-> Python SHA-256 parity | `python3 python/verify_parity.py` | **100% bit-exact match** across all presets + `60/60` eval case hashes (`suite_digest: 4669dfec68e9d927633efe59473b30ad1758c50cb939af6e49cbe60efbfcbe60`) |
| Python unit, fuzzer, parity & stdio JSON-RPC 2.0 MCP suite | `python3 -m unittest discover -s python -p 'test_*.py' -v` | `10/10` passed (including all 6 read-only MCP tools over subprocess stdio) |
| Live-URL Browser UAT | Verified at `https://roboht.github.io/ledgertrace/` | All flows verified with archived screenshots in `docs/uat/` |

### CICO 60-Case Benchmark Scorecard

- **LedgerTrace Deterministic Verifier:** `60 / 60` passed (`0` false certifications)
- **Naive Unverified LLM Baseline:** `14 / 60` passed (`46` false certifications)
- **Deterministic Suite Digest (TS & Python):** `4669dfec68e9d927633efe59473b30ad1758c50cb939af6e49cbe60efbfcbe60`

## Read-Only Stdio MCP Server (`python/ledgertrace_mcp.py`)

Zero external dependencies (Python 3.9+ stdlib only), exposing 6 read-only verification tools over JSON-RPC 2.0 stdio:

- `list_presets` — List canonical verification packs (`q3-trace`, `cfo-cico`)
- `verify_close_pack` — Run full 5-step deterministic close verification and return metrics, findings, and SHA-256 certificate
- `trace_claim` — Trace any downstream deliverable or workbook cell (`C12`, `C14`, `bp`, `em`, `sl`) upstream to source invoices and contracts
- `preview_staged_patch` — Dry-run a staged patch by `patch_id` and return exact before/after diffs without mutating primary sources
- `run_cico_eval_suite` — Execute the 60-case CICO benchmark and return the deterministic `suite_digest`
- `verify_audit_certificate` — Independently re-hash a pack and detect even `$0.01` tampering

## Local Development

```bash
npm install
npm run dev
```

Run full verification locally:

```bash
npm run build
npm test
python3 python/verify_parity.py
python3 -m unittest discover -s python -p 'test_*.py' -v
```

## Live-URL Browser UAT Screenshots

All end-to-end flows were verified directly against the live deployment (`https://roboht.github.io/ledgertrace/`):

- `docs/uat/01-lineage-initial.png` — Initial Q3 Revenue Trace (`$4,812,400`, `INV-3341` cutoff violation, `GL-4000` `+$80,000.00` variance, Sign-Off blocked)
- `docs/uat/02-c14-cascade-drift.png` — Mid-resolution after approving `INV-3341` re-date: Q3 revenue updates to `$4,732,400`, GL variance hits `$0.00`, and `C14 = C13/C12` lights up with `-49 bps` drift (`71.20% -> 70.71%`)
- `docs/uat/03-signed-off-tamper-check.png` — Downstream claims propagated across all 7 nodes, signed off with SHA-256 certificate, and live `$0.01` tamper check catching hash mismatch
- `docs/uat/04-cfo-cico-vault.png` — CFO Board Pack preset showing all 8 CICO traps including Canonical Sources Vault and blocked direct AI write quarantine (`WR-901`)
- `docs/uat/05-cico-eval-benchmark.png` — Live 60-case CICO Evaluation Benchmark (`60/60` vs `14/60` naive baseline, matching Python `suite_digest`)
- `docs/uat/06-sandbox-whatif-mcp.png` — Interactive What-If / Custom CSV importer and Python/MCP parity panel
