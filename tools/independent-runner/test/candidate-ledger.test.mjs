import test from "node:test";
import assert from "node:assert/strict";
import { createReviewCandidate } from "../lib/control-core.mjs";
import { CandidateLedger } from "../lib/candidate-ledger.mjs";

const baseInput = {
  profileId: "growth10",
  code: "GROWTH10",
  observedAt: "2026-10-11T04:02:00Z",
  lineItems: [{ name: "SS-31 50mg", quantity: 1, unitPrice: 150 }],
  totals: { currency: "CAD", subtotal: 150, discount: 15, tax: 0, total: 135 },
  evidence: {
    kind: "original-screenshot",
    sha256: "ef7cc11189e7e52b425cacace56ae73c909a8ea002fa160276c0a7bbfe3dae15",
    url: "https://evidence.example/growth10/ss31.jpg",
    capturedAt: "2026-10-11T04:02:00Z",
  },
  provenance: {
    source: "owner-supplied",
    ownerAttestation: true,
    observationContext: "Original retained checkout-cart screenshot supplied by the owner.",
  },
};

function candidate() {
  const result = createReviewCandidate(baseInput);
  assert.equal(result.acceptedForReview, true);
  return result.candidate;
}

function ledger() {
  return new CandidateLedger({ clock: () => new Date("2026-10-11T05:00:00Z") });
}

test("staging the same profile/event/evidence package is idempotent", () => {
  const l = ledger();
  const first = l.stage(candidate());
  const second = l.stage(candidate());
  assert.equal(first.ok, true);
  assert.equal(first.idempotent, false);
  assert.equal(second.ok, true);
  assert.equal(second.idempotent, true);
  assert.equal(l.list("growth10").length, 1);
});

test("a conflicting evidence hash cannot reuse an isolated event key", () => {
  const l = ledger();
  const original = candidate();
  l.stage(original);
  const conflict = { ...original, evidenceHash: "a".repeat(64) };
  const result = l.stage(conflict);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "event_key_conflicts_with_different_evidence");
});

test("an owner-review candidate cannot publish before an explicit matching acceptance receipt", () => {
  const l = ledger();
  const c = candidate();
  l.stage(c);
  const result = l.markPublished(c, { url: "https://growthguysgrowth10.ca/verification-archive", publishedAt: "2026-10-11T05:10:00Z" });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "acceptance_required_before_publication");
});

test("acceptance requires a receipt that matches profile, event key, and code", () => {
  const l = ledger();
  const c = candidate();
  l.stage(c);
  const result = l.accept(c, {
    profileId: "vip10",
    eventKey: c.eventKey,
    code: "VIP10",
    accepted: true,
    publishedAt: "2026-10-11T05:10:00Z",
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "profile_mismatch");
});

test("the lifecycle requires accepted then published then matching read-back", () => {
  const l = ledger();
  const c = candidate();
  l.stage(c);
  const accepted = l.accept(c, {
    profileId: "growth10",
    eventKey: c.eventKey,
    code: "GROWTH10",
    accepted: true,
    publishedAt: "2026-10-11T05:10:00Z",
  });
  assert.equal(accepted.ok, true);

  const published = l.markPublished(c, {
    url: "https://growthguysgrowth10.ca/verification-archive",
    publishedAt: "2026-10-11T05:10:00Z",
  });
  assert.equal(published.ok, true);

  const wrongReadback = l.markReadbackConfirmed(c, {
    profileId: "vip10",
    eventKey: c.eventKey,
    passed: true,
    checkedAt: "2026-10-11T05:11:00Z",
  });
  assert.equal(wrongReadback.ok, false);
  assert.equal(wrongReadback.reason, "readback_identity_or_success_invalid");

  const goodReadback = l.markReadbackConfirmed(c, {
    profileId: "growth10",
    eventKey: c.eventKey,
    passed: true,
    checkedAt: "2026-10-11T05:11:00Z",
  });
  assert.equal(goodReadback.ok, true);
  assert.equal(goodReadback.entry.state, "readback_confirmed");
});

test("a rejected candidate remains retained privately and cannot be accepted later", () => {
  const l = ledger();
  const c = candidate();
  l.stage(c);
  const rejected = l.reject(c, "same_run_provenance_not_established");
  assert.equal(rejected.ok, true);
  assert.equal(rejected.entry.state, "rejected");
  const accepted = l.accept(c, {
    profileId: "growth10",
    eventKey: c.eventKey,
    code: "GROWTH10",
    accepted: true,
    publishedAt: "2026-10-11T05:10:00Z",
  });
  assert.equal(accepted.ok, false);
  assert.equal(accepted.reason, "candidate_not_reviewable");
});
