const DEFAULT_ACTIVE_DAILY_CAP = 4;
const MAX_FUTURE_DESIGN_CAP = 12;

/**
 * Assesses capacity only. It never alters an active site's attempt allowance,
 * executes a cart action, or changes a schedule. Any future expansion remains
 * an explicit policy change after its adapters and evidence path are reviewed.
 */
export function assessAdaptiveRunnerCapacity({
  activeDailyCap = DEFAULT_ACTIVE_DAILY_CAP,
  requestedFutureCap = DEFAULT_ACTIVE_DAILY_CAP,
  distinctApprovedCombinations = 0,
  acceptedRecordExists = false,
  evidenceRetentionHealthy = false,
  repeatedFailureWithoutNewVariation = false,
}) {
  if (!Number.isInteger(activeDailyCap) || activeDailyCap < 1) throw new Error("active_daily_cap_required");
  if (!Number.isInteger(requestedFutureCap) || requestedFutureCap < 1) throw new Error("requested_future_cap_required");
  if (!Number.isInteger(distinctApprovedCombinations) || distinctApprovedCombinations < 0) {
    throw new Error("distinct_approved_combinations_required");
  }

  const blockers = [];
  if (acceptedRecordExists) blockers.push("accepted_record_already_exists");
  if (!evidenceRetentionHealthy) blockers.push("evidence_retention_not_healthy");
  if (repeatedFailureWithoutNewVariation) blockers.push("no_materially_distinct_next_attempt");
  if (distinctApprovedCombinations <= activeDailyCap) blockers.push("no_unused_approved_combinations");

  const proposedFutureCap = Math.min(
    requestedFutureCap,
    distinctApprovedCombinations,
    MAX_FUTURE_DESIGN_CAP,
  );
  const canProposeExpansion = blockers.length === 0 && proposedFutureCap > activeDailyCap;

  return Object.freeze({
    activeDailyCap,
    activeCapChanged: false,
    requestedFutureCap,
    designCeiling: MAX_FUTURE_DESIGN_CAP,
    distinctApprovedCombinations,
    proposedFutureCap: canProposeExpansion ? proposedFutureCap : activeDailyCap,
    canProposeExpansion,
    blockers: Object.freeze(blockers),
    decision: canProposeExpansion
      ? "future_policy_change_required_before_expansion"
      : "retain_current_daily_cap",
  });
}
