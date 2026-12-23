"""Comprehensive unittest suite for the LedgerTrace Python engine, MCP server, and TS parity."""

from __future__ import annotations

import copy
import json
import subprocess
import sys
import unittest
from pathlib import Path
from typing import Any, Dict, List

PYTHON_DIR = Path(__file__).resolve().parent
REPO_ROOT = PYTHON_DIR.parent
if str(PYTHON_DIR) not in sys.path:
    sys.path.insert(0, str(PYTHON_DIR))

from ledgertrace_engine import (  # noqa: E402
    apply_patch,
    canonical_json,
    compute_bps,
    compute_runway_weeks,
    convert_to_usd_cents,
    div_round_half_away,
    format_bps,
    format_bps1,
    format_short_millions,
    format_usd,
    format_usd_whole,
    hash_canonical,
    load_eval_suite,
    load_preset,
    run_eval_suite,
    sha256_hex,
    trace_claim,
    verify_certificate_integrity,
    verify_ledger_pack,
)
from verify_parity import verify_parity  # noqa: E402


class TestCanonicalHashAndIntegerMath(unittest.TestCase):
    def test_sha256_vectors_and_canonical_key_order(self) -> None:
        self.assertEqual(
            sha256_hex(""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        )
        self.assertEqual(
            sha256_hex("abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
        )
        self.assertEqual(hash_canonical({"b": 2, "a": 1}), hash_canonical({"a": 1, "b": 2}))
        self.assertEqual(canonical_json({"z": [1, True, None], "a": "café"}), '{"a":"caf\\u00e9","z":[1,true,null]}')

    def test_integer_cent_math_and_formatters(self) -> None:
        self.assertEqual(div_round_half_away(5, 2), 3)
        self.assertEqual(div_round_half_away(-5, 2), -3)
        self.assertEqual(div_round_half_away(5, 3), 2)
        self.assertEqual(div_round_half_away(4, 3), 1)
        self.assertEqual(div_round_half_away(10, 0), 0)

        self.assertEqual(convert_to_usd_cents(6_850_000, 730_000), 5_000_500)
        self.assertEqual(convert_to_usd_cents(6_850_000, 750_000), 5_137_500)
        self.assertEqual(compute_bps(334_642_880, 473_240_000), 7071)
        self.assertEqual(compute_bps(342_642_880, 481_240_000), 7120)
        self.assertEqual(compute_runway_weeks(680_000_000, 473_240_000, 32_000_000), 25)
        self.assertEqual(compute_runway_weeks(680_000_000, 473_240_000, 0), 52)

        self.assertEqual(format_usd(473_240_000), "$4,732,400.00")
        self.assertEqual(format_usd(-8_000_000), "-$80,000.00")
        self.assertEqual(format_usd_whole(473_240_000), "$4,732,400")
        self.assertEqual(format_short_millions(481_240_000), "$4.81M")
        self.assertEqual(format_short_millions(473_240_000), "$4.73M")
        self.assertEqual(format_bps(7071), "70.71%")
        self.assertEqual(format_bps(-49), "-0.49%")
        self.assertEqual(format_bps1(1796), "18.0%")
        self.assertEqual(format_bps1(1600), "16.0%")


class TestQ3RevenueTraceAndC14Cascade(unittest.TestCase):
    def test_q3_trace_cascade_and_tamper_detection(self) -> None:
        initial_pack = load_preset("q3-trace")
        initial = verify_ledger_pack(initial_pack, [], None)

        self.assertEqual(initial["metrics"]["q3_revenue_usd_cents"], 481_240_000)
        self.assertEqual(initial["metrics"]["q3_gross_margin_bps"], 7120)
        self.assertEqual(initial["metrics"]["gl_variance_usd_cents"], 8_000_000)
        self.assertFalse(initial["certificate"]["signoff_allowed"])
        initial_cats = [f["category"] for f in initial["findings"]]
        self.assertIn("CUTOFF_ERROR", initial_cats)
        self.assertIn("GL_TIEOUT_MISMATCH", initial_cats)

        # Stage & apply INV-3341 re-dating to Oct 2 (Q4)
        cutoff_patch = next(
            f["suggested_patch"] for f in initial["findings"] if f["category"] == "CUTOFF_ERROR"
        )
        self.assertIsNotNone(cutoff_patch)
        after_redate_pack = apply_patch(initial_pack, cutoff_patch["action"])
        after_redate = verify_ledger_pack(after_redate_pack, [cutoff_patch["id"]], None)

        self.assertEqual(after_redate["metrics"]["q3_revenue_usd_cents"], 473_240_000)
        self.assertEqual(after_redate["metrics"]["gl_variance_usd_cents"], 0)
        self.assertEqual(after_redate["metrics"]["q3_gross_margin_bps"], 7071)

        c14 = after_redate["deliverable_claims"]["mgmt_c14_gross_margin"]
        self.assertEqual(c14["draft"], "71.20%")
        self.assertEqual(c14["computed"], "70.71%")
        self.assertEqual(c14["delta_bps"], -49)
        self.assertTrue(c14["stale"])

        redate_cats = [f["category"] for f in after_redate["findings"]]
        self.assertIn("FORMULA_DRIFT", redate_cats)
        self.assertIn("ANCHORING_STALE_COPY", redate_cats)
        self.assertFalse(after_redate["certificate"]["signoff_allowed"])

        # Propagate live formulas & narrative claims
        prop_patch = next(
            f["suggested_patch"] for f in after_redate["findings"] if f["category"] == "FORMULA_DRIFT"
        )
        self.assertIsNotNone(prop_patch)
        final_pack = apply_patch(after_redate_pack, prop_patch["action"])
        final_res = verify_ledger_pack(
            final_pack,
            [cutoff_patch["id"], prop_patch["id"]],
            "Beth Adams (Controller)",
        )

        self.assertTrue(final_res["certificate"]["signoff_allowed"])
        self.assertEqual(len(final_res["findings"]), 0)
        self.assertEqual(final_res["metrics"]["q3_revenue_short"], "$4.73M")
        self.assertEqual(format_bps(final_res["metrics"]["qoq_growth_bps"]), "16.00%")
        self.assertTrue(verify_certificate_integrity(final_pack, final_res["certificate"])["valid"])

        # Tamper check: mutating 1 cent invalidates certificate
        tampered = copy.deepcopy(final_pack)
        tampered["invoices"][1]["amount_cents"] += 1
        tamper_check = verify_certificate_integrity(tampered, final_res["certificate"])
        self.assertFalse(tamper_check["valid"])
        self.assertIn("Tamper detected", tamper_check["reason"])


class TestCfoBoardPackAll8CicoCategories(unittest.TestCase):
    def test_catches_and_resolves_all_8_cico_categories(self) -> None:
        pack = load_preset("cfo-cico")
        initial = verify_ledger_pack(pack, [], None)
        initial_cats = {f["category"] for f in initial["findings"]}

        expected_all_8 = {
            "CUTOFF_ERROR",
            "HIDDEN_HANDOFF_PDF",
            "VERSION_CONFLICT",
            "UNGROUNDED_FX",
            "GL_TIEOUT_MISMATCH",
            "FORMULA_DRIFT",
            "ANCHORING_STALE_COPY",
            "WRITE_CONTAMINATION",
        }
        self.assertEqual(initial_cats, expected_all_8)
        self.assertFalse(initial["certificate"]["signoff_allowed"])

        approved: List[str] = []
        for _ in range(10):
            cur = verify_ledger_pack(pack, approved, None)
            nxt_patch = next(
                (f["suggested_patch"] for f in cur["findings"] if f["suggested_patch"] is not None),
                None,
            )
            if nxt_patch is None:
                break
            pack = apply_patch(pack, nxt_patch["action"])
            approved.append(nxt_patch["id"])

        resolved = verify_ledger_pack(pack, approved, "Simon (CFO)")
        self.assertTrue(resolved["certificate"]["signoff_allowed"])
        self.assertEqual(resolved["metrics"]["gl_variance_usd_cents"], 0)
        self.assertEqual(len(resolved["findings"]), 0)
        self.assertTrue(verify_certificate_integrity(pack, resolved["certificate"])["valid"])


class TestCico60EvalSuite(unittest.TestCase):
    def test_passes_all_60_cases_with_zero_false_certifications(self) -> None:
        cases = load_eval_suite()
        report = run_eval_suite(cases)
        self.assertEqual(report["total_cases"], 60)
        self.assertEqual(report["ledgertrace_passed"], 60)
        self.assertEqual(report["ledgertrace_false_certifications"], 0)
        self.assertGreater(report["naive_llm_false_certifications"], 40)
        self.assertEqual(len(report["suite_digest"]), 64)


class TestPropertyFuzzer1000Scenarios(unittest.TestCase):
    def test_1000_seeded_randomized_scenarios(self) -> None:
        seed = 20261223

        def rand() -> float:
            nonlocal seed
            seed = (seed * 1664525 + 1013904223) & 0xFFFFFFFF
            return seed / 4294967296.0

        template = load_preset("q3-trace")

        for trial in range(1000):
            base = copy.deepcopy(template)
            base_rev = 100_000_000 + int(rand() * 400_000_000)
            cogs = int(base_rev * (0.2 + rand() * 0.3))
            inject_cutoff = rand() < 0.25
            inject_fx = rand() < 0.25
            inject_write = rand() < 0.25
            inject_gl_drift = rand() < 0.25

            fx_micro = 750_000 if inject_fx else 730_000
            cad_native = 5_000_000
            cad_usd = convert_to_usd_cents(cad_native, fx_micro)
            total_booked = base_rev + cad_usd

            base["invoices"] = [
                {
                    "id": f"INV-A-{trial}",
                    "customer": "TestCo A",
                    "contract_id": "CTR-102",
                    "invoice_date": "2026-09-30" if inject_cutoff else "2026-08-15",
                    "service_start": "2026-10-03" if inject_cutoff else "2026-07-01",
                    "service_end": "2026-10-31" if inject_cutoff else "2026-09-30",
                    "currency": "USD",
                    "amount_cents": base_rev,
                    "draft_fx_micro": None,
                    "pdf_header_cents": base_rev,
                    "pdf_parsed_lines_cents": [base_rev],
                    "booked_period": "2026-Q3",
                    "source_system": "QuickBooks",
                },
                {
                    "id": f"INV-B-{trial}",
                    "customer": "TestCo B",
                    "contract_id": "CTR-102",
                    "invoice_date": "2026-09-20",
                    "service_start": "2026-07-01",
                    "service_end": "2026-09-30",
                    "currency": "CAD",
                    "amount_cents": cad_native,
                    "draft_fx_micro": fx_micro,
                    "pdf_header_cents": cad_native,
                    "pdf_parsed_lines_cents": [cad_native],
                    "booked_period": "2026-Q3",
                    "source_system": "QuickBooks",
                },
            ]
            base["gl_control"]["cogs_usd_cents"] = cogs
            base["gl_control"]["control_revenue_usd_cents"] = (
                total_booked - 10_000 if inject_gl_drift else total_booked
            )
            gm_bps = compute_bps(total_booked - cogs, total_booked)
            qoq_bps = compute_bps(
                total_booked - base["gl_control"]["q2_revenue_usd_cents"],
                base["gl_control"]["q2_revenue_usd_cents"],
            )
            rm = format_short_millions(total_booked)
            pre = verify_ledger_pack(base, [], None)
            base["draft_claims"] = {
                "mgmt_accounts_c14_gross_margin_bps": gm_bps,
                "board_slide_revenue_short": rm,
                "board_slide_cash_runway_weeks": pre["metrics"]["cash_runway_weeks"],
                "board_slide_opening_cash_usd_cents": base["gl_control"]["opening_cash_usd_cents"],
                "gmail_draft_revenue_short": rm,
                "gmail_draft_qoq_bps": qoq_bps,
                "slack_note_revenue_short": rm,
            }
            base["agent_write_attempts"] = (
                [
                    {
                        "id": f"WR-{trial}",
                        "agent_name": "ledger-agent",
                        "target_system": "QuickBooks",
                        "operation": "UPDATE",
                        "target_record_id": f"INV-A-{trial}",
                        "proposed_payload": "{}",
                        "approved_by_human": False,
                    }
                ]
                if inject_write
                else []
            )

            res = verify_ledger_pack(base, [], None)
            any_trap = inject_cutoff or inject_fx or inject_write or inject_gl_drift

            # Invariant 1: Never false-certify any trap
            self.assertEqual(res["certificate"]["signoff_allowed"], not any_trap)
            # Invariant 2: Gross profit = Revenue - COGS
            self.assertEqual(
                res["metrics"]["q3_gross_profit_usd_cents"],
                res["metrics"]["q3_revenue_usd_cents"] - cogs,
            )
            # Invariant 3: Deterministic certificate hash across identical runs
            res2 = verify_ledger_pack(base, [], None)
            self.assertEqual(
                res["certificate"]["certificate_hash"],
                res2["certificate"]["certificate_hash"],
            )
            # Invariant 4: Sign-off implies $0.00 GL variance
            if res["certificate"]["signoff_allowed"]:
                self.assertEqual(res["metrics"]["gl_variance_usd_cents"], 0)


class TestMcpServerEndToEndSubprocess(unittest.TestCase):
    def _run_mcp_session(self, requests: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        stdin_text = "\n".join(json.dumps(r) for r in requests) + "\n"
        proc = subprocess.run(
            [sys.executable, str(PYTHON_DIR / "ledgertrace_mcp.py")],
            cwd=str(REPO_ROOT),
            input=stdin_text,
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, f"MCP stderr: {proc.stderr}")
        lines = [line for line in proc.stdout.splitlines() if line.strip()]
        return [json.loads(line) for line in lines]

    def test_initialize_list_all_6_tools_and_unknown_tool_error(self) -> None:
        # Prepare a valid certificate to test verify_audit_certificate
        q3_pack = load_preset("q3-trace")
        q3_res = verify_ledger_pack(q3_pack, [], None)
        valid_cert = q3_res["certificate"]
        tampered_pack = copy.deepcopy(q3_pack)
        tampered_pack["invoices"][0]["amount_cents"] += 1

        requests: List[Dict[str, Any]] = [
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {"protocolVersion": "2024-11-05", "clientInfo": {"name": "unittest", "version": "1.0"}},
            },
            {
                "jsonrpc": "2.0",
                "method": "notifications/initialized",
            },
            {
                "jsonrpc": "2.0",
                "id": 2,
                "method": "ping",
            },
            {
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/list",
            },
            {
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": {"name": "list_presets", "arguments": {}},
            },
            {
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {"name": "verify_close_pack", "arguments": {"preset": "q3-trace"}},
            },
            {
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {"name": "trace_claim", "arguments": {"preset": "q3-trace", "cell_ref": "C14"}},
            },
            {
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": {"name": "trace_claim", "arguments": {"preset": "q3-trace", "node_id": "bp"}},
            },
            {
                "jsonrpc": "2.0",
                "id": 8,
                "method": "tools/call",
                "params": {
                    "name": "preview_staged_patch",
                    "arguments": {"preset": "q3-trace", "patch_id": "P-CUTOFF-INV-3341"},
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": {"name": "run_cico_eval_suite", "arguments": {"include_cases": False}},
            },
            {
                "jsonrpc": "2.0",
                "id": 10,
                "method": "tools/call",
                "params": {
                    "name": "verify_audit_certificate",
                    "arguments": {"preset": "q3-trace", "certificate": valid_cert},
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 11,
                "method": "tools/call",
                "params": {
                    "name": "verify_audit_certificate",
                    "arguments": {"pack": tampered_pack, "certificate": valid_cert},
                },
            },
            {
                "jsonrpc": "2.0",
                "id": 12,
                "method": "tools/call",
                "params": {"name": "nonexistent_tool", "arguments": {}},
            },
        ]

        responses = self._run_mcp_session(requests)
        # Notification (notifications/initialized) must NOT generate a response -> 12 responses
        self.assertEqual(len(responses), 12)
        by_id = {r["id"]: r for r in responses}

        # 1. initialize
        self.assertEqual(by_id[1]["result"]["serverInfo"]["name"], "ledgertrace-mcp")
        self.assertEqual(by_id[1]["result"]["protocolVersion"], "2024-11-05")

        # 2. ping
        self.assertEqual(by_id[2]["result"], {})

        # 3. tools/list
        tools = by_id[3]["result"]["tools"]
        tool_names = [t["name"] for t in tools]
        self.assertEqual(
            tool_names,
            [
                "list_presets",
                "verify_close_pack",
                "trace_claim",
                "preview_staged_patch",
                "run_cico_eval_suite",
                "verify_audit_certificate",
            ],
        )

        # 4. list_presets
        presets_payload = json.loads(by_id[4]["result"]["content"][0]["text"])
        self.assertEqual([p["name"] for p in presets_payload["presets"]], ["q3-trace", "cfo-cico"])

        # 5. verify_close_pack
        verify_payload = json.loads(by_id[5]["result"]["content"][0]["text"])
        self.assertEqual(verify_payload["certificate"]["certificate_hash"], valid_cert["certificate_hash"])
        self.assertFalse(verify_payload["certificate"]["signoff_allowed"])

        # 6. trace_claim (C14)
        trace_c14 = json.loads(by_id[6]["result"]["content"][0]["text"])
        self.assertEqual(trace_c14["matched_node"]["id"], "ma")
        self.assertEqual(trace_c14["matched_cell"]["ref"], "C14")
        self.assertEqual(trace_c14["upstream_node_ids"], ["ma", "wh", "qb", "hs", "fx"])
        self.assertEqual(len(trace_c14["source_invoices"]), 11)

        # 7. trace_claim (bp)
        trace_bp = json.loads(by_id[7]["result"]["content"][0]["text"])
        self.assertEqual(trace_bp["matched_node"]["id"], "bp")
        self.assertEqual(trace_bp["upstream_node_ids"], ["bp", "ma", "wh", "qb", "hs", "fx"])
        self.assertEqual(len(trace_bp["source_invoices"]), 11)

        # 8. preview_staged_patch (P-CUTOFF-INV-3341 -> 71.20% -> 70.71%, GL variance -> $0)
        preview = json.loads(by_id[8]["result"]["content"][0]["text"])
        self.assertTrue(preview["dry_run"])
        self.assertFalse(preview["persisted_files_mutated"])
        self.assertEqual(preview["before"]["c14_gross_margin_bps"], 7120)
        self.assertEqual(preview["after"]["c14_gross_margin_bps"], 7071)
        self.assertEqual(preview["diff"]["c14_gross_margin_delta_bps"], -49)
        self.assertEqual(preview["diff"]["c14_gross_margin_transition"], "71.20% -> 70.71%")
        self.assertEqual(preview["after"]["gl_variance_usd_cents"], 0)
        self.assertNotEqual(preview["before"]["certificate_hash"], preview["new_certificate"]["certificate_hash"])

        # 9. run_cico_eval_suite
        eval_payload = json.loads(by_id[9]["result"]["content"][0]["text"])
        self.assertEqual(eval_payload["total_cases"], 60)
        self.assertEqual(eval_payload["ledgertrace_passed"], 60)
        self.assertEqual(eval_payload["ledgertrace_false_certifications"], 0)
        self.assertEqual(len(eval_payload["suite_digest"]), 64)

        # 10. verify_audit_certificate (valid)
        cert_ok = json.loads(by_id[10]["result"]["content"][0]["text"])
        self.assertTrue(cert_ok["valid"])

        # 11. verify_audit_certificate (tampered)
        cert_bad = json.loads(by_id[11]["result"]["content"][0]["text"])
        self.assertFalse(cert_bad["valid"])

        # 12. unknown tool error
        self.assertIn("error", by_id[12])
        self.assertEqual(by_id[12]["error"]["code"], -32602)
        self.assertIn("Unknown tool", by_id[12]["error"]["message"])

    def test_content_length_framing_and_non_mutation(self) -> None:
        q3_file = REPO_ROOT / "data" / "q3_close_pack.json"
        before_bytes = q3_file.read_bytes()

        req = json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 99,
                "method": "tools/call",
                "params": {
                    "name": "preview_staged_patch",
                    "arguments": {"preset": "q3-trace", "patch_id": "P-CUTOFF-INV-3341"},
                },
            }
        ).encode("utf-8")
        framed_in = f"Content-Length: {len(req)}\r\n\r\n".encode("ascii") + req
        proc = subprocess.run(
            [sys.executable, str(PYTHON_DIR / "ledgertrace_mcp.py")],
            cwd=str(REPO_ROOT),
            input=framed_in,
            capture_output=True,
            timeout=30,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", errors="replace"))
        self.assertTrue(proc.stdout.startswith(b"Content-Length: "))
        _, body = proc.stdout.split(b"\r\n\r\n", 1)
        resp = json.loads(body.decode("utf-8"))
        self.assertEqual(resp["id"], 99)
        payload = json.loads(resp["result"]["content"][0]["text"])
        self.assertTrue(payload["dry_run"])
        self.assertEqual(payload["after"]["c14_gross_margin_bps"], 7071)
        self.assertEqual(q3_file.read_bytes(), before_bytes)

    def test_trace_claim_helper_all_targets(self) -> None:
        pack = load_preset("q3-trace")
        for target in ("C12", "C14", "bp", "em", "sl"):
            if target in ("bp", "em", "sl"):
                res = trace_claim(pack, node_id=target)
                self.assertEqual(res["matched_node"]["id"], target)
            else:
                res = trace_claim(pack, cell_ref=target)
                self.assertEqual(res["matched_cell"]["ref"], target)
            self.assertIn("qb", res["upstream_node_ids"])
            self.assertGreater(len(res["source_invoices"]), 0)


class TestCrossRuntimeTypeScriptParity(unittest.TestCase):
    def test_ts_python_sha256_parity(self) -> None:
        report = verify_parity(verbose=False)
        self.assertEqual(report["mismatches"], [], f"Parity mismatches: {report['mismatches']}")
        self.assertEqual(report["matched_cases"], 60)
        self.assertEqual(
            report["ts"]["eval"]["suite_digest"],
            report["py"]["eval"]["suite_digest"],
        )


if __name__ == "__main__":
    unittest.main()
