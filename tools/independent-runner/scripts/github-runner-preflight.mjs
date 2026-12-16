import { createGitHubRunnerPreflight } from "../lib/github-runner-preflight.mjs";
import { buildGitHubRunnerPortfolio } from "../lib/github-runner-portfolio.mjs";

const profileId = process.env.RUNNER_PROFILE ?? "vip10";
const dateKey = process.env.RUNNER_DATE ?? new Date().toISOString().slice(0, 10);
const routeCandidates = (process.env.RUNNER_ROUTE_LABELS ?? "approved-route-a,approved-route-b")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);
const sessionStrategies = (process.env.RUNNER_SESSION_LABELS ?? "fresh-anonymous,isolated-anonymous")
  .split(",")
  .map((value) => value.trim())
  .filter(Boolean);

const preflight = createGitHubRunnerPreflight({
  profileId,
  dateKey,
  routeCandidates,
  sessionStrategies,
});
const portfolio = buildGitHubRunnerPortfolio({
  profileId,
  dateKey,
  routeCandidates,
});

console.log(JSON.stringify({
  runner: preflight.runner,
  executionMode: preflight.executionMode,
  profileId: preflight.profileId,
  code: preflight.code,
  attemptCount: preflight.plan.attempts.length,
  networkActions: preflight.networkActions,
  merchantBrowserActions: preflight.merchantBrowserActions,
  screenshotCaptureEnabled: preflight.screenshotPolicy.captureEnabled,
  publication: preflight.publication,
  portfolioAdapterCount: portfolio.adapters.length,
  portfolioAttemptCount: portfolio.attempts.length,
  portfolioConcurrency: portfolio.concurrency,
  sharedLedgerKey: portfolio.ledgerKey,
  nextEnablementRequirements: preflight.nextEnablementRequirements,
}, null, 2));
