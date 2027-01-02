import assert from "node:assert/strict";
import test from "node:test";
import { assessScreenshotCaptureRequest, createGitHubRunnerPreflight } from "../lib/github-runner-preflight.mjs";

test("GitHub runner preflight creates a bounded plan without network or merchant actions", () => {
  const preflight = createGitHubRunnerPreflight({
    profileId: "vip10",
    dateKey: "2026-10-13",
    routeCandidates: ["approved-route-a", "approved-route-b"],
    sessionStrategies: ["fresh-anonymous", "isolated-anonymous"],
  });

  assert.equal(preflight.executionMode, "preflight_only");
  assert.equal(preflight.code, "VIP10");
  assert.equal(preflight.plan.attempts.length, 4);
  assert.equal(preflight.networkActions, false);
  assert.equal(preflight.merchantBrowserActions, false);
  assert.equal(preflight.checkoutSubmission, false);
  assert.equal(preflight.paymentOrOrderActions, false);
  assert.equal(preflight.screenshotPolicy.captureEnabled, false);
});

test("GitHub runner preflight rejects any unreviewed live-execution request", () => {
  assert.throws(() => createGitHubRunnerPreflight({
    profileId: "growth10",
    dateKey: "2026-10-13",
    routeCandidates: ["approved-route-a"],
    sessionStrategies: ["fresh-anonymous"],
    executionMode: "live_cart_execution",
  }), /github_runner_live_execution_not_enabled/);
});

test("screenshot policy permits only a private final anonymous cart capture and never publication", () => {
  const decision = assessScreenshotCaptureRequest({
    stage: "final_cart_only",
    anonymousGuestCart: true,
    checkoutSubmitted: false,
    paymentEntered: false,
    identityOrAddressEntered: false,
    privateEvidenceDestination: true,
    originalHashRequired: true,
    validatorRequired: true,
  });
  assert.equal(decision.permitted, true);
  assert.equal(decision.captureAction, "not_executed_by_policy");
  assert.equal(decision.publicationBoundary, "explicit_owner_validator_acceptance_required");
});

test("screenshot policy rejects payment, identity, and public-only capture paths", () => {
  const decision = assessScreenshotCaptureRequest({
    stage: "final_cart_only",
    anonymousGuestCart: false,
    checkoutSubmitted: false,
    paymentEntered: true,
    identityOrAddressEntered: true,
    privateEvidenceDestination: false,
    originalHashRequired: false,
    validatorRequired: false,
  });
  assert.equal(decision.permitted, false);
  assert.deepEqual(decision.reasons, [
    "anonymous_guest_cart_required",
    "payment_not_allowed",
    "identity_or_address_not_allowed",
    "private_evidence_destination_required",
    "original_hash_required",
    "validator_required",
  ]);
});
