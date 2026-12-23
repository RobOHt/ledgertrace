#!/usr/bin/env python3
"""Zero-dependency stdio JSON-RPC 2.0 MCP server for LedgerTrace.

Supports standard newline-delimited MCP JSON-RPC 2.0 over stdin/stdout (and also
tolerates Content-Length framed requests if sent by an LSP-style client).

Exposes 6 strictly read-only financial verification tools:
  1. list_presets
  2. verify_close_pack
  3. trace_claim
  4. preview_staged_patch
  5. run_cico_eval_suite
  6. verify_audit_certificate
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, BinaryIO, Dict, List, Optional, Tuple

# Ensure sibling module import works whether invoked via script path or -m
_THIS_DIR = str(Path(__file__).resolve().parent)
if _THIS_DIR not in sys.path:
    sys.path.insert(0, _THIS_DIR)

from ledgertrace_engine import (  # noqa: E402
    apply_patch,
    format_bps,
    format_usd,
    list_presets,
    load_eval_suite,
    load_preset,
    run_eval_suite,
    trace_claim,
    verify_certificate_integrity,
    verify_ledger_pack,
)

SERVER_INFO = {
    "name": "ledgertrace-mcp",
    "version": "1.0.0",
}

DEFAULT_PROTOCOL_VERSION = "2024-11-05"

READ_ONLY_ANNOTATIONS = {
    "readOnlyHint": True,
    "destructiveHint": False,
    "idempotentHint": True,
    "openWorldHint": False,
}

TOOLS_MANIFEST: List[Dict[str, Any]] = [
    {
        "name": "list_presets",
        "description": "List all bundled read-only LedgerTrace financial close presets ('q3-trace', 'cfo-cico') with metadata.",
        "inputSchema": {
            "type": "object",
            "properties": {},
            "additionalProperties": False,
        },
        "annotations": READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "verify_close_pack",
        "description": (
            "Run deterministic integer-cent verification and all 8 CICO financial audit rules "
            "on a preset name or custom LedgerPack dict, returning findings, metrics, lineage DAG, "
            "and a SHA-256 verification certificate."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "preset": {
                    "type": "string",
                    "description": "Bundled preset name: 'q3-trace' or 'cfo-cico'.",
                },
                "pack": {
                    "type": "object",
                    "description": "Full LedgerPack JSON object (alternative to preset).",
                },
                "approved_patch_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional list of approved staged patch IDs to record in certificate.",
                },
                "signed_by": {
                    "type": ["string", "null"],
                    "description": "Optional human approver identity recorded in certificate.",
                },
            },
        },
        "annotations": READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "trace_claim",
        "description": (
            "Trace any workbook cell or downstream deliverable node (e.g. C14, C12, C13, B9, bp, em, sl) "
            "back through the full upstream number-lineage DAG to its underlying source invoices, contracts, and bank wires."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "preset": {
                    "type": "string",
                    "description": "Bundled preset name: 'q3-trace' or 'cfo-cico'.",
                },
                "pack": {
                    "type": "object",
                    "description": "Full LedgerPack JSON object (alternative to preset).",
                },
                "node_id": {
                    "type": "string",
                    "description": "Lineage node ID: 'qb', 'hs', 'fx', 'wh', 'ma', 'fc', 'bp', 'em', or 'sl'.",
                },
                "cell_ref": {
                    "type": "string",
                    "description": "Cell or deliverable ref such as 'C14', 'C12', 'C13', 'B3', 'B9', 'Slide 2', 'Para 2', 'Msg 1', or 'INV-3341'.",
                },
            },
        },
        "annotations": READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "preview_staged_patch",
        "description": (
            "Dry-run apply a staged patch ID in memory without mutating persisted files. "
            "Returns before/after metrics, C14 gross margin cascade diff, GL tie-out variance, "
            "remaining findings, and the newly minted SHA-256 certificate."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "preset": {
                    "type": "string",
                    "description": "Bundled preset name: 'q3-trace' or 'cfo-cico'.",
                },
                "pack": {
                    "type": "object",
                    "description": "Full LedgerPack JSON object (alternative to preset).",
                },
                "patch_id": {
                    "type": "string",
                    "description": "ID of the suggested patch to dry-run (e.g. 'P-CUTOFF-INV-3341', 'P-PROPAGATE-DOWNSTREAM').",
                },
                "prior_patch_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Optional prior staged patch IDs to apply in-memory before previewing patch_id.",
                },
                "signed_by": {
                    "type": ["string", "null"],
                    "description": "Optional approver name to include in the preview certificate.",
                },
            },
            "required": ["patch_id"],
        },
        "annotations": READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "run_cico_eval_suite",
        "description": (
            "Execute all 60 CICO (Confidence-In-Confidence-Out) benchmark cases and return "
            "pass/fail counts, false-certification rates, per-category breakdown, and deterministic SHA-256 suite_digest."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "include_cases": {
                    "type": "boolean",
                    "description": "Whether to include the 60 individual case results (default: true).",
                },
            },
        },
        "annotations": READ_ONLY_ANNOTATIONS,
    },
    {
        "name": "verify_audit_certificate",
        "description": (
            "Verify cryptographic SHA-256 integrity of a LedgerTrace VerificationCertificate "
            "against a preset or LedgerPack dict to detect any post-signoff tampering."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "preset": {
                    "type": "string",
                    "description": "Bundled preset name: 'q3-trace' or 'cfo-cico'.",
                },
                "pack": {
                    "type": "object",
                    "description": "Full LedgerPack JSON object (alternative to preset).",
                },
                "certificate": {
                    "type": "object",
                    "description": "VerificationCertificate dict to validate.",
                },
            },
            "required": ["certificate"],
        },
        "annotations": READ_ONLY_ANNOTATIONS,
    },
]

TOOL_NAMES = {t["name"] for t in TOOLS_MANIFEST}


def _resolve_pack(args: Dict[str, Any]) -> Dict[str, Any]:
    if "pack" in args and args["pack"] is not None:
        if not isinstance(args["pack"], dict):
            raise ValueError("'pack' must be a JSON object.")
        return args["pack"]
    if "preset" in args and args["preset"] is not None:
        if not isinstance(args["preset"], str):
            raise ValueError("'preset' must be a string.")
        return load_preset(args["preset"])
    raise ValueError("Provide either 'preset' (e.g. 'q3-trace', 'cfo-cico') or 'pack' dict.")


def _handle_preview_staged_patch(args: Dict[str, Any]) -> Dict[str, Any]:
    pack = _resolve_pack(args)
    patch_id = args.get("patch_id")
    if not patch_id or not isinstance(patch_id, str):
        raise ValueError("'patch_id' is required and must be a non-empty string.")

    prior_ids = args.get("prior_patch_ids") or []
    signed_by = args.get("signed_by", None)

    working_pack = pack
    applied_ids: List[str] = []
    for pid in prior_ids:
        cur = verify_ledger_pack(working_pack, applied_ids, None)
        prior_patch = next(
            (
                f["suggested_patch"]
                for f in cur["findings"]
                if f["suggested_patch"] is not None and f["suggested_patch"]["id"] == pid
            ),
            None,
        )
        if prior_patch is None:
            raise ValueError(f"Prior patch '{pid}' not found among active suggested patches.")
        working_pack = apply_patch(working_pack, prior_patch["action"])
        applied_ids.append(pid)

    before = verify_ledger_pack(working_pack, applied_ids, None)
    target_patch = next(
        (
            f["suggested_patch"]
            for f in before["findings"]
            if f["suggested_patch"] is not None and f["suggested_patch"]["id"] == patch_id
        ),
        None,
    )
    if target_patch is None:
        available = sorted(
            {
                f["suggested_patch"]["id"]
                for f in before["findings"]
                if f["suggested_patch"] is not None
            }
        )
        raise ValueError(
            f"Patch '{patch_id}' not found in active findings. Available patches: {available}"
        )

    after_pack = apply_patch(working_pack, target_patch["action"])
    next_approved = applied_ids + [patch_id]
    after = verify_ledger_pack(after_pack, next_approved, signed_by)

    bm = before["metrics"]
    am = after["metrics"]
    c14_delta_bps = am["q3_gross_margin_bps"] - bm["q3_gross_margin_bps"]
    rev_delta_cents = am["q3_revenue_usd_cents"] - bm["q3_revenue_usd_cents"]
    gl_var_delta_cents = am["gl_variance_usd_cents"] - bm["gl_variance_usd_cents"]

    return {
        "dry_run": True,
        "persisted_files_mutated": False,
        "pack_id": after["pack_id"],
        "patch": target_patch,
        "before": {
            "metrics": bm,
            "c14_gross_margin_bps": bm["q3_gross_margin_bps"],
            "c14_gross_margin": format_bps(bm["q3_gross_margin_bps"]),
            "gl_variance_usd_cents": bm["gl_variance_usd_cents"],
            "gl_variance_formatted": format_usd(bm["gl_variance_usd_cents"]),
            "blocking_findings_count": before["certificate"]["blocking_findings_count"],
            "signoff_allowed": before["certificate"]["signoff_allowed"],
            "certificate_hash": before["certificate"]["certificate_hash"],
        },
        "after": {
            "metrics": am,
            "c14_gross_margin_bps": am["q3_gross_margin_bps"],
            "c14_gross_margin": format_bps(am["q3_gross_margin_bps"]),
            "gl_variance_usd_cents": am["gl_variance_usd_cents"],
            "gl_variance_formatted": format_usd(am["gl_variance_usd_cents"]),
            "blocking_findings_count": after["certificate"]["blocking_findings_count"],
            "signoff_allowed": after["certificate"]["signoff_allowed"],
            "certificate_hash": after["certificate"]["certificate_hash"],
        },
        "diff": {
            "q3_revenue_delta_cents": rev_delta_cents,
            "q3_revenue_delta_formatted": format_usd(rev_delta_cents),
            "c14_gross_margin_delta_bps": c14_delta_bps,
            "c14_gross_margin_transition": (
                f"{format_bps(bm['q3_gross_margin_bps'])} -> {format_bps(am['q3_gross_margin_bps'])}"
            ),
            "c14_deliverable_claim": after["deliverable_claims"]["mgmt_c14_gross_margin"],
            "gl_variance_before_cents": bm["gl_variance_usd_cents"],
            "gl_variance_after_cents": am["gl_variance_usd_cents"],
            "gl_variance_delta_cents": gl_var_delta_cents,
            "remaining_findings_count": len(after["findings"]),
            "remaining_finding_categories": sorted({f["category"] for f in after["findings"]}),
        },
        "new_certificate": after["certificate"],
        "patched_pack": after_pack,
    }


def dispatch_tool(name: str, arguments: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    """Execute one of the 6 read-only LedgerTrace MCP tools."""
    args = arguments or {}

    if name == "list_presets":
        return {"presets": list_presets()}

    if name == "verify_close_pack":
        pack = _resolve_pack(args)
        approved_patch_ids = args.get("approved_patch_ids") or []
        signed_by = args.get("signed_by", None)
        return verify_ledger_pack(pack, approved_patch_ids, signed_by)

    if name == "trace_claim":
        pack = _resolve_pack(args)
        return trace_claim(pack, node_id=args.get("node_id"), cell_ref=args.get("cell_ref"))

    if name == "preview_staged_patch":
        return _handle_preview_staged_patch(args)

    if name == "run_cico_eval_suite":
        report = run_eval_suite(load_eval_suite())
        if args.get("include_cases", True) is False:
            report = {k: v for k, v in report.items() if k != "cases"}
        return report

    if name == "verify_audit_certificate":
        pack = _resolve_pack(args)
        cert = args.get("certificate")
        if not isinstance(cert, dict):
            raise ValueError("'certificate' is required and must be a JSON object.")
        result = verify_certificate_integrity(pack, cert)
        result["provided_hash"] = cert.get("certificate_hash")
        return result

    raise KeyError(name)


def handle_jsonrpc_message(msg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Process a single JSON-RPC 2.0 request/notification and return a response dict (or None)."""
    msg_id = msg.get("id")
    has_id = "id" in msg
    method = msg.get("method")
    params = msg.get("params") or {}

    if not isinstance(method, str):
        return {
            "jsonrpc": "2.0",
            "id": msg_id,
            "error": {"code": -32600, "message": "Invalid Request: missing method string."},
        }

    # Notifications (no id) must not produce a response
    if method == "notifications/initialized" or (method.startswith("notifications/") and not has_id):
        return None

    if method == "initialize":
        client_version = params.get("protocolVersion") if isinstance(params, dict) else None
        return {
            "jsonrpc": "2.0",
            "id": msg_id,
            "result": {
                "protocolVersion": client_version or DEFAULT_PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": msg_id, "result": {}}

    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": msg_id,
            "result": {"tools": TOOLS_MANIFEST},
        }

    if method == "tools/call":
        if not isinstance(params, dict) or not isinstance(params.get("name"), str):
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {"code": -32602, "message": "Invalid params: 'name' string is required."},
            }
        tool_name = params["name"]
        tool_args = params.get("arguments")
        if tool_args is not None and not isinstance(tool_args, dict):
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {"code": -32602, "message": "Invalid params: 'arguments' must be an object."},
            }
        if tool_name not in TOOL_NAMES:
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "error": {
                    "code": -32602,
                    "message": f"Unknown tool: '{tool_name}'. Available tools: {sorted(TOOL_NAMES)}",
                },
            }
        try:
            payload = dispatch_tool(tool_name, tool_args)
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(payload)}],
                    "isError": False,
                },
            }
        except Exception as exc:  # noqa: BLE001
            return {
                "jsonrpc": "2.0",
                "id": msg_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps({"error": str(exc)})}],
                    "isError": True,
                },
            }

    if not has_id:
        return None

    return {
        "jsonrpc": "2.0",
        "id": msg_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def _read_message(stream: BinaryIO) -> Tuple[Optional[bytes], str]:
    """Read either a newline-delimited JSON-RPC line or a Content-Length framed message."""
    while True:
        line = stream.readline()
        if not line:
            return None, "jsonl"
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.lower().startswith(b"content-length:"):
            length = int(stripped.split(b":", 1)[1].strip())
            # Consume remaining headers until empty line
            while True:
                hdr = stream.readline()
                if not hdr or hdr in (b"\r\n", b"\n"):
                    break
            body = stream.read(length)
            return body, "content-length"
        return stripped, "jsonl"


def _write_message(stream: BinaryIO, payload: Dict[str, Any], framing: str) -> None:
    encoded = json.dumps(payload, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    if framing == "content-length":
        header = f"Content-Length: {len(encoded)}\r\n\r\n".encode("ascii")
        stream.write(header + encoded)
    else:
        stream.write(encoded + b"\n")
    stream.flush()


def serve_stdio(in_stream: Optional[BinaryIO] = None, out_stream: Optional[BinaryIO] = None) -> None:
    """Run the stdio JSON-RPC 2.0 MCP server loop until EOF."""
    stdin_buf = in_stream if in_stream is not None else sys.stdin.buffer
    stdout_buf = out_stream if out_stream is not None else sys.stdout.buffer

    while True:
        raw, framing = _read_message(stdin_buf)
        if raw is None:
            break
        try:
            msg = json.loads(raw.decode("utf-8"))
            if not isinstance(msg, dict):
                raise ValueError("JSON-RPC payload must be an object")
        except Exception as exc:  # noqa: BLE001
            _write_message(
                stdout_buf,
                {
                    "jsonrpc": "2.0",
                    "id": None,
                    "error": {"code": -32700, "message": f"Parse error: {exc}"},
                },
                framing,
            )
            continue

        resp = handle_jsonrpc_message(msg)
        if resp is not None:
            _write_message(stdout_buf, resp, framing)


if __name__ == "__main__":
    serve_stdio()
