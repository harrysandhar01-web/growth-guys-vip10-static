import { SITE_PROFILES } from "./control-core.mjs";

const BLOCKED_STATUSES = new Set([
  "merchant_route_blocked",
  "merchant_403",
  "transport_failure",
  "browser_session_failure",
]);

function unique(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim() !== ""))];
}

function profileFor(profileId) {
  const profile = SITE_PROFILES[profileId];
  if (!profile) throw new Error("unknown_site_profile");
  return profile;
}

/**
 * Produces a bounded, non-executing plan for cart-only observations.
 * Every planned retry differs in route, session strategy, or both. This function never opens a browser,
 * mutates a cart, submits evidence, schedules work, or publishes a record.
 */
export function buildAttemptPlan({ profileId, dateKey, routeCandidates, sessionStrategies, maxAttempts = 4 }) {
  const profile = profileFor(profileId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey ?? "")) throw new Error("date_key_required");
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 4) throw new Error("max_attempts_must_be_between_1_and_4");

  const routes = unique(routeCandidates);
  const sessions = unique(sessionStrategies);
  if (routes.length === 0) throw new Error("approved_route_required");
  if (sessions.length === 0) throw new Error("approved_session_strategy_required");

  const combinations = [];
  for (const route of routes) {
    for (const sessionStrategy of sessions) combinations.push({ route, sessionStrategy });
  }

  const attempts = [];
  for (let index = 0; index < Math.min(maxAttempts, combinations.length); index += 1) {
    const combination = combinations[index];
    attempts.push({
      profileId: profile.id,
      code: profile.requiredCode,
      dateKey,
      number: index + 1,
      route: combination.route,
      sessionStrategy: combination.sessionStrategy,
      cartBoundary: "anonymous_guest_cart_only_no_checkout_submission",
      evidenceBoundary: "retain_original_before_cart_cleanup",
      publicationBoundary: "owner_validator_acceptance_required",
    });
  }
  return Object.freeze({ profileId: profile.id, dateKey, maxAttempts, attempts: Object.freeze(attempts) });
}

/**
 * Chooses only a materially different future attempt. Owner-service failures do not trigger new cart work;
 * the evidence candidate must remain retained for later signed submission.
 */
export function nextAttempt(plan, history = []) {
  if (!plan?.attempts) throw new Error("attempt_plan_required");
  const completed = history.filter((entry) => entry?.number && entry?.outcome);
  if (completed.some((entry) => entry.outcome === "accepted" || entry.outcome === "published")) {
    return { action: "stop", reason: "accepted_record_exists", attempt: null };
  }
  if (completed.some((entry) => entry.outcome === "owner_service_unavailable")) {
    return { action: "stop", reason: "retain_candidate_retry_signed_submission_only", attempt: null };
  }
  if (completed.some((entry) => entry.outcome === "evidence_retention_failed")) {
    return { action: "stop", reason: "retain_evidence_before_another_cart", attempt: null };
  }

  const attempted = new Map(completed.map((entry) => [entry.number, entry]));
  for (const candidate of plan.attempts) {
    const previous = attempted.get(candidate.number);
    if (previous) continue;
    const last = completed.at(-1);
    if (last && BLOCKED_STATUSES.has(last.outcome)) {
      const changedRoute = candidate.route !== last.route;
      const changedSession = candidate.sessionStrategy !== last.sessionStrategy;
      if (!changedRoute && !changedSession) continue;
    }
    return { action: "attempt", reason: "bounded_materially_distinct_attempt", attempt: candidate };
  }
  return { action: "stop", reason: "daily_attempt_bound_reached", attempt: null };
}
