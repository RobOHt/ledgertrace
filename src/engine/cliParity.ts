import { PRESET_PACKS, CICO_EVAL_SUITE, clonePack } from './dataset';
import { runEvalSuite } from './evalRunner';
import { applyPatch, verifyLedgerPack } from './verifier';

function runFullResolution(packKey: 'q3-trace' | 'cfo-cico') {
  let pack = clonePack(PRESET_PACKS[packKey]);
  const initial = verifyLedgerPack(pack, [], null);
  const approved: string[] = [];

  for (let round = 0; round < 10; round++) {
    const cur = verifyLedgerPack(pack, approved, null);
    const patch = cur.findings.find((f) => f.suggested_patch !== null)?.suggested_patch;
    if (!patch) break;
    pack = applyPatch(pack, patch.action);
    approved.push(patch.id);
  }
  const finalRes = verifyLedgerPack(pack, approved, 'Beth Adams (Controller)');
  return {
    initial_cert_hash: initial.certificate.certificate_hash,
    initial_signoff: initial.certificate.signoff_allowed,
    initial_q3_revenue_cents: initial.metrics.q3_revenue_usd_cents,
    initial_c14_bps: initial.metrics.q3_gross_margin_bps,
    final_cert_hash: finalRes.certificate.certificate_hash,
    final_signoff: finalRes.certificate.signoff_allowed,
    final_q3_revenue_cents: finalRes.metrics.q3_revenue_usd_cents,
    final_c14_bps: finalRes.metrics.q3_gross_margin_bps,
    final_gl_variance_cents: finalRes.metrics.gl_variance_usd_cents,
    approved_patches: approved,
  };
}

const evalReport = runEvalSuite(CICO_EVAL_SUITE);
const payload = {
  presets: {
    'q3-trace': runFullResolution('q3-trace'),
    'cfo-cico': runFullResolution('cfo-cico'),
  },
  eval: {
    total_cases: evalReport.total_cases,
    ledgertrace_passed: evalReport.ledgertrace_passed,
    naive_llm_passed: evalReport.naive_llm_passed,
    ledgertrace_false_certifications: evalReport.ledgertrace_false_certifications,
    naive_llm_false_certifications: evalReport.naive_llm_false_certifications,
    suite_digest: evalReport.suite_digest,
    case_hashes: Object.fromEntries(evalReport.cases.map((c) => [c.id, c.certificate_hash])),
  },
};

process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
