import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "gg-owner-e2e-"));
const validator = new URL("../scripts/validate-owner-package.mjs", import.meta.url).pathname;
const builder = new URL("../scripts/build-owner-publication-bundle.mjs", import.meta.url).pathname;

function run(profile, code, product, reference) {
  const packageDir = path.join(root, profile, "synthetic-owner-package");
  const reviewDir = path.join(root, profile, "review");
  const outputDir = path.join(root, profile, "public");
  fs.mkdirSync(packageDir, { recursive: true });
  const evidenceName = "synthetic-original.html";
  fs.writeFileSync(
    path.join(packageDir, evidenceName),
    `<html><body>SYNTHETIC FIXTURE ONLY ${code} ${product} cart evidence</body></html>`,
  );
  const evidenceHash = crypto.createHash("sha256")
    .update(fs.readFileSync(path.join(packageDir, evidenceName)))
    .digest("hex");
  const manifest = {
    schemaVersion: 1,
    profileId: profile,
    code,
    source: "owner-supplied",
    ownerAttestation: true,
    provenance: {
      source: "owner-supplied",
      ownerAttestation: true,
      observationContext: "Synthetic fixture only; no merchant route or live result",
    },
    observation: {
      date: "2026-10-19",
      timezone: "America/Vancouver",
      observedAt: "2026-10-19T13:00:00.000Z",
      context: "Synthetic fixture only; no merchant route or live result",
    },
    originals: [{
      kind: "original-page-state",
      filename: evidenceName,
      sha256: evidenceHash,
      capturedAt: "2026-10-19T13:00:00.000Z",
      profileId: profile,
      code,
      altered: false,
      derived: false,
      isOriginal: true,
    }],
    visibleFacts: {
      codeDisplayed: code,
      reviewedAgainstOriginal: true,
      lineItems: [{ name: product, quantity: 1, unitPrice: 100 }],
      totals: { currency: "CAD", subtotal: 100, discount: 10, tax: 0, shipping: 0, total: 90 },
    },
  };
  const manifestPath = path.join(packageDir, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  const validation = spawnSync(process.execPath, [validator, manifestPath, packageDir, path.join(reviewDir, "review-candidate.json")], { encoding: "utf8" });
  assert.equal(validation.status, 0, validation.stderr);
  const candidate = JSON.parse(fs.readFileSync(path.join(reviewDir, "review-candidate.json")));
  assert.equal(candidate.acceptedForReview, true);
  assert.equal(candidate.profileId, profile);
  assert.equal(candidate.code, code);
  assert.equal(candidate.publication.state, "not_published");

  const manifestHash = crypto.createHash("sha256").update(fs.readFileSync(manifestPath)).digest("hex");
  const approvalPath = path.join(root, profile, "approval.json");
  fs.writeFileSync(approvalPath, JSON.stringify({
    approved: true,
    profileId: profile,
    targetRepository: `harrysandhar01-web/growth-guys-${profile === "vip10" ? "vip10" : "growth10"}-static`,
    recordReference: reference,
    candidateManifestSha256: manifestHash,
  }, null, 2));
  const build = spawnSync(process.execPath, [builder, profile, manifestPath, approvalPath, outputDir], { encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  const bundle = JSON.parse(fs.readFileSync(path.join(outputDir, "PREPUBLICATION_BUNDLE.json")));
  assert.equal(bundle.profileId, profile);
  assert.equal(bundle.candidateManifestSha256, manifestHash);
  assert.equal(bundle.publicationState, "prepared_not_published");
  assert.equal(fs.existsSync(path.join(outputDir, "PUBLICATION_RECEIPT.json")), false);
  return { profile, code, reference };
}

test("synthetic VIP10 and GROWTH10 packages complete the safe A-to-Z prepublication path independently", () => {
  const results = [
    run("vip10", "VIP10", "Synthetic VIP10 product", "vip10-observed-20261019-130000"),
    run("growth10", "GROWTH10", "Synthetic GROWTH10 product", "growth10-observed-20261019-130001"),
  ];
  assert.deepEqual(results.map((result) => result.code), ["VIP10", "GROWTH10"]);
  assert.notEqual(results[0].reference, results[1].reference);
});
