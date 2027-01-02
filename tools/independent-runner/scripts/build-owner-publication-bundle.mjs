import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const [profile, manifestPath, approvalPath, outputDir, existingFeedPath] = process.argv.slice(2);
const expected = { vip10: "VIP10", growth10: "GROWTH10" };
const targetRepos = {
  vip10: "harrysandhar01-web/growth-guys-vip10-static",
  growth10: "harrysandhar01-web/growth-guys-growth10-static",
};
if (!expected[profile] || !manifestPath || !approvalPath || !outputDir) {
  throw new Error("usage: node build-owner-publication-bundle.mjs <profile> <manifest> <approval> <output>");
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const approval = JSON.parse(fs.readFileSync(approvalPath, "utf8"));
const manifestSha256 = crypto.createHash("sha256").update(fs.readFileSync(manifestPath)).digest("hex");
if (manifest.profileId !== profile || manifest.code !== expected[profile]) throw new Error("site_code_mismatch");
if (manifest.source !== "owner-supplied" || manifest.ownerAttestation !== true) throw new Error("owner_attestation_required");
if (approval.approved !== true || approval.profileId !== profile) throw new Error("explicit_owner_approval_required");
if (approval.targetRepository !== targetRepos[profile]) throw new Error("target_repository_mismatch");
if (approval.candidateManifestSha256 !== manifestSha256) throw new Error("candidate_manifest_hash_mismatch");
if (!/^[a-z0-9]+-observed-\d{8}-\d{6}$/.test(approval.recordReference ?? "")) throw new Error("record_reference_invalid");
const facts = manifest.visibleFacts;
const totals = facts?.totals ?? {};
const publicRecord = {
  recordReference: approval.recordReference,
  profileId: profile,
  code: manifest.code,
  observedDate: manifest.observation.date,
  observedAt: manifest.observation.observedAt ?? null,
  product: facts.lineItems,
  currency: totals.currency,
  subtotal: totals.subtotal,
  discount: totals.discount,
  total: totals.total,
  paymentCompleted: false,
  sourceLabel: "Owner-approved cart-only observation",
};
const existingFeed = existingFeedPath && fs.existsSync(existingFeedPath) ? JSON.parse(fs.readFileSync(existingFeedPath, "utf8")) : [];
if (!Array.isArray(existingFeed)) throw new Error("existing_feed_invalid");
const feed = existingFeed.filter((entry) => entry?.recordReference !== publicRecord.recordReference);
feed.push(publicRecord);
feed.sort((a, b) => String(a.observedDate).localeCompare(String(b.observedDate)));
const out = path.resolve(outputDir);
fs.mkdirSync(path.join(out, "api"), { recursive: true });
fs.mkdirSync(path.join(out, "verification-archive", approval.recordReference), { recursive: true });
fs.writeFileSync(path.join(out, "api", "current-record.json"), JSON.stringify(publicRecord, null, 2) + "\n");
fs.writeFileSync(path.join(out, "verification-feed.json"), JSON.stringify(feed, null, 2) + "\n");
fs.writeFileSync(path.join(out, "verification-archive", approval.recordReference, "record.json"), JSON.stringify(publicRecord, null, 2) + "\n");
fs.writeFileSync(path.join(out, "PREPUBLICATION_BUNDLE.json"), JSON.stringify({ profileId: profile, targetRepository: targetRepos[profile], recordReference: approval.recordReference, candidateManifestSha256: manifestSha256, ownerApproved: true, publicationState: "prepared_not_published", generatedAt: new Date().toISOString() }, null, 2) + "\n");
console.log(JSON.stringify({ profile, targetRepository: targetRepos[profile], files: 4, recordReference: approval.recordReference }, null, 2));
