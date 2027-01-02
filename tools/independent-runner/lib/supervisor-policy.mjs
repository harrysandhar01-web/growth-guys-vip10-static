export const SUPERVISOR_POLICY = Object.freeze({
  verificationWindow: Object.freeze({
    timezone: "America/Vancouver",
    start: "21:01",
    businessTimezone: "America/Toronto",
    deadline: "00:15",
    maxSiteAttempts: 6,
    pairedSites: Object.freeze(["vip10", "growth10"]),
    sequentialPerSite: true,
    noDuplicateMerchantObservation: true,
  }),
  imageCapture: Object.freeze({
    maxAttemptsPerObservation: 7,
    samePageOnly: true,
    preserveOriginals: true,
    noCartOrPaymentStateChange: true,
  }),
  contentLane: Object.freeze({
    timezone: "America/Vancouver",
    start: "11:00",
    cadenceCalendarDays: 3,
    independentSites: true,
    minimumPiecesPerCycle: 1,
    publishOnlyThroughCanonicalOwnerProject: true,
    retainOwnerReadyPackageWhenBlocked: true,
    noDuplicateContentOnNonContentDays: true,
  }),
  boundaries: Object.freeze({
    noPurchase: true,
    noPaymentDetails: true,
    noOrderSubmission: true,
    noDateOnlyRecords: true,
    noDirectProductionRows: true,
    noSiteSubstitution: true,
    exactPublicCheckoutStatus: "Verified at checkout",
    peptideIndexMutationRequiresExplicitPermission: true,
  }),
});

export function siteAttemptAllowed(ledger, profileId, dateKey) {
  if (!ledger || ledger.profile !== profileId || ledger.dateKey !== dateKey) {
    return { allowed: false, reason: "attempt_ledger_identity_mismatch" };
  }
  if (ledger.terminal) return { allowed: false, reason: ledger.terminalReason || "terminal_ledger" };
  const count = Array.isArray(ledger.attempts) ? ledger.attempts.length : 0;
  if (count >= SUPERVISOR_POLICY.verificationWindow.maxSiteAttempts) {
    return { allowed: false, reason: "site_attempt_budget_exhausted" };
  }
  return { allowed: true, reason: null, attemptNumber: count + 1 };
}

export function captureAttemptAllowed(attemptNumber) {
  return Number.isInteger(attemptNumber)
    && attemptNumber >= 1
    && attemptNumber <= SUPERVISOR_POLICY.imageCapture.maxAttemptsPerObservation;
}
