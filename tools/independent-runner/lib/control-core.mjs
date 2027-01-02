import crypto from "node:crypto";

export const SITE_PROFILES = Object.freeze({
  vip10: Object.freeze({
    id: "vip10",
    displayName: "VIP10",
    requiredCode: "VIP10",
    currency: "CAD",
    acceptanceLane: "vip10-owner-validator",
  }),
  growth10: Object.freeze({
    id: "growth10",
    displayName: "GROWTH10",
    requiredCode: "GROWTH10",
    currency: "CAD",
    acceptanceLane: "growth10-owner-validator",
  }),
});

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const SHA256 = /^[a-f0-9]{64}$/i;
const FORBIDDEN_CROSS_SITE_FIELDS = new Set([
  "peerRecord",
  "peerEventKey",
  "peerEvidence",
  "otherSiteRecord",
  "otherSiteEvidence",
  "importedRecord",
  "importedEventKey",
]);

function own(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function hasForbiddenCrossSiteField(value) {
  if (!value || typeof value !== "object") return false;
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_CROSS_SITE_FIELDS.has(key)) return true;
    if (hasForbiddenCrossSiteField(nested)) return true;
  }
  return false;
}

function money(value) {
  return Number.isFinite(value) && Math.round(value * 100) === value * 100;
}

function eventKey(profileId, observedAt, item) {
  const date = observedAt.slice(0, 10);
  const product = item.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return `${profileId}-${date}-${product}-candidate`;
}

function evidenceHash(input) {
  const normalized = JSON.stringify({
    profileId: input.profileId,
    code: input.code,
    observedAt: input.observedAt,
    lineItems: input.lineItems,
    totals: input.totals,
    evidence: input.evidence,
    provenance: input.provenance,
  });
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

/**
 * Classifies a merchant/browser outcome without treating operational failure as a cart result.
 * This module is isolated and performs no browser, network, database, schedule, or publication action.
 */
export function classifyOperationalOutcome({ stage, httpStatus, route, routeIndex = 0 }) {
  if (Number.isInteger(httpStatus) && httpStatus >= 400 && httpStatus < 500) {
    return {
      kind: "merchant_route_blocked",
      stage,
      httpStatus,
      route,
      retryDisposition: "materially_vary_route_or_session",
      nextRouteIndex: routeIndex + 1,
      isCandidate: false,
    };
  }

  return {
    kind: "operational_failure",
    stage,
    httpStatus: httpStatus ?? null,
    route,
    retryDisposition: "inspect_before_retry",
    nextRouteIndex: routeIndex,
    isCandidate: false,
  };
}

/**
 * Validates a site-isolated evidence package and returns a reviewable candidate only.
 * A returned candidate is never a public record and never performs publication.
 */
export function createReviewCandidate(input) {
  const errors = [];
  const profile = SITE_PROFILES[input?.profileId];

  if (!profile) errors.push("unknown_site_profile");
  if (hasForbiddenCrossSiteField(input)) errors.push("cross_site_data_not_allowed");
  if (profile && input?.code !== profile.requiredCode) errors.push("site_code_mismatch");
  if (!ISO_UTC.test(input?.observedAt ?? "")) errors.push("observed_at_must_be_explicit_utc");

  if (!Array.isArray(input?.lineItems) || input.lineItems.length === 0) {
    errors.push("at_least_one_line_item_required");
  } else {
    for (const item of input.lineItems) {
      if (!item || typeof item.name !== "string" || item.name.trim() === "") errors.push("line_item_name_required");
      if (!Number.isInteger(item?.quantity) || item.quantity < 1) errors.push("line_item_quantity_invalid");
      if (!money(item?.unitPrice) || item.unitPrice <= 0) errors.push("line_item_price_invalid");
    }
  }

  const totals = input?.totals;
  if (!totals || (profile && totals.currency !== profile.currency)) errors.push("currency_mismatch");
  if (!money(totals?.subtotal) || totals.subtotal <= 0) errors.push("subtotal_invalid");
  if (!money(totals?.discount) || totals.discount <= 0) errors.push("discount_invalid");
  if (!money(totals?.tax) || totals.tax < 0) errors.push("tax_invalid");
  if (!money(totals?.total) || totals.total < 0) errors.push("total_invalid");
  if (money(totals?.subtotal) && money(totals?.discount) && money(totals?.tax) && money(totals?.total)) {
    const expected = Math.round((totals.subtotal - totals.discount + totals.tax) * 100) / 100;
    if (expected !== totals.total) errors.push("cart_math_mismatch");
  }

  const evidence = input?.evidence;
  if (!evidence || evidence.kind !== "original-screenshot") errors.push("original_screenshot_required");
  if (!SHA256.test(evidence?.sha256 ?? "")) errors.push("screenshot_hash_invalid");
  if (!/^https:\/\//.test(evidence?.url ?? "")) errors.push("screenshot_https_url_required");
  if (!ISO_UTC.test(evidence?.capturedAt ?? "")) errors.push("screenshot_capture_time_required");

  const provenance = input?.provenance;
  if (!provenance || !["browser-runner", "owner-supplied"].includes(provenance.source)) {
    errors.push("provenance_source_invalid");
  }
  if (!provenance?.observationContext || typeof provenance.observationContext !== "string") {
    errors.push("observation_context_required");
  }
  if (provenance?.source === "owner-supplied" && provenance.ownerAttestation !== true) {
    errors.push("owner_attestation_required");
  }

  if (errors.length) {
    return {
      acceptedForReview: false,
      status: "rejected",
      errors: [...new Set(errors)],
      candidate: null,
    };
  }

  const reviewStatus = provenance.source === "owner-supplied"
    ? "owner_review_required"
    : "validator_submission_ready";

  const candidate = {
    schemaVersion: 1,
    eventKey: eventKey(profile.id, input.observedAt, input.lineItems[0]),
    profileId: profile.id,
    code: profile.requiredCode,
    acceptanceLane: profile.acceptanceLane,
    observedAt: input.observedAt,
    lineItems: input.lineItems.map((item) => ({ ...item })),
    totals: { ...totals },
    evidence: { ...evidence },
    provenance: { ...provenance },
    reviewStatus,
    evidenceHash: evidenceHash(input),
    publication: {
      state: "not_published",
      reason: "owner_validator_acceptance_required",
    },
  };

  return {
    acceptedForReview: true,
    status: reviewStatus,
    errors: [],
    candidate,
  };
}

/**
 * Explicitly checks that a future publication receipt is bound to the same profile and candidate.
 */
export function verifyPublicationReceipt(candidate, receipt) {
  if (!candidate || !receipt) return { valid: false, reason: "candidate_and_receipt_required" };
  if (candidate.profileId !== receipt.profileId) return { valid: false, reason: "profile_mismatch" };
  if (candidate.eventKey !== receipt.eventKey) return { valid: false, reason: "event_key_mismatch" };
  if (candidate.code !== receipt.code) return { valid: false, reason: "code_mismatch" };
  if (receipt.accepted !== true) return { valid: false, reason: "explicit_acceptance_required" };
  if (!ISO_UTC.test(receipt.publishedAt ?? "")) return { valid: false, reason: "published_at_required" };
  return { valid: true, reason: null };
}
