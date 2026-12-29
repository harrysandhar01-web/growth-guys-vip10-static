import assert from "node:assert/strict";
import test from "node:test";
import { SUPERVISOR_POLICY, captureAttemptAllowed, siteAttemptAllowed } from "../lib/supervisor-policy.mjs";

test("supervisor verification window is paired and bounded", () => {
  assert.deepEqual(SUPERVISOR_POLICY.verificationWindow.pairedSites, ["vip10", "growth10"]);
  assert.equal(SUPERVISOR_POLICY.verificationWindow.start, "21:01");
  assert.equal(SUPERVISOR_POLICY.verificationWindow.deadline, "21:15");
  assert.equal(SUPERVISOR_POLICY.verificationWindow.maxSiteAttempts, 6);
  assert.equal(SUPERVISOR_POLICY.verificationWindow.noDuplicateMerchantObservation, true);
});

test("site attempt gate allows six attempts and then stops", () => {
  const base = { profile: "vip10", dateKey: "2026-12-09", terminal: false };
  assert.equal(siteAttemptAllowed({ ...base, attempts: [] }, "vip10", "2026-12-09").attemptNumber, 1);
  assert.equal(siteAttemptAllowed({ ...base, attempts: Array.from({ length: 5 }, () => ({})) }, "vip10", "2026-12-09").allowed, true);
  assert.equal(siteAttemptAllowed({ ...base, attempts: Array.from({ length: 6 }, () => ({})) }, "vip10", "2026-12-09").reason, "site_attempt_budget_exhausted");
  assert.equal(siteAttemptAllowed({ ...base, attempts: [] }, "growth10", "2026-12-09").allowed, false);
});

test("image capture recovery is limited to seven same-page attempts", () => {
  assert.equal(SUPERVISOR_POLICY.imageCapture.samePageOnly, true);
  assert.equal(SUPERVISOR_POLICY.imageCapture.maxAttemptsPerObservation, 7);
  assert.equal(captureAttemptAllowed(1), true);
  assert.equal(captureAttemptAllowed(7), true);
  assert.equal(captureAttemptAllowed(8), false);
});

test("content lane is independent and every three calendar days", () => {
  assert.equal(SUPERVISOR_POLICY.contentLane.start, "11:00");
  assert.equal(SUPERVISOR_POLICY.contentLane.cadenceCalendarDays, 3);
  assert.equal(SUPERVISOR_POLICY.contentLane.minimumPiecesPerCycle, 1);
  assert.equal(SUPERVISOR_POLICY.contentLane.independentSites, true);
  assert.equal(SUPERVISOR_POLICY.contentLane.noDuplicateContentOnNonContentDays, true);
});
