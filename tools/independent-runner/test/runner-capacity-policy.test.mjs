import assert from "node:assert/strict";
import test from "node:test";
import { assessAdaptiveRunnerCapacity } from "../lib/runner-capacity-policy.mjs";

test("current attempt allowance remains unchanged during a future-capacity assessment", () => {
  const assessment = assessAdaptiveRunnerCapacity({
    activeDailyCap: 4,
    requestedFutureCap: 8,
    distinctApprovedCombinations: 12,
    evidenceRetentionHealthy: true,
  });
  assert.equal(assessment.activeDailyCap, 4);
  assert.equal(assessment.activeCapChanged, false);
  assert.equal(assessment.proposedFutureCap, 8);
  assert.equal(assessment.canProposeExpansion, true);
  assert.equal(assessment.decision, "future_policy_change_required_before_expansion");
});

test("capacity never expands once an accepted record exists or evidence is unhealthy", () => {
  const assessment = assessAdaptiveRunnerCapacity({
    activeDailyCap: 4,
    requestedFutureCap: 12,
    distinctApprovedCombinations: 12,
    acceptedRecordExists: true,
    evidenceRetentionHealthy: false,
  });
  assert.equal(assessment.canProposeExpansion, false);
  assert.equal(assessment.proposedFutureCap, 4);
  assert.deepEqual(assessment.blockers, [
    "accepted_record_already_exists",
    "evidence_retention_not_healthy",
  ]);
});

test("capacity never expands just to repeat a failed route or session", () => {
  const assessment = assessAdaptiveRunnerCapacity({
    activeDailyCap: 4,
    requestedFutureCap: 9,
    distinctApprovedCombinations: 4,
    evidenceRetentionHealthy: true,
    repeatedFailureWithoutNewVariation: true,
  });
  assert.equal(assessment.canProposeExpansion, false);
  assert.ok(assessment.blockers.includes("no_materially_distinct_next_attempt"));
  assert.ok(assessment.blockers.includes("no_unused_approved_combinations"));
});
