#!/usr/bin/env python3
"""Cross-runtime TypeScript <-> Python SHA-256 parity verifier for LedgerTrace.

Invokes `npm run parity:ts` from the repository root and compares every preset's
initial/final SHA-256 certificate hash, metrics, and approved_patches, plus
eval.suite_digest and ALL 60 individual eval case SHA-256 hashes against
`ledgertrace_engine.py`. Exits non-zero on ANY mismatch.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List

REPO_ROOT = Path(__file__).resolve().parent.parent
THIS_DIR = Path(__file__).resolve().parent
if str(THIS_DIR) not in sys.path:
    sys.path.insert(0, str(THIS_DIR))

from ledgertrace_engine import (  # noqa: E402
    load_eval_suite,
    load_preset,
    run_eval_suite,
    run_full_resolution,
)


def compute_python_parity_payload() -> Dict[str, Any]:
    presets_out: Dict[str, Any] = {}
    for preset_key in ("q3-trace", "cfo-cico"):
        pack = load_preset(preset_key)
        initial, final_res, approved, _ = run_full_resolution(pack, "Beth Adams (Controller)")
        presets_out[preset_key] = {
            "initial_cert_hash": initial["certificate"]["certificate_hash"],
            "initial_signoff": initial["certificate"]["signoff_allowed"],
            "initial_q3_revenue_cents": initial["metrics"]["q3_revenue_usd_cents"],
            "initial_c14_bps": initial["metrics"]["q3_gross_margin_bps"],
            "final_cert_hash": final_res["certificate"]["certificate_hash"],
            "final_signoff": final_res["certificate"]["signoff_allowed"],
            "final_q3_revenue_cents": final_res["metrics"]["q3_revenue_usd_cents"],
            "final_c14_bps": final_res["metrics"]["q3_gross_margin_bps"],
            "final_gl_variance_cents": final_res["metrics"]["gl_variance_usd_cents"],
            "approved_patches": approved,
        }

    eval_report = run_eval_suite(load_eval_suite())
    return {
        "presets": presets_out,
        "eval": {
            "total_cases": eval_report["total_cases"],
            "ledgertrace_passed": eval_report["ledgertrace_passed"],
            "naive_llm_passed": eval_report["naive_llm_passed"],
            "ledgertrace_false_certifications": eval_report["ledgertrace_false_certifications"],
            "naive_llm_false_certifications": eval_report["naive_llm_false_certifications"],
            "suite_digest": eval_report["suite_digest"],
            "case_hashes": {c["id"]: c["certificate_hash"] for c in eval_report["cases"]},
        },
    }


def invoke_ts_parity() -> Dict[str, Any]:
    proc = subprocess.run(
        ["npm", "run", "parity:ts"],
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        raise RuntimeError(
            f"`npm run parity:ts` failed with exit code {proc.returncode}:\n{proc.stderr}\n{proc.stdout}"
        )
    stdout = proc.stdout
    json_start = stdout.find("{")
    if json_start == -1:
        raise RuntimeError(f"No JSON object found in `npm run parity:ts` stdout:\n{stdout}")
    return json.loads(stdout[json_start:])


def verify_parity(verbose: bool = True) -> Dict[str, Any]:
    ts_data = invoke_ts_parity()
    py_data = compute_python_parity_payload()

    mismatches: List[str] = []

    ts_presets = ts_data.get("presets", {})
    py_presets = py_data["presets"]
    all_preset_keys = sorted(set(ts_presets.keys()) | set(py_presets.keys()))

    for key in all_preset_keys:
        if key not in ts_presets or key not in py_presets:
            mismatches.append(f"Preset '{key}' missing from one runtime.")
            continue
        ts_p = ts_presets[key]
        py_p = py_presets[key]
        for field in (
            "initial_cert_hash",
            "initial_signoff",
            "initial_q3_revenue_cents",
            "initial_c14_bps",
            "final_cert_hash",
            "final_signoff",
            "final_q3_revenue_cents",
            "final_c14_bps",
            "final_gl_variance_cents",
            "approved_patches",
        ):
            if ts_p.get(field) != py_p.get(field):
                mismatches.append(
                    f"presets[{key}].{field}: TS={ts_p.get(field)!r} != PY={py_p.get(field)!r}"
                )

    ts_eval = ts_data.get("eval", {})
    py_eval = py_data["eval"]
    for field in (
        "total_cases",
        "ledgertrace_passed",
        "naive_llm_passed",
        "ledgertrace_false_certifications",
        "naive_llm_false_certifications",
        "suite_digest",
    ):
        if ts_eval.get(field) != py_eval.get(field):
            mismatches.append(
                f"eval.{field}: TS={ts_eval.get(field)!r} != PY={py_eval.get(field)!r}"
            )

    ts_cases = ts_eval.get("case_hashes", {})
    py_cases = py_eval["case_hashes"]
    all_case_ids = sorted(set(ts_cases.keys()) | set(py_cases.keys()))
    matched_cases = 0
    for cid in all_case_ids:
        if ts_cases.get(cid) != py_cases.get(cid):
            mismatches.append(
                f"eval.case_hashes[{cid}]: TS={ts_cases.get(cid)!r} != PY={py_cases.get(cid)!r}"
            )
        else:
            matched_cases += 1

    if verbose:
        print("=" * 76)
        print("LedgerTrace Cross-Runtime Parity Report (TypeScript <-> Python 3)")
        print("=" * 76)
        for key in all_preset_keys:
            py_p = py_presets[key]
            ts_p = ts_presets.get(key, {})
            init_ok = "MATCH" if ts_p.get("initial_cert_hash") == py_p["initial_cert_hash"] else "MISMATCH"
            final_ok = "MATCH" if ts_p.get("final_cert_hash") == py_p["final_cert_hash"] else "MISMATCH"
            print(f"\nPreset: {key}")
            print(f"  initial_cert_hash [{init_ok}]: {py_p['initial_cert_hash']}")
            print(
                f"    initial rev={py_p['initial_q3_revenue_cents']}c, "
                f"C14={py_p['initial_c14_bps']} bps, signoff={py_p['initial_signoff']}"
            )
            print(f"  final_cert_hash   [{final_ok}]: {py_p['final_cert_hash']}")
            print(
                f"    final   rev={py_p['final_q3_revenue_cents']}c, "
                f"C14={py_p['final_c14_bps']} bps, GL var={py_p['final_gl_variance_cents']}c, "
                f"signoff={py_p['final_signoff']}"
            )
            print(f"  approved_patches  ({len(py_p['approved_patches'])}): {py_p['approved_patches']}")

        digest_ok = "MATCH" if ts_eval.get("suite_digest") == py_eval["suite_digest"] else "MISMATCH"
        print("\nCICO Benchmark Suite (60 cases)")
        print(f"  suite_digest      [{digest_ok}]: {py_eval['suite_digest']}")
        print(
            f"  passed={py_eval['ledgertrace_passed']}/{py_eval['total_cases']}, "
            f"false_certs={py_eval['ledgertrace_false_certifications']}, "
            f"naive_passed={py_eval['naive_llm_passed']}/{py_eval['total_cases']}, "
            f"case_hashes_matched={matched_cases}/{len(all_case_ids)}"
        )
        print("=" * 76)
        if mismatches:
            print(f"PARITY FAILED ({len(mismatches)} mismatch(es)):")
            for m in mismatches:
                print(f"  - {m}")
        else:
            print("PARITY VERIFIED: 100% bit-identical SHA-256 digests across TS and Python.")

    return {"ts": ts_data, "py": py_data, "mismatches": mismatches, "matched_cases": matched_cases}


def main() -> int:
    report = verify_parity(verbose=True)
    return 0 if not report["mismatches"] else 1


if __name__ == "__main__":
    sys.exit(main())
