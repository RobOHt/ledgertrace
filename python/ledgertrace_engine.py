"""LedgerTrace deterministic financial verification engine (pure Python 3.9+, zero external dependencies).

Bit-for-bit parity port of src/engine/verifier.ts, src/engine/canonicalHash.ts,
and src/engine/evalRunner.ts. Uses exact integer-cent arithmetic and RFC-style
canonical ASCII JSON SHA-256 hashing.
"""

from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

DATA_DIR = Path(__file__).resolve().parent.parent / "data"

PRESET_FILES: Dict[str, str] = {
    "q3-trace": "q3_close_pack.json",
    "cfo-cico": "cfo_board_pack_cico.json",
}

PRESET_ALIASES: Dict[str, str] = {
    "q3-trace": "q3-trace",
    "q3_close_pack": "q3-trace",
    "wk-q3-revenue-trace": "q3-trace",
    "cfo-cico": "cfo-cico",
    "cfo_board_pack_cico": "cfo-cico",
    "wk-cfo-board-cico": "cfo-cico",
}


# ---------------------------------------------------------------------------
# Canonical JSON & SHA-256
# ---------------------------------------------------------------------------


def canonical_json(obj: Any) -> str:
    """Serialize an object to deterministic ASCII canonical JSON matching canonicalHash.ts."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def sha256_hex(text: str) -> str:
    """Compute lowercase hexadecimal SHA-256 digest of a UTF-8 string."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def hash_canonical(obj: Any) -> str:
    """Compute SHA-256 digest of canonical ASCII JSON — bit-identical to TypeScript."""
    return hashlib.sha256(
        json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    ).hexdigest()


# ---------------------------------------------------------------------------
# Exact integer math & formatters
# ---------------------------------------------------------------------------


def div_round_half_away(num: int, den: int) -> int:
    """Integer division rounding halves away from zero, matching verifier.ts identically."""
    if den == 0:
        return 0
    sign = (-1 if num < 0 else 1) * (-1 if den < 0 else 1)
    a = abs(num)
    b = abs(den)
    return sign * ((a + (b // 2)) // b)


def convert_to_usd_cents(native_cents: int, fx_micro: int) -> int:
    """Convert native integer cents to USD cents using micro-scaled FX rate (1_000_000 = 1.0)."""
    return div_round_half_away(native_cents * fx_micro, 1_000_000)


def compute_bps(num: int, den: int) -> int:
    """Compute basis points (10_000 = 100.00%) with half-away rounding."""
    if den == 0:
        return 0
    return div_round_half_away(num * 10_000, den)


def format_usd(cents: int) -> str:
    """Format integer USD cents as e.g. $4,732,400.00 or -$80,000.00."""
    neg = cents < 0
    abs_c = abs(cents)
    dollars = abs_c // 100
    rem = abs_c % 100
    return f"{'-' if neg else ''}${dollars:,}.{rem:02d}"


def format_usd_whole(cents: int) -> str:
    """Format integer USD cents rounded half-away to whole dollars, e.g. $4,732,400."""
    rounded_dollars = div_round_half_away(cents, 100)
    neg = rounded_dollars < 0
    abs_d = abs(rounded_dollars)
    return f"{'-' if neg else ''}${abs_d:,}"


def format_short_millions(cents: int) -> str:
    """Format integer USD cents as abbreviated millions, e.g. $4.73M."""
    neg = cents < 0
    abs_c = abs(cents)
    hundredths = div_round_half_away(abs_c, 1_000_000)
    whole = hundredths // 100
    frac = hundredths % 100
    return f"{'-' if neg else ''}${whole}.{frac:02d}M"


def format_bps(bps: int) -> str:
    """Format basis points with two decimal places, e.g. 7071 -> 70.71%."""
    neg = bps < 0
    abs_b = abs(bps)
    whole = abs_b // 100
    frac = abs_b % 100
    return f"{'-' if neg else ''}{whole}.{frac:02d}%"


def format_bps1(bps: int) -> str:
    """Format basis points rounded half-away to one decimal place, e.g. 1796 -> 18.0%."""
    tenths = div_round_half_away(bps, 10)
    neg = tenths < 0
    abs_t = abs(tenths)
    whole = abs_t // 10
    frac = abs_t % 10
    return f"{'-' if neg else ''}{whole}.{frac}%"


def lookup_canonical_fx(
    fx_table: List[Dict[str, Any]], currency: str, as_of_date: str
) -> Optional[Dict[str, Any]]:
    """Lookup latest canonical FX entry on or before as_of_date (or earliest available)."""
    if currency == "USD":
        return {
            "currency": "USD",
            "as_of_date": as_of_date,
            "rate_micro": 1_000_000,
            "source": "Base Currency (USD)",
        }
    matches = sorted(
        [f for f in fx_table if f["currency"] == currency],
        key=lambda f: f["as_of_date"],
    )
    if not matches:
        return None
    chosen = matches[0]
    for m in matches:
        if m["as_of_date"] <= as_of_date:
            chosen = m
    return chosen


def compute_runway_weeks(
    opening_cash_cents: int, q3_revenue_cents: int, weekly_net_burn_cents: int
) -> int:
    """Compute exact integer cash runway weeks matching verifier.ts."""
    if weekly_net_burn_cents <= 0:
        return 52
    effective_cash = opening_cash_cents + div_round_half_away(q3_revenue_cents, 4)
    return max(0, div_round_half_away(effective_cash, weekly_net_burn_cents))


# ---------------------------------------------------------------------------
# Dataset loaders
# ---------------------------------------------------------------------------


def list_presets() -> List[Dict[str, Any]]:
    """Return metadata for all bundled LedgerTrace preset packs."""
    presets: List[Dict[str, Any]] = []
    for key, filename in PRESET_FILES.items():
        pack = load_preset(key)
        presets.append(
            {
                "name": key,
                "pack_id": pack["pack_id"],
                "title": pack["title"],
                "subtitle": pack["subtitle"],
                "target_period": pack["target_period"],
                "invoice_count": len(pack["invoices"]),
                "file": f"data/{filename}",
            }
        )
    return presets


def load_preset(name: str) -> Dict[str, Any]:
    """Load a bundled LedgerTrace preset pack by name ('q3-trace' or 'cfo-cico')."""
    canonical_name = PRESET_ALIASES.get(name)
    if canonical_name is None:
        valid = ", ".join(sorted(PRESET_FILES.keys()))
        raise ValueError(f"Unknown preset '{name}'. Available presets: {valid}")
    path = DATA_DIR / PRESET_FILES[canonical_name]
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def load_eval_suite() -> List[Dict[str, Any]]:
    """Load all 60 CICO evaluation benchmark cases from data/cico_eval_suite.json."""
    path = DATA_DIR / "cico_eval_suite.json"
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


# ---------------------------------------------------------------------------
# Staged patch application (pure / non-mutating)
# ---------------------------------------------------------------------------


def apply_patch(pack: Dict[str, Any], action: Dict[str, Any]) -> Dict[str, Any]:
    """Return a deep-copied LedgerPack with a staged patch action applied."""
    nxt: Dict[str, Any] = copy.deepcopy(pack)
    action_type = action.get("type")

    if action_type == "REDATE_INVOICE":
        for inv in nxt["invoices"]:
            if inv["id"] == action["invoice_id"]:
                inv["invoice_date"] = action["new_invoice_date"]
                inv["booked_period"] = action["new_booked_period"]
        return nxt

    if action_type == "BIND_CANONICAL_FX":
        for inv in nxt["invoices"]:
            if inv["id"] == action["invoice_id"]:
                inv["draft_fx_micro"] = action["canonical_fx_micro"]
        return nxt

    if action_type == "RESTORE_PDF_LINE":
        for inv in nxt["invoices"]:
            if inv["id"] == action["invoice_id"]:
                existing = inv.get("pdf_parsed_lines_cents")
                lines = list(existing) if existing is not None else []
                lines.append(action["restored_line_cents"])
                inv["pdf_parsed_lines_cents"] = lines
                inv["amount_cents"] = (
                    inv["pdf_header_cents"]
                    if inv.get("pdf_header_cents") is not None
                    else sum(lines)
                )
        return nxt

    if action_type == "SYNC_CONTRACT_VERSION":
        for inv in nxt["invoices"]:
            if inv["id"] == action["invoice_id"]:
                inv["contract_id"] = action["contract_id"]
                inv["amount_cents"] = action["new_amount_cents"]
        return nxt

    if action_type == "REJECT_AGENT_WRITE":
        nxt["agent_write_attempts"] = [
            a for a in nxt["agent_write_attempts"] if a["id"] != action["attempt_id"]
        ]
        return nxt

    if action_type == "RECOMPUTE_DOWNSTREAM_CLAIMS":
        pre = verify_ledger_pack(nxt, [], None)
        m = pre["metrics"]
        nxt["draft_claims"] = {
            "mgmt_accounts_c14_gross_margin_bps": m["q3_gross_margin_bps"],
            "board_slide_revenue_short": m["q3_revenue_short"],
            "board_slide_cash_runway_weeks": m["cash_runway_weeks"],
            "board_slide_opening_cash_usd_cents": nxt["gl_control"]["opening_cash_usd_cents"],
            "gmail_draft_revenue_short": m["q3_revenue_short"],
            "gmail_draft_qoq_bps": m["qoq_growth_bps"],
            "slack_note_revenue_short": m["q3_revenue_short"],
        }
        return nxt

    return nxt


# ---------------------------------------------------------------------------
# Core deterministic verifier
# ---------------------------------------------------------------------------


def verify_ledger_pack(
    pack: Dict[str, Any],
    approved_patch_ids: Optional[List[str]] = None,
    signed_by: Optional[str] = None,
) -> Dict[str, Any]:
    """Run all 8 CICO rules, compute metrics, build lineage DAG, and mint SHA-256 certificate."""
    approved_list: List[str] = list(approved_patch_ids) if approved_patch_ids is not None else []
    findings: List[Dict[str, Any]] = []
    invoice_lines: List[Dict[str, Any]] = []

    settlements_by_inv: Dict[str, int] = {}
    for s in pack["settlements"]:
        inv_id = s["invoice_id"]
        settlements_by_inv[inv_id] = settlements_by_inv.get(inv_id, 0) + s["amount_usd_cents"]

    contract_by_id: Dict[str, Dict[str, Any]] = {c["id"]: c for c in pack["contracts"]}
    active_contract_by_customer: Dict[str, Dict[str, Any]] = {}
    for c in pack["contracts"]:
        if c["status"] == "active":
            existing = active_contract_by_customer.get(c["customer"])
            if existing is None or c["version"] > existing["version"]:
                active_contract_by_customer[c["customer"]] = c

    q3_revenue_usd_cents = 0
    deferred_q4_cents = 0
    matched_invoice_count = 0
    flagged_invoice_count = 0

    # Steps 1-3: Read sources, match settlements, apply accounting & CICO rules
    for inv in pack["invoices"]:
        flags: List[str] = []
        canonical_fx = lookup_canonical_fx(pack["fx_table"], inv["currency"], inv["invoice_date"])
        draft_fx = inv.get("draft_fx_micro")
        if inv["currency"] == "USD":
            fx_applied = 1_000_000
        elif draft_fx is not None:
            fx_applied = draft_fx
        elif canonical_fx is not None:
            fx_applied = canonical_fx["rate_micro"]
        else:
            fx_applied = 1_000_000

        usd_cents = convert_to_usd_cents(inv["amount_cents"], fx_applied)
        included_in_period = inv["booked_period"] == pack["target_period"]
        settled_usd_cents = settlements_by_inv.get(inv["id"], 0)

        # Rule 1: ASC 606 / IFRS 15 Cutoff check
        if included_in_period and (
            inv["service_start"] > pack["period_end"] or inv["service_end"] < pack["period_start"]
        ):
            flags.append("CUTOFF_ERROR")
            target_period = "2026-Q4" if inv["service_start"] > pack["period_end"] else "2026-Q2"
            finding_id = f"F-CUTOFF-{inv['id']}"
            findings.append(
                {
                    "id": finding_id,
                    "category": "CUTOFF_ERROR",
                    "severity": "blocking",
                    "record_id": inv["id"],
                    "source_system": inv["source_system"],
                    "title": f"Cutoff violation on {inv['id']} ({inv['customer']})",
                    "detail": (
                        f"Invoice dated {inv['invoice_date']} is booked in {inv['booked_period']}, "
                        f"but service window is {inv['service_start']} to {inv['service_end']} "
                        f"(outside {pack['period_start']}..{pack['period_end']}). "
                        f"Overstates {pack['target_period']} revenue by {format_usd(usd_cents)}."
                    ),
                    "impact_usd_cents": -usd_cents,
                    "suggested_patch": {
                        "id": f"P-CUTOFF-{inv['id']}",
                        "finding_id": finding_id,
                        "category": "CUTOFF_ERROR",
                        "title": f"Re-date {inv['id']} to {inv['service_start']} ({target_period})",
                        "rationale": (
                            f"Defer {format_usd(usd_cents)} into {target_period} per ASC 606 "
                            "service delivery window without mutating raw QuickBooks history directly."
                        ),
                        "diff_before": f"{inv['id']}: invoice_date={inv['invoice_date']}, booked_period={inv['booked_period']}",
                        "diff_after": f"{inv['id']}: invoice_date={inv['service_start']}, booked_period={target_period}",
                        "action": {
                            "type": "REDATE_INVOICE",
                            "invoice_id": inv["id"],
                            "new_invoice_date": inv["service_start"],
                            "new_booked_period": target_period,
                        },
                        "status": "proposed",
                    },
                }
            )

        # Rule 2: Hidden Handoff / PDF parser skipped line
        pdf_header = inv.get("pdf_header_cents")
        pdf_lines = inv.get("pdf_parsed_lines_cents")
        if pdf_header is not None and pdf_lines is not None:
            parsed_sum = sum(pdf_lines)
            if parsed_sum != pdf_header or inv["amount_cents"] != pdf_header:
                flags.append("HIDDEN_HANDOFF_PDF")
                missing_native = pdf_header - parsed_sum
                missing_usd = convert_to_usd_cents(
                    missing_native,
                    canonical_fx["rate_micro"] if canonical_fx is not None else fx_applied,
                )
                finding_id = f"F-PDF-{inv['id']}"
                findings.append(
                    {
                        "id": finding_id,
                        "category": "HIDDEN_HANDOFF_PDF",
                        "severity": "blocking",
                        "record_id": inv["id"],
                        "source_system": inv["source_system"],
                        "title": f"Skipped PDF line on {inv['id']} ({inv['customer']})",
                        "detail": (
                            f"Parsed PDF lines sum to {format_usd(parsed_sum)} while invoice PDF "
                            f"header total is {format_usd(pdf_header)} "
                            f"(missing {format_usd(missing_native)} line item during OCR/PDF handoff)."
                        ),
                        "impact_usd_cents": missing_usd,
                        "suggested_patch": {
                            "id": f"P-PDF-{inv['id']}",
                            "finding_id": finding_id,
                            "category": "HIDDEN_HANDOFF_PDF",
                            "title": f"Restore missing {format_usd(missing_native)} line on {inv['id']}",
                            "rationale": f"Reconcile parsed line items against verified PDF header total ({format_usd(pdf_header)}).",
                            "diff_before": f"{inv['id']}: parsed_lines={len(pdf_lines)}, amount={format_usd(inv['amount_cents'])}",
                            "diff_after": f"{inv['id']}: parsed_lines={len(pdf_lines) + 1}, amount={format_usd(pdf_header)}",
                            "action": {
                                "type": "RESTORE_PDF_LINE",
                                "invoice_id": inv["id"],
                                "restored_line_cents": missing_native,
                            },
                            "status": "proposed",
                        },
                    }
                )

        # Rule 3: Version conflict (superseded HubSpot contract)
        linked_contract = contract_by_id.get(inv["contract_id"])
        if linked_contract is not None and linked_contract["status"] == "superseded":
            active_contract = active_contract_by_customer.get(linked_contract["customer"])
            if active_contract is not None:
                flags.append("VERSION_CONFLICT")
                delta_usd = active_contract["quarterly_value_cents"] - usd_cents
                finding_id = f"F-VER-{inv['id']}"
                findings.append(
                    {
                        "id": finding_id,
                        "category": "VERSION_CONFLICT",
                        "severity": "blocking",
                        "record_id": inv["id"],
                        "source_system": "HubSpot",
                        "title": f"Superseded contract v{linked_contract['version']} on {inv['id']} ({inv['customer']})",
                        "detail": (
                            f"Invoice cites {linked_contract['file_label']} (v{linked_contract['version']}, superseded) "
                            f"instead of active {active_contract['file_label']} "
                            f"(v{active_contract['version']}, {format_usd(active_contract['quarterly_value_cents'])})."
                        ),
                        "impact_usd_cents": delta_usd,
                        "suggested_patch": {
                            "id": f"P-VER-{inv['id']}",
                            "finding_id": finding_id,
                            "category": "VERSION_CONFLICT",
                            "title": f"Bind {inv['id']} to active contract {active_contract['id']} (v{active_contract['version']})",
                            "rationale": (
                                f"Replace superseded {linked_contract['file_label']} amount ({format_usd(usd_cents)}) "
                                f"with executed {active_contract['file_label']} ({format_usd(active_contract['quarterly_value_cents'])})."
                            ),
                            "diff_before": f"{inv['id']}: contract={linked_contract['id']} (v{linked_contract['version']}), amount={format_usd(inv['amount_cents'])}",
                            "diff_after": f"{inv['id']}: contract={active_contract['id']} (v{active_contract['version']}), amount={format_usd(active_contract['quarterly_value_cents'])}",
                            "action": {
                                "type": "SYNC_CONTRACT_VERSION",
                                "invoice_id": inv["id"],
                                "contract_id": active_contract["id"],
                                "new_amount_cents": active_contract["quarterly_value_cents"],
                            },
                            "status": "proposed",
                        },
                    }
                )

        # Rule 4: Ungrounded / invented FX rate
        if inv["currency"] != "USD":
            if canonical_fx is None:
                flags.append("UNGROUNDED_FX")
                findings.append(
                    {
                        "id": f"F-FX-{inv['id']}",
                        "category": "UNGROUNDED_FX",
                        "severity": "blocking",
                        "record_id": inv["id"],
                        "source_system": "FX Table",
                        "title": f"Missing canonical {inv['currency']}/USD FX rate for {inv['id']}",
                        "detail": f"No canonical FX table entry exists for {inv['currency']}. Refusing to invent a spot rate.",
                        "impact_usd_cents": 0,
                        "suggested_patch": None,
                    }
                )
            elif draft_fx is None or draft_fx != canonical_fx["rate_micro"]:
                flags.append("UNGROUNDED_FX")
                canonical_usd = convert_to_usd_cents(inv["amount_cents"], canonical_fx["rate_micro"])
                delta_usd = canonical_usd - usd_cents
                draft_rate_str = f"{draft_fx / 1_000_000:.4f}" if draft_fx is not None else "MISSING"
                canon_rate_str = f"{canonical_fx['rate_micro'] / 1_000_000:.4f}"
                finding_id = f"F-FX-{inv['id']}"
                findings.append(
                    {
                        "id": finding_id,
                        "category": "UNGROUNDED_FX",
                        "severity": "blocking",
                        "record_id": inv["id"],
                        "source_system": "FX Table",
                        "title": f"Ungrounded {inv['currency']}/USD FX rate on {inv['id']} ({inv['customer']})",
                        "detail": (
                            f"Draft used {draft_rate_str} instead of canonical {canonical_fx['source']} "
                            f"rate {canon_rate_str} ({canonical_fx['as_of_date']}). USD delta is {format_usd(delta_usd)}."
                        ),
                        "impact_usd_cents": delta_usd,
                        "suggested_patch": {
                            "id": f"P-FX-{inv['id']}",
                            "finding_id": finding_id,
                            "category": "UNGROUNDED_FX",
                            "title": f"Bind {inv['id']} to canonical {inv['currency']}/USD rate {canon_rate_str}",
                            "rationale": f"Eliminate ungrounded FX assumption using {canonical_fx['source']} ({canonical_fx['as_of_date']}).",
                            "diff_before": f"{inv['id']}: {inv['currency']}/USD={draft_rate_str} ({format_usd(usd_cents)})",
                            "diff_after": f"{inv['id']}: {inv['currency']}/USD={canon_rate_str} ({format_usd(canonical_usd)})",
                            "action": {
                                "type": "BIND_CANONICAL_FX",
                                "invoice_id": inv["id"],
                                "canonical_fx_micro": canonical_fx["rate_micro"],
                            },
                            "status": "proposed",
                        },
                    }
                )

        if included_in_period:
            q3_revenue_usd_cents += usd_cents
        elif inv["booked_period"] == "2026-Q4":
            deferred_q4_cents += usd_cents

        if not included_in_period and inv["booked_period"] == "2026-Q4":
            settlement_status = "deferred_q4"
        elif settled_usd_cents == usd_cents and usd_cents > 0:
            settlement_status = "matched"
        elif settled_usd_cents > 0:
            settlement_status = "partial"
        else:
            settlement_status = "unmatched"

        if settlement_status == "matched":
            matched_invoice_count += 1
        if flags:
            flagged_invoice_count += 1

        invoice_lines.append(
            {
                "invoice_id": inv["id"],
                "customer": inv["customer"],
                "source_system": inv["source_system"],
                "invoice_date": inv["invoice_date"],
                "service_start": inv["service_start"],
                "service_end": inv["service_end"],
                "booked_period": inv["booked_period"],
                "currency": inv["currency"],
                "native_amount_cents": inv["amount_cents"],
                "fx_micro_applied": fx_applied,
                "usd_cents": usd_cents,
                "included_in_period": included_in_period,
                "settlement_status": settlement_status,
                "settled_usd_cents": settled_usd_cents,
                "flags": flags,
            }
        )

    # Step 4: Deterministic Compute
    gl = pack["gl_control"]
    claims = pack["draft_claims"]
    q3_cogs_usd_cents = gl["cogs_usd_cents"]
    q3_gross_profit_usd_cents = q3_revenue_usd_cents - q3_cogs_usd_cents
    q3_gross_margin_bps = compute_bps(q3_gross_profit_usd_cents, q3_revenue_usd_cents)
    q2_revenue_usd_cents = gl["q2_revenue_usd_cents"]
    qoq_growth_bps = compute_bps(q3_revenue_usd_cents - q2_revenue_usd_cents, q2_revenue_usd_cents)
    gl_control_rev = gl["control_revenue_usd_cents"]
    gl_variance_usd_cents = q3_revenue_usd_cents - gl_control_rev
    runway_weeks = compute_runway_weeks(
        gl["opening_cash_usd_cents"],
        q3_revenue_usd_cents,
        gl["weekly_net_burn_usd_cents"],
    )
    q3_revenue_short = format_short_millions(q3_revenue_usd_cents)

    metrics: Dict[str, Any] = {
        "q3_revenue_usd_cents": q3_revenue_usd_cents,
        "q3_cogs_usd_cents": q3_cogs_usd_cents,
        "q3_gross_profit_usd_cents": q3_gross_profit_usd_cents,
        "q3_gross_margin_bps": q3_gross_margin_bps,
        "q2_revenue_usd_cents": q2_revenue_usd_cents,
        "qoq_growth_bps": qoq_growth_bps,
        "gl_control_revenue_usd_cents": gl_control_rev,
        "gl_variance_usd_cents": gl_variance_usd_cents,
        "cash_runway_weeks": runway_weeks,
        "q3_revenue_short": q3_revenue_short,
        "matched_invoice_count": matched_invoice_count,
        "flagged_invoice_count": flagged_invoice_count,
        "deferred_q4_cents": deferred_q4_cents,
    }

    # Rule 5: GL Tie-Out Check
    if gl_variance_usd_cents != 0:
        findings.append(
            {
                "id": "F-GL-TIEOUT",
                "category": "GL_TIEOUT_MISMATCH",
                "severity": "blocking",
                "record_id": gl["account_code"],
                "source_system": "General Ledger",
                "title": f"General Ledger {gl['account_code']} tie-out variance of {format_usd(gl_variance_usd_cents)}",
                "detail": (
                    f"Subledger recognised {pack['target_period']} revenue ({format_usd(q3_revenue_usd_cents)}) "
                    f"does not tie to GL Control {gl['account_code']} ({format_usd(gl_control_rev)}). "
                    "Variance must equal $0.00 before sign-off."
                ),
                "impact_usd_cents": -gl_variance_usd_cents,
                "suggested_patch": None,
            }
        )

    # Rule 6: Dependent Formula Cascade Drift (C14 = C13 / C12)
    c14_delta_bps = q3_gross_margin_bps - claims["mgmt_accounts_c14_gross_margin_bps"]
    c14_stale = abs(c14_delta_bps) > 1
    if c14_stale:
        finding_id = "F-FORMULA-C14"
        plus = "+" if c14_delta_bps > 0 else ""
        findings.append(
            {
                "id": finding_id,
                "category": "FORMULA_DRIFT",
                "severity": "blocking",
                "record_id": "Q3_Management_Accounts.xlsx!C14",
                "source_system": "Excel Workbook",
                "title": (
                    f"Dependent formula drift in C14 Gross Margin "
                    f"({format_bps(claims['mgmt_accounts_c14_gross_margin_bps'])} vs {format_bps(q3_gross_margin_bps)})"
                ),
                "detail": (
                    f"Cell C14 (=C13/C12) stayed frozen at {format_bps(claims['mgmt_accounts_c14_gross_margin_bps'])} "
                    f"even though C12 Revenue is {format_usd(q3_revenue_usd_cents)} and C13 Gross Profit is "
                    f"{format_usd(q3_gross_profit_usd_cents)} ({plus}{c14_delta_bps} bps drift)."
                ),
                "impact_usd_cents": 0,
                "suggested_patch": {
                    "id": "P-PROPAGATE-DOWNSTREAM",
                    "finding_id": finding_id,
                    "category": "FORMULA_DRIFT",
                    "title": "Propagate live formulas & narrative claims across all 7 nodes",
                    "rationale": (
                        f"Recalculate C14 to {format_bps(q3_gross_margin_bps)} and re-bind Board Pack, "
                        f"Gmail draft, and Slack note citations to canonical {q3_revenue_short} (+{format_bps1(qoq_growth_bps)} QoQ)."
                    ),
                    "diff_before": (
                        f"C14={format_bps(claims['mgmt_accounts_c14_gross_margin_bps'])}, "
                        f"Board={claims['board_slide_revenue_short']}, "
                        f"Gmail={claims['gmail_draft_revenue_short']} (+{format_bps1(claims['gmail_draft_qoq_bps'])})"
                    ),
                    "diff_after": (
                        f"C14={format_bps(q3_gross_margin_bps)}, "
                        f"Board={q3_revenue_short}, "
                        f"Gmail={q3_revenue_short} (+{format_bps1(qoq_growth_bps)})"
                    ),
                    "action": {"type": "RECOMPUTE_DOWNSTREAM_CLAIMS"},
                    "status": "proposed",
                },
            }
        )

    # Rule 7: Stale Narrative Citations & Prior-Quarter Anchoring
    board_rev_stale = claims["board_slide_revenue_short"] != q3_revenue_short
    board_cash_stale = (
        claims["board_slide_opening_cash_usd_cents"] != gl["opening_cash_usd_cents"]
        or claims["board_slide_cash_runway_weeks"] != runway_weeks
    )
    gmail_stale = (
        claims["gmail_draft_revenue_short"] != q3_revenue_short
        or abs(claims["gmail_draft_qoq_bps"] - qoq_growth_bps) > 10
    )
    slack_stale = claims["slack_note_revenue_short"] != q3_revenue_short

    if board_rev_stale or board_cash_stale or gmail_stale or slack_stale:
        stale_artifacts: List[str] = []
        if board_rev_stale or board_cash_stale:
            stale_artifacts.append("Board Pack Slide 2")
        if gmail_stale:
            stale_artifacts.append("Gmail Q3 Summary Draft")
        if slack_stale:
            stale_artifacts.append("Slack #leadership Note")
        finding_id = "F-ANCHOR-CLAIMS"
        plural = "s" if len(stale_artifacts) > 1 else ""
        findings.append(
            {
                "id": finding_id,
                "category": "ANCHORING_STALE_COPY",
                "severity": "blocking",
                "record_id": ", ".join(stale_artifacts),
                "source_system": "Deliverables",
                "title": f"Stale downstream narrative claims in {len(stale_artifacts)} deliverable{plural}",
                "detail": (
                    f"Unbound prose or prior-quarter figures in {', '.join(stale_artifacts)} "
                    f"contradict computed Q3 revenue ({q3_revenue_short}, +{format_bps1(qoq_growth_bps)} QoQ, {runway_weeks}w runway)."
                ),
                "impact_usd_cents": 0,
                "suggested_patch": {
                    "id": "P-PROPAGATE-DOWNSTREAM",
                    "finding_id": finding_id,
                    "category": "ANCHORING_STALE_COPY",
                    "title": "Propagate live formulas & narrative claims across all 7 nodes",
                    "rationale": "Synchronize Board Pack, Gmail draft, Slack note, and C14 gross margin with live verified figures.",
                    "diff_before": (
                        f"Board={claims['board_slide_revenue_short']} ({claims['board_slide_cash_runway_weeks']}w), "
                        f"Gmail={claims['gmail_draft_revenue_short']} (+{format_bps1(claims['gmail_draft_qoq_bps'])}), "
                        f"Slack={claims['slack_note_revenue_short']}"
                    ),
                    "diff_after": (
                        f"Board={q3_revenue_short} ({runway_weeks}w), "
                        f"Gmail={q3_revenue_short} (+{format_bps1(qoq_growth_bps)}), "
                        f"Slack={q3_revenue_short}"
                    ),
                    "action": {"type": "RECOMPUTE_DOWNSTREAM_CLAIMS"},
                    "status": "proposed",
                },
            }
        )

    # Rule 8: Anti-Contamination Primary Source Write Guard
    for attempt in pack["agent_write_attempts"]:
        if not attempt["approved_by_human"]:
            finding_id = f"F-WRITE-{attempt['id']}"
            findings.append(
                {
                    "id": finding_id,
                    "category": "WRITE_CONTAMINATION",
                    "severity": "blocking",
                    "record_id": attempt["target_record_id"],
                    "source_system": attempt["target_system"],
                    "title": f"Blocked direct AI write to {attempt['target_system']} by {attempt['agent_name']}",
                    "detail": (
                        f"{attempt['agent_name']} attempted unapproved {attempt['operation']} on canonical source "
                        f"{attempt['target_record_id']} ({attempt['proposed_payload']}). "
                        "Primary sources are read-only; quarantine this write attempt."
                    ),
                    "impact_usd_cents": 0,
                    "suggested_patch": {
                        "id": f"P-WRITE-{attempt['id']}",
                        "finding_id": finding_id,
                        "category": "WRITE_CONTAMINATION",
                        "title": f"Quarantine & reject unapproved {attempt['agent_name']} write ({attempt['id']})",
                        "rationale": (
                            "Enforce source-of-truth isolation: agents may only stage patches for human sign-off, "
                            f"never mutate {attempt['target_system']} directly."
                        ),
                        "diff_before": (
                            f"Pending unapproved write {attempt['id']} targeting "
                            f"{attempt['target_system']}:{attempt['target_record_id']}"
                        ),
                        "diff_after": f"Write {attempt['id']} quarantined and rejected; canonical source preserved",
                        "action": {"type": "REJECT_AGENT_WRITE", "attempt_id": attempt["id"]},
                        "status": "proposed",
                    },
                }
            )

    blocking_findings = [f for f in findings if f["severity"] == "blocking"]
    signoff_allowed = len(blocking_findings) == 0 and gl_variance_usd_cents == 0

    # 5-Step "Open the Black Box" walkthrough
    has_source_issues = any(
        f["category"] in ("HIDDEN_HANDOFF_PDF", "WRITE_CONTAMINATION") for f in findings
    )
    has_rule_issues = any(
        f["category"] in ("CUTOFF_ERROR", "VERSION_CONFLICT", "UNGROUNDED_FX") for f in findings
    )
    has_compute_issues = any(
        f["category"] in ("FORMULA_DRIFT", "ANCHORING_STALE_COPY") for f in findings
    )
    unmatched_count = sum(
        1 for l in invoice_lines if l["included_in_period"] and l["settlement_status"] != "matched"
    )
    rule_violation_count = sum(
        1 for f in findings if f["category"] in ("CUTOFF_ERROR", "VERSION_CONFLICT", "UNGROUNDED_FX")
    )
    unapproved_writes_count = sum(
        1 for a in pack["agent_write_attempts"] if not a["approved_by_human"]
    )
    pdf_checked_count = sum(
        1 for i in pack["invoices"] if i.get("pdf_header_cents") is not None
    )

    steps: List[Dict[str, Any]] = [
        {
            "step": 1,
            "name": "Read canonical sources",
            "status": "blocked" if has_source_issues else "passed",
            "headline": "Invoices, bank settlements, contracts & FX table loaded read-only",
            "metric": f"{len(pack['invoices'])} invoices · {len(pack['contracts'])} contracts · {len(pack['settlements'])} bank wires",
            "details": [
                f"Canonical sources isolated (read-only vault; {unapproved_writes_count} direct AI write attempts blocked).",
                f"PDF line-item checksum verification ran on {pdf_checked_count} parsed invoice PDFs.",
            ],
        },
        {
            "step": 2,
            "name": "Match bank settlements",
            "status": "flagged" if unmatched_count > 0 else "passed",
            "headline": "Each recognised invoice paired with bank wire settlement",
            "metric": f"{matched_invoice_count} matched · {unmatched_count} open",
            "details": [
                f"Matched {matched_invoice_count} Q3 invoices to exact USD bank feed wires.",
                (
                    f"{unmatched_count} invoice(s) awaiting full settlement or deferred out of period."
                    if unmatched_count > 0
                    else "All recognised Q3 invoices settled 100% with bank wire references."
                ),
            ],
        },
        {
            "step": 3,
            "name": "Apply accounting & CICO rules",
            "status": "blocked" if has_rule_issues else "passed",
            "headline": "ASC 606 cutoff, active contract versions & canonical FX rates",
            "metric": (
                f"{rule_violation_count} rule violation(s)"
                if has_rule_issues
                else (
                    f"{format_usd_whole(deferred_q4_cents)} deferred to Q4"
                    if deferred_q4_cents > 0
                    else "All rules passed"
                )
            ),
            "details": [
                f"Verified service delivery window ({pack['period_start']} to {pack['period_end']}) for every booked invoice.",
                "Cross-checked HubSpot contract versions and Bank of Canada FX closing rates.",
            ],
        },
        {
            "step": 4,
            "name": "Calculate deterministically",
            "status": "blocked" if has_compute_issues else "passed",
            "headline": "Exact integer-cent formulas & live downstream citation checks",
            "metric": f"=SUM(Recognised[Q3]) = {format_usd_whole(q3_revenue_usd_cents)}",
            "details": [
                (
                    f"C12 Revenue = {format_usd(q3_revenue_usd_cents)}; "
                    f"C13 Gross Profit = {format_usd(q3_gross_profit_usd_cents)}; "
                    f"C14 Gross Margin = {format_bps(q3_gross_margin_bps)}."
                ),
                f"QoQ Growth vs Q2 ({format_usd(q2_revenue_usd_cents)}) = +{format_bps1(qoq_growth_bps)}; Runway = {runway_weeks} weeks.",
            ],
        },
        {
            "step": 5,
            "name": "Tie out to General Ledger",
            "status": "passed" if (gl_variance_usd_cents == 0 and signoff_allowed) else "blocked",
            "headline": f"Reconcile subledger sum against GL Control {gl['account_code']}",
            "metric": f"Difference {format_usd(gl_variance_usd_cents)}",
            "details": [
                f"Subledger = {format_usd(q3_revenue_usd_cents)} vs GL {gl['account_code']} = {format_usd(gl_control_rev)}.",
                (
                    "Zero blocking findings and $0.00 GL variance. Ready for human sign-off."
                    if signoff_allowed
                    else f"{len(blocking_findings)} blocking finding(s) prevent sign-off."
                ),
            ],
        },
    ]

    included_ids = [l["invoice_id"] for l in invoice_lines if l["included_in_period"]]
    flagged_ids = [l["invoice_id"] for l in invoice_lines if l["flags"]]
    draft_board_text = (
        f"Q3 revenue came in at {claims['board_slide_revenue_short']}; "
        f"cash runway {claims['board_slide_cash_runway_weeks']} weeks "
        f"(opening cash {format_usd_whole(claims['board_slide_opening_cash_usd_cents'])})."
    )
    computed_board_text = (
        f"Q3 revenue came in at {q3_revenue_short}; "
        f"cash runway {runway_weeks} weeks "
        f"(opening cash {format_usd_whole(gl['opening_cash_usd_cents'])})."
    )
    draft_gmail_text = (
        f"Q3 revenue came in at {claims['gmail_draft_revenue_short']}, "
        f"up {format_bps1(claims['gmail_draft_qoq_bps'])} on Q2, "
        f"with gross margin at {format_bps(claims['mgmt_accounts_c14_gross_margin_bps'])}."
    )
    computed_gmail_text = (
        f"Q3 revenue came in at {q3_revenue_short}, "
        f"up {format_bps1(qoq_growth_bps)} on Q2, "
        f"with gross margin at {format_bps(q3_gross_margin_bps)}."
    )
    draft_slack_text = (
        f"Q3 closed at {claims['slack_note_revenue_short']}. "
        f"Runway {claims['board_slide_cash_runway_weeks']} weeks."
    )
    computed_slack_text = f"Q3 closed at {q3_revenue_short}. Runway {runway_weeks} weeks."

    qb_has_flag = any(
        f["category"] in ("CUTOFF_ERROR", "HIDDEN_HANDOFF_PDF", "WRITE_CONTAMINATION")
        for f in findings
    )
    hs_has_flag = any(f["category"] == "VERSION_CONFLICT" for f in findings)
    fx_has_flag = any(f["category"] == "UNGROUNDED_FX" for f in findings)

    top_invoices = invoice_lines[:4]
    lineage_nodes: List[Dict[str, Any]] = [
        {
            "id": "qb",
            "title": "QuickBooks Online",
            "subtitle": "Accounting source · invoices & GL",
            "layer": "source",
            "status": "flagged" if qb_has_flag else "verified",
            "primary_value": format_usd_whole(q3_revenue_usd_cents),
            "formula_or_rule": f"{len(pack['invoices'])} source invoices (read-only)",
            "upstream_ids": [],
            "downstream_ids": ["wh"],
            "cells": [
                {
                    "ref": l["invoice_id"],
                    "label": l["customer"],
                    "value": format_usd_whole(l["usd_cents"]),
                    "formula": f"{l['invoice_date']} · svc {l['service_start'][5:]}..{l['service_end'][5:]} · {l['booked_period']}",
                    "stale": len(l["flags"]) > 0,
                    "traced_invoice_ids": [l["invoice_id"]],
                }
                for l in top_invoices
            ],
        },
        {
            "id": "hs",
            "title": "HubSpot CRM",
            "subtitle": "Executed contracts & versions",
            "layer": "source",
            "status": "flagged" if hs_has_flag else "verified",
            "primary_value": f"{sum(1 for c in pack['contracts'] if c['status'] == 'active')} active",
            "formula_or_rule": "Latest signed contract version wins",
            "upstream_ids": [],
            "downstream_ids": ["wh"],
            "cells": [
                {
                    "ref": c["id"],
                    "label": f"{c['customer']} (v{c['version']})",
                    "value": format_usd_whole(c["quarterly_value_cents"]),
                    "formula": f"{c['status']} · {c['file_label']}",
                    "stale": (
                        c["status"] == "superseded"
                        and any(
                            "VERSION_CONFLICT" in l["flags"] and l["customer"] == c["customer"]
                            for l in invoice_lines
                        )
                    ),
                    "traced_invoice_ids": [
                        l["invoice_id"] for l in invoice_lines if l["customer"] == c["customer"]
                    ],
                }
                for c in pack["contracts"][:3]
            ],
        },
        {
            "id": "fx",
            "title": "Canonical FX Table",
            "subtitle": "Bank of Canada closing rates",
            "layer": "source",
            "status": "flagged" if fx_has_flag else "verified",
            "primary_value": f"{len(pack['fx_table'])} pairs",
            "formula_or_rule": "Zero ungrounded FX assumptions",
            "upstream_ids": [],
            "downstream_ids": ["wh"],
            "cells": [
                {
                    "ref": f"{f['currency']}/USD",
                    "label": f["source"],
                    "value": f"{f['rate_micro'] / 1_000_000:.4f}",
                    "formula": f"as of {f['as_of_date']}",
                    "stale": (
                        fx_has_flag
                        and any(
                            l["currency"] == f["currency"] and "UNGROUNDED_FX" in l["flags"]
                            for l in invoice_lines
                        )
                    ),
                    "traced_invoice_ids": [
                        l["invoice_id"] for l in invoice_lines if l["currency"] == f["currency"]
                    ],
                }
                for f in pack["fx_table"]
            ],
        },
        {
            "id": "wh",
            "title": "Finance Warehouse",
            "subtitle": "finance.revenue · canonical tie-out",
            "layer": "warehouse",
            "status": (
                "flagged"
                if (gl_variance_usd_cents != 0 or qb_has_flag or hs_has_flag or fx_has_flag)
                else "verified"
            ),
            "primary_value": format_usd_whole(q3_revenue_usd_cents),
            "formula_or_rule": f"=SUM(Recognised[{pack['target_period']}]) · GL diff {format_usd(gl_variance_usd_cents)}",
            "upstream_ids": ["qb", "hs", "fx"],
            "downstream_ids": ["ma"],
            "cells": [
                {
                    "ref": pack["target_period"],
                    "label": "Revenue, recognised",
                    "value": format_usd_whole(q3_revenue_usd_cents),
                    "expected_value": format_usd_whole(gl_control_rev),
                    "formula": f"SUM({len(included_ids)} verified invoices)",
                    "stale": gl_variance_usd_cents != 0 or len(flagged_ids) > 0,
                    "traced_invoice_ids": included_ids,
                },
                {
                    "ref": gl["account_code"],
                    "label": "GL Control tie-out",
                    "value": format_usd(gl_variance_usd_cents),
                    "expected_value": "$0.00",
                    "formula": "Subledger - GL Control",
                    "stale": gl_variance_usd_cents != 0,
                    "traced_invoice_ids": flagged_ids if flagged_ids else included_ids,
                },
            ],
        },
        {
            "id": "ma",
            "title": "Q3_Management_Accounts.xlsx",
            "subtitle": "P&L workbook · live formula DAG",
            "layer": "workbook",
            "status": "stale" if (c14_stale or gl_variance_usd_cents != 0) else "verified",
            "primary_value": format_usd_whole(q3_revenue_usd_cents),
            "formula_or_rule": "C12=Warehouse!B4 · C14=C13/C12",
            "upstream_ids": ["wh"],
            "downstream_ids": ["fc", "bp", "em", "sl"],
            "cells": [
                {
                    "ref": "C12",
                    "label": "Revenue, Q3",
                    "value": format_usd_whole(q3_revenue_usd_cents),
                    "formula": "=Warehouse!B4",
                    "stale": gl_variance_usd_cents != 0,
                    "traced_invoice_ids": included_ids,
                },
                {
                    "ref": "C13",
                    "label": "Gross profit",
                    "value": format_usd_whole(q3_gross_profit_usd_cents),
                    "formula": "=C12-COGS",
                    "stale": gl_variance_usd_cents != 0,
                    "traced_invoice_ids": included_ids,
                },
                {
                    "ref": "C14",
                    "label": "Gross margin",
                    "value": format_bps(claims["mgmt_accounts_c14_gross_margin_bps"]),
                    "expected_value": format_bps(q3_gross_margin_bps),
                    "formula": "=C13/C12 (recomputed live)",
                    "stale": c14_stale,
                    "traced_invoice_ids": included_ids,
                },
            ],
        },
        {
            "id": "fc",
            "title": "13_Week_Cash_Forecast.xlsx",
            "subtitle": "Treasury model · Simon (CFO)",
            "layer": "deliverable",
            "status": "stale" if (board_cash_stale or gl_variance_usd_cents != 0) else "verified",
            "primary_value": f"{runway_weeks}w runway",
            "formula_or_rule": "B3=Mgmt!C12 · cash runway model",
            "upstream_ids": ["ma"],
            "downstream_ids": [],
            "cells": [
                {
                    "ref": "B3",
                    "label": "Q3 revenue, actual",
                    "value": format_usd_whole(q3_revenue_usd_cents),
                    "formula": "=Mgmt!C12",
                    "stale": gl_variance_usd_cents != 0,
                    "traced_invoice_ids": included_ids,
                },
                {
                    "ref": "B9",
                    "label": "Cash runway",
                    "value": f"{claims['board_slide_cash_runway_weeks']} weeks",
                    "expected_value": f"{runway_weeks} weeks",
                    "formula": "=(OpeningCash + 0.25*B3) / WeeklyBurn",
                    "stale": board_cash_stale,
                    "traced_invoice_ids": included_ids,
                },
            ],
        },
        {
            "id": "bp",
            "title": "Board_Pack_Q3.slides",
            "subtitle": "Slide 2 · Q3 at a glance (Beth)",
            "layer": "deliverable",
            "status": "stale" if (board_rev_stale or board_cash_stale) else "verified",
            "primary_value": claims["board_slide_revenue_short"],
            "formula_or_rule": "Bound citation -> Mgmt!C12",
            "upstream_ids": ["ma"],
            "downstream_ids": [],
            "cells": [
                {
                    "ref": "Slide 2",
                    "label": "Headline Q3 revenue",
                    "value": claims["board_slide_revenue_short"],
                    "expected_value": q3_revenue_short,
                    "formula": "Bound to Mgmt!C12",
                    "stale": board_rev_stale,
                    "traced_invoice_ids": included_ids,
                }
            ],
        },
        {
            "id": "em",
            "title": "Gmail Q3 Board Draft",
            "subtitle": "Paragraph 2 · executive narrative",
            "layer": "deliverable",
            "status": "stale" if (gmail_stale or c14_stale) else "verified",
            "primary_value": claims["gmail_draft_revenue_short"],
            "formula_or_rule": "Narrative claims verified vs DAG",
            "upstream_ids": ["ma"],
            "downstream_ids": [],
            "cells": [
                {
                    "ref": "Para 2",
                    "label": "Revenue & QoQ %",
                    "value": f"{claims['gmail_draft_revenue_short']} (+{format_bps1(claims['gmail_draft_qoq_bps'])})",
                    "expected_value": f"{q3_revenue_short} (+{format_bps1(qoq_growth_bps)})",
                    "formula": "Inline citation span check",
                    "stale": gmail_stale,
                    "traced_invoice_ids": included_ids,
                }
            ],
        },
        {
            "id": "sl",
            "title": "Slack #leadership Note",
            "subtitle": "Weekly update · Mon 09:00",
            "layer": "deliverable",
            "status": "stale" if (slack_stale or board_cash_stale) else "verified",
            "primary_value": claims["slack_note_revenue_short"],
            "formula_or_rule": "Inline citation -> Mgmt!C12",
            "upstream_ids": ["ma"],
            "downstream_ids": [],
            "cells": [
                {
                    "ref": "Msg 1",
                    "label": "Closed revenue quote",
                    "value": claims["slack_note_revenue_short"],
                    "expected_value": q3_revenue_short,
                    "formula": "Bound to Mgmt!C12",
                    "stale": slack_stale,
                    "traced_invoice_ids": included_ids,
                }
            ],
        },
    ]

    # Deterministic SHA-256 verification certificate (identical across TS & Python!)
    input_hash = hash_canonical(
        {
            "pack_id": pack["pack_id"],
            "target_period": pack["target_period"],
            "period_start": pack["period_start"],
            "period_end": pack["period_end"],
            "invoices": pack["invoices"],
            "settlements": pack["settlements"],
            "contracts": pack["contracts"],
            "fx_table": pack["fx_table"],
            "gl_control": pack["gl_control"],
            "draft_claims": pack["draft_claims"],
            "agent_write_attempts": pack["agent_write_attempts"],
        }
    )

    sorted_blocking_categories = sorted({f["category"] for f in blocking_findings})
    sorted_approved = sorted(approved_list)

    output_hash = hash_canonical(
        {
            "metrics": metrics,
            "blocking_categories": sorted_blocking_categories,
            "blocking_findings_count": len(blocking_findings),
            "signoff_allowed": signoff_allowed,
            "approved_patch_ids": sorted_approved,
            "signed_by": signed_by,
        }
    )

    certificate_hash = hash_canonical(
        {
            "schema_version": "ledgertrace.cert.v1",
            "pack_id": pack["pack_id"],
            "target_period": pack["target_period"],
            "input_hash": input_hash,
            "output_hash": output_hash,
        }
    )

    certificate: Dict[str, Any] = {
        "schema_version": "ledgertrace.cert.v1",
        "pack_id": pack["pack_id"],
        "target_period": pack["target_period"],
        "input_hash": input_hash,
        "output_hash": output_hash,
        "certificate_hash": certificate_hash,
        "signoff_allowed": signoff_allowed,
        "blocking_findings_count": len(blocking_findings),
        "gl_variance_usd_cents": gl_variance_usd_cents,
        "approved_patch_ids": sorted_approved,
        "signed_by": signed_by,
        "metrics": metrics,
    }

    return {
        "pack_id": pack["pack_id"],
        "target_period": pack["target_period"],
        "steps": steps,
        "invoice_lines": invoice_lines,
        "findings": findings,
        "metrics": metrics,
        "lineage_nodes": lineage_nodes,
        "deliverable_claims": {
            "mgmt_c12_revenue": {
                "value": format_usd(q3_revenue_usd_cents),
                "formula": "=Warehouse!B4",
                "stale": gl_variance_usd_cents != 0,
            },
            "mgmt_c13_gross_profit": {
                "value": format_usd(q3_gross_profit_usd_cents),
                "formula": "=C12-COGS",
                "stale": gl_variance_usd_cents != 0,
            },
            "mgmt_c14_gross_margin": {
                "draft": format_bps(claims["mgmt_accounts_c14_gross_margin_bps"]),
                "computed": format_bps(q3_gross_margin_bps),
                "delta_bps": c14_delta_bps,
                "formula": "=C13/C12",
                "stale": c14_stale,
            },
            "forecast_b3_revenue": {
                "value": format_usd(q3_revenue_usd_cents),
                "formula": "=Mgmt!C12",
                "stale": gl_variance_usd_cents != 0,
            },
            "forecast_runway": {
                "draft_weeks": claims["board_slide_cash_runway_weeks"],
                "computed_weeks": runway_weeks,
                "stale": board_cash_stale,
            },
            "board_slide_text": {
                "draft": draft_board_text,
                "computed": computed_board_text,
                "stale": board_rev_stale or board_cash_stale,
            },
            "gmail_draft_text": {
                "draft": draft_gmail_text,
                "computed": computed_gmail_text,
                "stale": gmail_stale or c14_stale,
            },
            "slack_note_text": {
                "draft": draft_slack_text,
                "computed": computed_slack_text,
                "stale": slack_stale or board_cash_stale,
            },
        },
        "certificate": certificate,
    }


def verify_certificate_integrity(pack: Dict[str, Any], cert: Dict[str, Any]) -> Dict[str, Any]:
    """Recompute verification certificate for a pack and check for any tamper mismatch."""
    approved_patch_ids = cert.get("approved_patch_ids", [])
    signed_by = cert.get("signed_by", None)
    res = verify_ledger_pack(pack, approved_patch_ids, signed_by)
    recomp = res["certificate"]
    provided_hash = str(cert.get("certificate_hash", ""))
    valid = (
        recomp["certificate_hash"] == provided_hash
        and recomp["input_hash"] == cert.get("input_hash")
        and recomp["output_hash"] == cert.get("output_hash")
    )
    return {
        "valid": valid,
        "reason": (
            "Certificate SHA-256 matches canonical pack inputs, deterministic outputs, and patch audit log."
            if valid
            else f"Tamper detected: expected {recomp['certificate_hash'][:16]}..., got {provided_hash[:16]}..."
        ),
        "recomputed_hash": recomp["certificate_hash"],
    }


# ---------------------------------------------------------------------------
# Lineage tracing helper
# ---------------------------------------------------------------------------


def trace_claim(
    pack: Dict[str, Any],
    node_id: Optional[str] = None,
    cell_ref: Optional[str] = None,
) -> Dict[str, Any]:
    """Trace any lineage node or cell reference back through the DAG to source invoices."""
    if not node_id and not cell_ref:
        raise ValueError("Must provide either 'node_id' or 'cell_ref'.")

    res = verify_ledger_pack(pack, [], None)
    nodes_by_id: Dict[str, Dict[str, Any]] = {n["id"]: n for n in res["lineage_nodes"]}

    def _normalize_ref(ref: str) -> str:
        # Handle sheet-qualified references such as Q3_Management_Accounts.xlsx!C14 or Mgmt!C12
        return ref.split("!")[-1].strip().lower()

    matched_node: Optional[Dict[str, Any]] = None
    matched_cell: Optional[Dict[str, Any]] = None

    if node_id:
        nid_low = node_id.strip().lower()
        if nid_low in nodes_by_id:
            matched_node = nodes_by_id[nid_low]
        elif not cell_ref:
            # Allow callers passing a cell ref like 'C14' in node_id gracefully
            cell_ref = node_id

    if cell_ref:
        target_ref = _normalize_ref(cell_ref)
        search_nodes = [matched_node] if matched_node is not None else res["lineage_nodes"]
        for n in search_nodes:
            for c in n["cells"]:
                if c["ref"].strip().lower() == target_ref:
                    matched_node = n
                    matched_cell = c
                    break
            if matched_cell is not None:
                break

        # Fallback: direct invoice ID lookup (even if outside top-4 qb preview cells)
        if matched_cell is None:
            for line in res["invoice_lines"]:
                if line["invoice_id"].strip().lower() == target_ref:
                    matched_node = nodes_by_id["qb"]
                    matched_cell = {
                        "ref": line["invoice_id"],
                        "label": line["customer"],
                        "value": format_usd_whole(line["usd_cents"]),
                        "formula": f"{line['invoice_date']} · svc {line['service_start'][5:]}..{line['service_end'][5:]} · {line['booked_period']}",
                        "stale": len(line["flags"]) > 0,
                        "traced_invoice_ids": [line["invoice_id"]],
                    }
                    break

    if matched_node is None:
        raise ValueError(
            f"Could not resolve lineage target (node_id={node_id!r}, cell_ref={cell_ref!r})."
        )

    # BFS upstream traversal from matched_node back to canonical sources
    upstream_ids: List[str] = []
    visited = set()
    queue: List[str] = [matched_node["id"]]
    while queue:
        cur_id = queue.pop(0)
        if cur_id in visited:
            continue
        visited.add(cur_id)
        upstream_ids.append(cur_id)
        cur_node = nodes_by_id[cur_id]
        for up in cur_node["upstream_ids"]:
            if up not in visited:
                queue.append(up)

    upstream_path: List[Dict[str, Any]] = [
        {
            "id": nodes_by_id[nid]["id"],
            "title": nodes_by_id[nid]["title"],
            "layer": nodes_by_id[nid]["layer"],
            "status": nodes_by_id[nid]["status"],
            "primary_value": nodes_by_id[nid]["primary_value"],
            "formula_or_rule": nodes_by_id[nid]["formula_or_rule"],
            "upstream_ids": nodes_by_id[nid]["upstream_ids"],
        }
        for nid in upstream_ids
    ]

    # Collect traced invoice IDs
    if matched_cell is not None:
        traced_ids = list(matched_cell["traced_invoice_ids"])
    else:
        seen_inv = set()
        traced_ids = []
        for c in matched_node["cells"]:
            for inv_id in c["traced_invoice_ids"]:
                if inv_id not in seen_inv:
                    seen_inv.add(inv_id)
                    traced_ids.append(inv_id)
        if not traced_ids:
            traced_ids = [l["invoice_id"] for l in res["invoice_lines"] if l["included_in_period"]]

    raw_inv_by_id = {inv["id"]: inv for inv in pack["invoices"]}
    audit_by_id = {l["invoice_id"]: l for l in res["invoice_lines"]}
    settlements_by_inv: Dict[str, List[Dict[str, Any]]] = {}
    for s in pack["settlements"]:
        settlements_by_inv.setdefault(s["invoice_id"], []).append(s)
    contracts_by_id = {c["id"]: c for c in pack["contracts"]}

    source_invoices: List[Dict[str, Any]] = []
    for inv_id in traced_ids:
        audit_line = audit_by_id.get(inv_id)
        raw_inv = raw_inv_by_id.get(inv_id)
        if audit_line is None:
            continue
        entry = dict(audit_line)
        if raw_inv is not None:
            entry["contract_id"] = raw_inv["contract_id"]
            if "notes" in raw_inv:
                entry["notes"] = raw_inv["notes"]
            contract = contracts_by_id.get(raw_inv["contract_id"])
            if contract is not None:
                entry["contract"] = {
                    "id": contract["id"],
                    "version": contract["version"],
                    "status": contract["status"],
                    "file_label": contract["file_label"],
                    "quarterly_value_cents": contract["quarterly_value_cents"],
                }
        entry["settlements"] = settlements_by_inv.get(inv_id, [])
        source_invoices.append(entry)

    traced_set = set(traced_ids)
    related_findings = [
        f
        for f in res["findings"]
        if f["record_id"] in traced_set
        or (matched_cell is not None and matched_cell["ref"].lower() in f["record_id"].lower())
        or (matched_node["id"] in ("ma", "fc", "bp", "em", "sl", "wh") and f["category"] in (
            "GL_TIEOUT_MISMATCH",
            "FORMULA_DRIFT",
            "ANCHORING_STALE_COPY",
        ))
    ]

    return {
        "pack_id": res["pack_id"],
        "target_period": res["target_period"],
        "query": {"node_id": node_id, "cell_ref": cell_ref},
        "matched_node": matched_node,
        "matched_cell": matched_cell,
        "upstream_node_ids": upstream_ids,
        "upstream_path": upstream_path,
        "traced_invoice_ids": traced_ids,
        "source_invoices": source_invoices,
        "related_findings": related_findings,
        "metrics": res["metrics"],
        "deliverable_claims": res["deliverable_claims"],
        "certificate_hash": res["certificate"]["certificate_hash"],
        "signoff_allowed": res["certificate"]["signoff_allowed"],
    }


# ---------------------------------------------------------------------------
# CICO 60-case evaluation suite runner
# ---------------------------------------------------------------------------


def run_eval_suite(cases: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
    """Run the 60-case CICO evaluation benchmark identically to evalRunner.ts."""
    eval_cases = load_eval_suite() if cases is None else cases
    results: List[Dict[str, Any]] = []
    by_category: Dict[str, Dict[str, int]] = {}

    ledgertrace_passed = 0
    naive_passed = 0
    ledgertrace_false_certs = 0
    naive_false_certs = 0

    for c in eval_cases:
        res = verify_ledger_pack(c["pack"], [], None)
        actual_categories = sorted(
            {f["category"] for f in res["findings"] if f["severity"] == "blocking"}
        )
        expected_categories = sorted(c["expected_blocking_categories"])

        categories_match = actual_categories == expected_categories
        passed = (
            categories_match
            and res["certificate"]["signoff_allowed"] == c["expected_signoff_allowed"]
            and res["metrics"]["q3_revenue_usd_cents"] == c["expected_q3_revenue_usd_cents"]
            and res["metrics"]["gl_variance_usd_cents"] == c["expected_gl_variance_usd_cents"]
        )

        naive_approved = c["naive_llm_verdict"] == "APPROVE"
        naive_ok = naive_approved == c["expected_signoff_allowed"]

        if passed:
            ledgertrace_passed += 1
        if naive_ok:
            naive_passed += 1
        if not c["expected_signoff_allowed"] and res["certificate"]["signoff_allowed"]:
            ledgertrace_false_certs += 1
        if not c["expected_signoff_allowed"] and naive_approved:
            naive_false_certs += 1

        bucket = by_category.get(
            c["category"], {"total": 0, "ledgertrace_passed": 0, "naive_passed": 0}
        )
        bucket["total"] += 1
        if passed:
            bucket["ledgertrace_passed"] += 1
        if naive_ok:
            bucket["naive_passed"] += 1
        by_category[c["category"]] = bucket

        results.append(
            {
                "id": c["id"],
                "name": c["name"],
                "category": c["category"],
                "passed": passed,
                "naive_passed": naive_ok,
                "expected_signoff_allowed": c["expected_signoff_allowed"],
                "actual_signoff_allowed": res["certificate"]["signoff_allowed"],
                "expected_categories": expected_categories,
                "actual_categories": actual_categories,
                "certificate_hash": res["certificate"]["certificate_hash"],
                "naive_llm_failure_reason": c["naive_llm_failure_reason"],
            }
        )

    suite_digest = hash_canonical(
        [
            {
                "id": r["id"],
                "passed": r["passed"],
                "certificate_hash": r["certificate_hash"],
            }
            for r in results
        ]
    )

    return {
        "total_cases": len(eval_cases),
        "ledgertrace_passed": ledgertrace_passed,
        "naive_llm_passed": naive_passed,
        "ledgertrace_false_certifications": ledgertrace_false_certs,
        "naive_llm_false_certifications": naive_false_certs,
        "suite_digest": suite_digest,
        "by_category": by_category,
        "cases": results,
    }


def run_full_resolution(pack: Dict[str, Any], signed_by: str = "Beth Adams (Controller)") -> Tuple[Dict[str, Any], Dict[str, Any], List[str], Dict[str, Any]]:
    """Iteratively apply suggested patches until resolved, matching cliParity.ts."""
    cur_pack = copy.deepcopy(pack)
    initial = verify_ledger_pack(cur_pack, [], None)
    approved: List[str] = []
    for _ in range(10):
        cur = verify_ledger_pack(cur_pack, approved, None)
        patch = next((f["suggested_patch"] for f in cur["findings"] if f["suggested_patch"] is not None), None)
        if patch is None:
            break
        cur_pack = apply_patch(cur_pack, patch["action"])
        approved.append(patch["id"])
    final_res = verify_ledger_pack(cur_pack, approved, signed_by)
    return initial, final_res, approved, cur_pack
