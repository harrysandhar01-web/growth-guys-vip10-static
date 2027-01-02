import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyOperationalOutcome,
  createReviewCandidate,
  verifyPublicationReceipt,
} from "../lib/control-core.mjs";

const ownerSuppliedVip = {
  profileId: "vip10",
  code: "VIP10",
  observedAt: "2026-10-10T13:58:06.285Z",
  lineItems: [{ name: "HCG 7,000 IU — Single vial", quantity: 1, unitPrice: 40 }],
  totals: { currency: "CAD", subtotal: 40, discount: 4, tax: 0, total: 36 },
  evidence: {
    kind: "original-screenshot",
    sha256: "6d0bb9db26dfe48909684062f308a99b00b9f7688a3223fe6d5a2a0ca2592eef",
    url: "https://evidence.example/vip10/17822.jpg",
    capturedAt: "2026-10-10T13:58:06.285Z",
  },
  provenance: {
    source: "owner-supplied",
    ownerAttestation: true,
    observationContext: "Original retained cart screenshot supplied by the owner; capture time is preserved independently from the observation context.",
  },
};

test("owner-supplied original evidence becomes a review candidate, not an automatic public record", () => {
  const result = createReviewCandidate(ownerSuppliedVip);
  assert.equal(result.acceptedForReview, true);
  assert.equal(result.status, "owner_review_required");
  assert.equal(result.candidate.profileId, "vip10");
  assert.equal(result.candidate.code, "VIP10");
  assert.equal(result.candidate.publication.state, "not_published");
});

test("a wrong site code is rejected before candidate creation", () => {
  const result = createReviewCandidate({ ...ownerSuppliedVip, code: "GROWTH10" });
  assert.equal(result.acceptedForReview, false);
  assert.deepEqual(result.errors, ["site_code_mismatch"]);
});

test("bad cart arithmetic cannot be turned into a candidate", () => {
  const result = createReviewCandidate({
    ...ownerSuppliedVip,
    totals: { ...ownerSuppliedVip.totals, total: 35 },
  });
  assert.equal(result.acceptedForReview, false);
  assert.ok(result.errors.includes("cart_math_mismatch"));
});

test("cross-site identifiers are rejected in a profile-isolated package", () => {
  const result = createReviewCandidate({
    ...ownerSuppliedVip,
    provenance: { ...ownerSuppliedVip.provenance, peerEventKey: "growth10-2026-10-10-example" },
  });
  assert.equal(result.acceptedForReview, false);
  assert.ok(result.errors.includes("cross_site_data_not_allowed"));
});

test("merchant 403s remain route failures and require variation rather than empty-cart handling", () => {
  const result = classifyOperationalOutcome({
    stage: "catalog_navigation",
    httpStatus: 403,
    route: "/shop/",
    routeIndex: 1,
  });
  assert.deepEqual(result, {
    kind: "merchant_route_blocked",
    stage: "catalog_navigation",
    httpStatus: 403,
    route: "/shop/",
    retryDisposition: "materially_vary_route_or_session",
    nextRouteIndex: 2,
    isCandidate: false,
  });
});

test("a receipt must match the same isolated candidate before it can be considered valid", () => {
  const candidate = createReviewCandidate(ownerSuppliedVip).candidate;
  const ok = verifyPublicationReceipt(candidate, {
    profileId: "vip10",
    eventKey: candidate.eventKey,
    code: "VIP10",
    accepted: true,
    publishedAt: "2026-10-10T14:10:00Z",
  });
  const crossSite = verifyPublicationReceipt(candidate, {
    profileId: "growth10",
    eventKey: candidate.eventKey,
    code: "GROWTH10",
    accepted: true,
    publishedAt: "2026-10-10T14:10:00Z",
  });
  assert.deepEqual(ok, { valid: true, reason: null });
  assert.deepEqual(crossSite, { valid: false, reason: "profile_mismatch" });
});
