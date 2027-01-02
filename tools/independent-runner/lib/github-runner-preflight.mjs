import { buildAttemptPlan } from "./attempt-planner.mjs";
import { SITE_PROFILES } from "./control-core.mjs";

const SAFE_EXECUTION_MODE = "preflight_only";
const SAFE_SCREENSHOT_STAGE = "final_cart_only";

function nonEmptyStrings(values) {
  return Array.isArray(values)
    ? values.filter((value) => typeof value === "string" && value.trim() !== "")
    : [];
}

/**
 * Produces an isolated GitHub-runner plan without opening a merchant page,
 * starting a browser, collecting a screenshot, submitting evidence, or publishing.
 * A separate reviewed adapter is required before any live cart-only execution.
 */
export function createGitHubRunnerPreflight({
  profileId,
  dateKey,
  routeCandidates,
  sessionStrategies,
  maxAttempts = 4,
  executionMode = SAFE_EXECUTION_MODE,
}) {
  if (executionMode !== SAFE_EXECUTION_MODE) throw new Error("github_runner_live_execution_not_enabled");
  if (!SITE_PROFILES[profileId]) throw new Error("unknown_site_profile");

  const plan = buildAttemptPlan({
    profileId,
    dateKey,
    routeCandidates: nonEmptyStrings(routeCandidates),
    sessionStrategies: nonEmptyStrings(sessionStrategies),
    maxAttempts,
  });

  return Object.freeze({
    runner: "github_actions_preflight",
    executionMode: SAFE_EXECUTION_MODE,
    profileId: plan.profileId,
    code: SITE_PROFILES[profileId].requiredCode,
    plan,
    networkActions: false,
    merchantBrowserActions: false,
    checkoutSubmission: false,
    paymentOrOrderActions: false,
    recordMutation: false,
    publication: false,
    screenshotPolicy: Object.freeze({
      captureEnabled: false,
      requiredStage: SAFE_SCREENSHOT_STAGE,
      privateEvidenceOnly: true,
      originalHashRequired: true,
      validatorAcceptanceRequiredBeforePublication: true,
    }),
    nextEnablementRequirements: Object.freeze([
      "reviewed_cart_only_browser_adapter",
      "private_original_evidence_storage",
      "final_cart_only_screenshot_capture",
      "validator_gated_submission",
      "live_readback_after_publication",
    ]),
  });
}

/**
 * Evaluates capture metadata only. This policy never captures a screenshot or
 * contacts a merchant. A caller must separately prove every cart-only boundary.
 */
export function assessScreenshotCaptureRequest(request) {
  const reasons = [];
  if (request?.stage !== SAFE_SCREENSHOT_STAGE) reasons.push("final_cart_only_stage_required");
  if (request?.anonymousGuestCart !== true) reasons.push("anonymous_guest_cart_required");
  if (request?.checkoutSubmitted === true) reasons.push("checkout_submission_not_allowed");
  if (request?.paymentEntered === true) reasons.push("payment_not_allowed");
  if (request?.identityOrAddressEntered === true) reasons.push("identity_or_address_not_allowed");
  if (request?.privateEvidenceDestination !== true) reasons.push("private_evidence_destination_required");
  if (request?.originalHashRequired !== true) reasons.push("original_hash_required");
  if (request?.validatorRequired !== true) reasons.push("validator_required");

  return Object.freeze({
    permitted: reasons.length === 0,
    reasons: Object.freeze(reasons),
    captureAction: "not_executed_by_policy",
    publicationBoundary: "explicit_owner_validator_acceptance_required",
  });
}
