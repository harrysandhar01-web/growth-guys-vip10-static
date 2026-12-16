import { buildAttemptPlan } from "./attempt-planner.mjs";
import { SITE_PROFILES } from "./control-core.mjs";

const PREVIEW_ONLY = "preflight_only";

/**
 * These are intentionally independent execution designs, but all remain disabled
 * until each has its own reviewed browser adapter and private evidence store.
 * They may never run concurrently against the same profile/date.
 */
export const GITHUB_RUNNER_ADAPTERS = Object.freeze({
  github_playwright_chromium_fresh: Object.freeze({
    id: "github_playwright_chromium_fresh",
    displayName: "GitHub Playwright Chromium — fresh anonymous context",
    sessionStrategy: "github-chromium-fresh-anonymous",
    implementationState: PREVIEW_ONLY,
    merchantNetworkEnabled: false,
    screenshotCaptureEnabled: false,
  }),
  github_playwright_firefox_fresh: Object.freeze({
    id: "github_playwright_firefox_fresh",
    displayName: "GitHub Playwright Firefox — fresh anonymous context",
    sessionStrategy: "github-firefox-fresh-anonymous",
    implementationState: PREVIEW_ONLY,
    merchantNetworkEnabled: false,
    screenshotCaptureEnabled: false,
  }),
  github_playwright_chromium_isolated: Object.freeze({
    id: "github_playwright_chromium_isolated",
    displayName: "GitHub Playwright Chromium — isolated anonymous context",
    sessionStrategy: "github-chromium-isolated-anonymous",
    implementationState: PREVIEW_ONLY,
    merchantNetworkEnabled: false,
    screenshotCaptureEnabled: false,
  }),
});

function adapterFor(id) {
  const adapter = GITHUB_RUNNER_ADAPTERS[id];
  if (!adapter) throw new Error("unknown_github_runner_adapter");
  return adapter;
}

/**
 * Creates a shared-ledger, sequential runner portfolio plan. It does not invoke
 * a browser or network. The common `ledgerKey` makes the three adapters fallbacks,
 * never parallel paths that could duplicate a record or cart attempt.
 */
export function buildGitHubRunnerPortfolio({
  profileId,
  dateKey,
  routeCandidates,
  adapterIds = Object.keys(GITHUB_RUNNER_ADAPTERS),
  maxAttempts = 4,
}) {
  const profile = SITE_PROFILES[profileId];
  if (!profile) throw new Error("unknown_site_profile");
  const adapters = adapterIds.map(adapterFor);
  if (adapters.length === 0) throw new Error("github_runner_adapter_required");
  if (adapters.some((adapter) => adapter.implementationState !== PREVIEW_ONLY)) {
    throw new Error("unreviewed_runner_adapter_state");
  }

  const plan = buildAttemptPlan({
    profileId,
    dateKey,
    routeCandidates,
    sessionStrategies: adapters.map((adapter) => adapter.sessionStrategy),
    maxAttempts,
  });
  const adapterBySessionStrategy = new Map(adapters.map((adapter) => [adapter.sessionStrategy, adapter]));
  const attempts = plan.attempts.map((attempt) => ({
    ...attempt,
    adapterId: adapterBySessionStrategy.get(attempt.sessionStrategy).id,
    runnerExecutionMode: PREVIEW_ONLY,
    sharedLedgerRequired: true,
    executionOrder: "sequential",
  }));

  return Object.freeze({
    profileId: profile.id,
    code: profile.requiredCode,
    dateKey,
    ledgerKey: `${profile.id}:${dateKey}:github-runner-portfolio`,
    executionMode: PREVIEW_ONLY,
    concurrency: "sequential_one_active_attempt",
    adapters: Object.freeze(adapters),
    attempts: Object.freeze(attempts),
    commonBoundaries: Object.freeze({
      anonymousGuestCartOnly: true,
      noCheckoutSubmission: true,
      noIdentityAddressOrPayment: true,
      retainOriginalEvidenceBeforeCleanup: true,
      validatorAcceptanceRequired: true,
      publicationReceiptAndLiveReadbackRequired: true,
    }),
  });
}
