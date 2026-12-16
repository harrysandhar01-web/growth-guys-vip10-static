import test from "node:test";
import assert from "node:assert/strict";
import { createReviewCandidate } from "../lib/control-core.mjs";
import {
  buildPublicVerificationProjection,
  renderPublicProjectionFiles,
} from "../lib/publication-projection.mjs";

const candidate = createReviewCandidate({
  profileId: "growth10",
  code: "GROWTH10",
  observedAt: "2026-10-14T04:23:53.000Z",
  lineItems: [{ name: "Tirzepatide 10mg - Single vial", quantity: 1, unitPrice: 60 }],
  totals: { currency: "CAD", subtotal: 60, discount: 6, tax: 0, total: 54 },
  evidence: {
    kind: "original-screenshot",
    sha256: "6af373971bba3595139c42b365bb43bd972cc3595ec7d48830b3df9e9af0fe5e",
    url: "https://private-evidence.example/growth10/oct14-final.png",
    capturedAt: "2026-10-14T04:23:53.000Z",
  },
  provenance: {
    source: "owner-supplied",
    ownerAttestation: true,
    observationContext: "Original anonymous pre-payment cart evidence retained privately.",
  },
}).candidate;

function receipt(overrides = {}) {
  return {
    profileId: "growth10",
    eventKey: candidate.eventKey,
    code: "GROWTH10",
    accepted: true,
    publishedAt: "2026-10-14T04:30:00.000Z",
    publicRecordReference: "growth10-observed-20261014-001001",
    ...overrides,
  };
}

test("accepted same-site evidence creates only public-safe static projections", () => {
  const projection = buildPublicVerificationProjection({
    candidate,
    receipt: receipt(),
    canonicalOrigin: "https://growthguysgrowth10.ca",
  });
  const serialised = JSON.stringify(projection);

  assert.equal(projection.currentRecord.code, "GROWTH10");
  assert.equal(projection.currentRecord.recordReference, "growth10-observed-20261014-001001");
  assert.equal(projection.currentRecord.evidenceUrl, "https://growthguysgrowth10.ca/evidence/growth10-observed-20261014-001001/");
  assert.ok(!serialised.includes(candidate.eventKey));
  assert.ok(!serialised.includes(candidate.evidence.sha256));
  assert.ok(!serialised.includes(candidate.evidence.url));
  assert.ok(!serialised.includes("owner-supplied"));
});

test("a projection cannot be built without a matching explicit acceptance receipt", () => {
  assert.throws(() => buildPublicVerificationProjection({
    candidate,
    receipt: receipt({ accepted: false }),
    canonicalOrigin: "https://growthguysgrowth10.ca",
  }), /acceptance_receipt_invalid:explicit_acceptance_required/);
});

test("a projection rejects a wrong-site public record reference", () => {
  assert.throws(() => buildPublicVerificationProjection({
    candidate,
    receipt: receipt({ publicRecordReference: "vip10-observed-20261014-001001" }),
    canonicalOrigin: "https://growthguysgrowth10.ca",
  }), /public_record_reference_profile_mismatch/);
});

test("public references must agree with the candidate observation date", () => {
  assert.throws(() => buildPublicVerificationProjection({
    candidate,
    receipt: receipt({ publicRecordReference: "growth10-observed-20261013-001001" }),
    canonicalOrigin: "https://growthguysgrowth10.ca",
  }), /public_record_reference_date_mismatch/);
});

test("static render output has no internal candidate or private-evidence data", () => {
  const projection = buildPublicVerificationProjection({
    candidate,
    receipt: receipt(),
    canonicalOrigin: "https://growthguysgrowth10.ca",
  });
  const files = renderPublicProjectionFiles(projection);
  const output = Object.values(files).join("\n");

  assert.deepEqual(Object.keys(files).sort(), [
    "api/current-record.json",
    "sitemaps/verification-records.xml",
    "verification-archive/growth10-observed-20261014-001001/record.json",
    "verification-feed.json",
  ]);
  assert.match(files["sitemaps/verification-records.xml"], /growth10-observed-20261014-001001/);
  assert.ok(!output.includes(candidate.eventKey));
  assert.ok(!output.includes(candidate.evidence.sha256));
  assert.ok(!output.includes(candidate.evidence.url));
});
