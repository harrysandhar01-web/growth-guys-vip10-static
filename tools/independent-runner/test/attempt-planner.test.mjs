import assert from "node:assert/strict";
import test from "node:test";
import { buildAttemptPlan, nextAttempt } from "../lib/attempt-planner.mjs";
import { assessStaticMigration } from "../lib/migration-readiness.mjs";

test("a retry plan never repeats an identical route/session pair after a merchant block", () => {
  const plan = buildAttemptPlan({
    profileId: "vip10",
    dateKey: "2026-10-11",
    routeCandidates: ["https://merchant.example/product-a", "https://merchant.example/product-b"],
    sessionStrategies: ["fresh-anonymous-session", "alternate-anonymous-session"],
    maxAttempts: 4,
  });
  assert.equal(plan.attempts.length, 4);
  const next = nextAttempt(plan, [{
    number: 1,
    outcome: "merchant_route_blocked",
    route: plan.attempts[0].route,
    sessionStrategy: plan.attempts[0].sessionStrategy,
  }]);
  assert.equal(next.action, "attempt");
  assert.ok(next.attempt.route !== plan.attempts[0].route || next.attempt.sessionStrategy !== plan.attempts[0].sessionStrategy);
  assert.equal(next.attempt.cartBoundary, "anonymous_guest_cart_only_no_checkout_submission");
});

test("owner-service failure stops new cart work and preserves the evidence-submission lane", () => {
  const plan = buildAttemptPlan({
    profileId: "growth10",
    dateKey: "2026-10-11",
    routeCandidates: ["https://merchant.example/product-a"],
    sessionStrategies: ["fresh-anonymous-session", "alternate-anonymous-session"],
    maxAttempts: 2,
  });
  assert.deepEqual(nextAttempt(plan, [{ number: 1, outcome: "owner_service_unavailable" }]), {
    action: "stop",
    reason: "retain_candidate_retry_signed_submission_only",
    attempt: null,
  });
});

test("static migration cannot cut over when any public route or alias is missing", () => {
  const assessment = assessStaticMigration({
    site: "VIP10",
    canonicalOrigin: "https://growthguysvip10.ca",
    liveUrls: ["https://growthguysvip10.ca/", "https://growthguysvip10.ca/guides/example/"],
    stagedRouteMap: { "/": "/index.html" },
    aliasHosts: ["www.growthguysvip10.ca", "growthguysvip10.com", "www.growthguysvip10.com"],
  });
  assert.equal(assessment.eligibleForDomainCutover, false);
  assert.deepEqual(assessment.missingRoutes, ["/guides/example/"]);
  assert.ok(assessment.blockers.includes("route_parity_incomplete"));
});

test("static migration needs an alias inventory even with full route parity", () => {
  const assessment = assessStaticMigration({
    site: "GROWTH10",
    canonicalOrigin: "https://growthguysgrowth10.ca",
    liveUrls: ["https://growthguysgrowth10.ca/"],
    stagedRouteMap: { "/": "/index.html" },
  });
  assert.equal(assessment.eligibleForDomainCutover, false);
  assert.ok(assessment.blockers.includes("alias_inventory_incomplete"));
});

test("a complete static snapshot still cannot cut over without dynamic control-plane parity", () => {
  const assessment = assessStaticMigration({
    site: "VIP10",
    canonicalOrigin: "https://growthguysvip10.ca",
    liveUrls: ["https://growthguysvip10.ca/"],
    stagedRouteMap: { "/": "/index.html" },
    aliasHosts: ["www.growthguysvip10.ca"],
  });
  assert.equal(assessment.eligibleForDomainCutover, false);
  assert.ok(assessment.blockers.includes("dynamic_control_plane_incomplete"));
  assert.deepEqual(assessment.missingDynamicCapabilities, [
    "ownerAuthentication",
    "originalEvidenceRetention",
    "validatorGatedAcceptance",
    "verificationPublication",
    "scheduledVerification",
    "databaseCurrentRecord",
  ]);
});

test("cutover readiness requires every static, alias, and dynamic control-plane check", () => {
  const assessment = assessStaticMigration({
    site: "GROWTH10",
    canonicalOrigin: "https://growthguysgrowth10.ca",
    liveUrls: ["https://growthguysgrowth10.ca/"],
    stagedRouteMap: { "/": "/index.html" },
    aliasHosts: ["www.growthguysgrowth10.ca"],
    dynamicControlPlane: {
      ownerAuthentication: true,
      originalEvidenceRetention: true,
      validatorGatedAcceptance: true,
      verificationPublication: true,
      scheduledVerification: true,
      databaseCurrentRecord: true,
    },
  });
  assert.equal(assessment.eligibleForDomainCutover, true);
  assert.deepEqual(assessment.missingDynamicCapabilities, []);
});
