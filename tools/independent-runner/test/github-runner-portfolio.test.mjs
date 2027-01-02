import assert from "node:assert/strict";
import test from "node:test";
import { GITHUB_RUNNER_ADAPTERS, buildGitHubRunnerPortfolio } from "../lib/github-runner-portfolio.mjs";

test("three GitHub runner designs stay preflight-only until individually reviewed", () => {
  const adapters = Object.values(GITHUB_RUNNER_ADAPTERS);
  assert.equal(adapters.length, 3);
  assert.deepEqual(new Set(adapters.map((adapter) => adapter.sessionStrategy)).size, 3);
  for (const adapter of adapters) {
    assert.equal(adapter.implementationState, "preflight_only");
    assert.equal(adapter.merchantNetworkEnabled, false);
    assert.equal(adapter.screenshotCaptureEnabled, false);
  }
});

test("a portfolio uses one shared ledger and sequential fallback attempts", () => {
  const portfolio = buildGitHubRunnerPortfolio({
    profileId: "growth10",
    dateKey: "2026-10-13",
    routeCandidates: ["approved-route-a", "approved-route-b"],
  });
  assert.equal(portfolio.code, "GROWTH10");
  assert.equal(portfolio.executionMode, "preflight_only");
  assert.equal(portfolio.concurrency, "sequential_one_active_attempt");
  assert.equal(portfolio.attempts.length, 4);
  assert.ok(portfolio.attempts.every((attempt) => attempt.sharedLedgerRequired));
  assert.ok(portfolio.attempts.every((attempt) => attempt.executionOrder === "sequential"));
  assert.ok(portfolio.attempts.every((attempt) => attempt.runnerExecutionMode === "preflight_only"));
  assert.equal(portfolio.commonBoundaries.noCheckoutSubmission, true);
  assert.equal(portfolio.commonBoundaries.validatorAcceptanceRequired, true);
});

test("unknown GitHub runner adapters cannot enter the portfolio", () => {
  assert.throws(() => buildGitHubRunnerPortfolio({
    profileId: "vip10",
    dateKey: "2026-10-13",
    routeCandidates: ["approved-route-a"],
    adapterIds: ["unknown"],
  }), /unknown_github_runner_adapter/);
});
