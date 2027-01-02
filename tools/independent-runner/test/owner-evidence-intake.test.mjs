import test from "node:test";
import assert from "node:assert/strict";
import { intakeOwnerSuppliedEvidence } from "../lib/owner-evidence-intake.mjs";

const original = {
  kind: "original-screenshot",
  sha256: "6d0bb9db26dfe48909684062f308a99b00b9f7688a3223fe6d5a2a0ca2592eef",
  url: "https://evidence.example/vip10/original-1.jpg",
  capturedAt: "2026-10-10T13:58:06.285Z",
  altered: false,
};

const base = {
  profileId: "vip10",
  code: "VIP10",
  source: "owner-supplied",
  ownerAttestation: true,
  observation: {
    date: "2026-10-10",
    timezone: "America/Toronto",
    context: "Owner retained the original cart screenshot after the same cart-only observation.",
  },
  originals: [original],
  visibleFacts: {
    lineItems: [{ name: "HCG 7,000 IU — Single vial", quantity: 1, unitPrice: 40 }],
    totals: { currency: "CAD", subtotal: 40, discount: 4, tax: 0, total: 36 },
    cartBoundary: "Proceed to Checkout visible",
  },
};

test("one genuine owner screenshot is sufficient and date-only timing remains unknown", () => {
  const result = intakeOwnerSuppliedEvidence(base);
  assert.equal(result.acceptedForReview, true);
  assert.equal(result.status, "owner_accepted_pending_publication");
  assert.equal(result.package.observation.observedAt, null);
  assert.equal(result.package.originals[0].capturedAt, original.capturedAt);
  assert.equal(result.package.publication.state, "not_published");
  assert.equal(result.warnings[0].code, "observation_time_unknown");
});

test("a phone-minute timestamp is preserved without requiring seconds or a second screenshot", () => {
  const phoneMinute = "2026-10-10T13:55-04:00";
  const result = intakeOwnerSuppliedEvidence({
    ...base,
    originals: [{ ...original, capturedAt: "2026-10-10T13:58-04:00" }],
    observation: { ...base.observation, observedAt: phoneMinute },
  });
  assert.equal(result.acceptedForReview, true);
  assert.equal(result.status, "owner_accepted_pending_publication");
  assert.equal(result.package.observation.observedAt, phoneMinute);
  assert.equal(result.package.originals[0].capturedAt, "2026-10-10T13:58-04:00");
});

test("unknown line items, totals, and timezone remain unknown rather than blocking one-item acceptance", () => {
  const minimal = { ...base, observation: { date: "2026-10-10", context: "Phone screenshot supplied with owner publication instruction." }, visibleFacts: {} };
  const result = intakeOwnerSuppliedEvidence(minimal);
  assert.equal(result.acceptedForReview, true);
  assert.equal(result.package.observation.timezone, null);
  assert.deepEqual(result.package.visibleFacts, {});
  assert.ok(result.warnings.some((warning) => warning.code === "visible_facts_not_supplied"));
});

test("a non-original or altered attachment cannot enter the owner review lane", () => {
  const altered = intakeOwnerSuppliedEvidence({
    ...base,
    originals: [{ ...original, altered: true }],
  });
  const derived = intakeOwnerSuppliedEvidence({
    ...base,
    originals: [{ ...original, kind: "derived-montage" }],
  });
  assert.equal(altered.acceptedForReview, false);
  assert.ok(altered.errors.some((error) => error.code === "altered_attachment_not_eligible"));
  assert.equal(derived.acceptedForReview, false);
  assert.ok(derived.errors.some((error) => error.code === "original_kind_required"));
});

test("date and original hash remain mandatory, but timezone metadata is optional", () => {
  const result = intakeOwnerSuppliedEvidence({
    ...base,
    observation: { ...base.observation, date: "October 10" },
    originals: [{ ...original, sha256: "not-a-hash" }],
  });
  assert.equal(result.acceptedForReview, false);
  assert.ok(result.errors.some((error) => error.code === "observation_date_required"));
  assert.ok(result.errors.some((error) => error.code === "original_hash_invalid"));
});
