import { hashCanonical } from './canonicalHash';
import type { CicoCategory, EvalCase, EvalCaseResult, EvalSuiteReport } from './types';
import { verifyLedgerPack } from './verifier';

export function runEvalSuite(cases: EvalCase[]): EvalSuiteReport {
  const results: EvalCaseResult[] = [];
  const byCategory: Record<string, { total: number; ledgertrace_passed: number; naive_passed: number }> = {};

  let ledgertracePassed = 0;
  let naivePassed = 0;
  let ledgertraceFalseCerts = 0;
  let naiveFalseCerts = 0;

  for (const c of cases) {
    const res = verifyLedgerPack(c.pack, [], null);
    const actualCategories = Array.from(
      new Set(res.findings.filter((f) => f.severity === 'blocking').map((f) => f.category))
    ).sort() as CicoCategory[];
    const expectedCategories = [...c.expected_blocking_categories].sort();

    const categoriesMatch =
      actualCategories.length === expectedCategories.length &&
      actualCategories.every((v, idx) => v === expectedCategories[idx]);

    const passed =
      categoriesMatch &&
      res.certificate.signoff_allowed === c.expected_signoff_allowed &&
      res.metrics.q3_revenue_usd_cents === c.expected_q3_revenue_usd_cents &&
      res.metrics.gl_variance_usd_cents === c.expected_gl_variance_usd_cents;

    const naiveApproved = c.naive_llm_verdict === 'APPROVE';
    const naiveOk = naiveApproved === c.expected_signoff_allowed;

    if (passed) ledgertracePassed += 1;
    if (naiveOk) naivePassed += 1;
    if (!c.expected_signoff_allowed && res.certificate.signoff_allowed) ledgertraceFalseCerts += 1;
    if (!c.expected_signoff_allowed && naiveApproved) naiveFalseCerts += 1;

    const bucket = byCategory[c.category] ?? { total: 0, ledgertrace_passed: 0, naive_passed: 0 };
    bucket.total += 1;
    if (passed) bucket.ledgertrace_passed += 1;
    if (naiveOk) bucket.naive_passed += 1;
    byCategory[c.category] = bucket;

    results.push({
      id: c.id,
      name: c.name,
      category: c.category,
      passed,
      naive_passed: naiveOk,
      expected_signoff_allowed: c.expected_signoff_allowed,
      actual_signoff_allowed: res.certificate.signoff_allowed,
      expected_categories: expectedCategories,
      actual_categories: actualCategories,
      certificate_hash: res.certificate.certificate_hash,
      naive_llm_failure_reason: c.naive_llm_failure_reason,
    });
  }

  const suiteDigest = hashCanonical(
    results.map((r) => ({
      id: r.id,
      passed: r.passed,
      certificate_hash: r.certificate_hash,
    }))
  );

  return {
    total_cases: cases.length,
    ledgertrace_passed: ledgertracePassed,
    naive_llm_passed: naivePassed,
    ledgertrace_false_certifications: ledgertraceFalseCerts,
    naive_llm_false_certifications: naiveFalseCerts,
    suite_digest: suiteDigest,
    by_category: byCategory,
    cases: results,
  };
}
