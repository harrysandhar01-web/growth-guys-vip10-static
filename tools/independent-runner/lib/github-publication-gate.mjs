import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const DESTINATIONS = Object.freeze({
  vip10: Object.freeze({ code: "VIP10", repo: "harrysandhar01-web/growth-guys-vip10-static", origin: "https://growthguysvip10.ca" }),
  growth10: Object.freeze({ code: "GROWTH10", repo: "harrysandhar01-web/growth-guys-growth10-static", origin: "https://growthguysgrowth10.ca" }),
});
const SHA256 = /^[a-f0-9]{64}$/;
export function hashCandidate(candidate) {
  return createHash("sha256").update(JSON.stringify(candidate)).digest("hex");
}
/**
 * A pure permission gate for a future GitHub publication adapter. This cannot
 * independently authorize publication: the future workflow MUST require GitHub
 * environment approval from a configured owner reviewer (not self-attestation)
 * and restrict its destination token to the designated repository.
 */
export function checkPublicationReadiness({ candidate, approval, targetRepository, environmentApproved = false }) {
  const deny = reason => ({ ready: false, reason, destination: null });
  if (!candidate?.acceptedForReview || candidate?.publication?.state !== "not_published") return deny("candidate_not_reviewable");
  const site = DESTINATIONS[candidate.profileId];
  if (!site || candidate.code !== site.code) return deny("site_code_mismatch");
  if (targetRepository !== site.repo) return deny("destination_not_site_specific");
  if (!SHA256.test(approval?.candidateSha256 ?? "") || approval.candidateSha256 !== hashCandidate(candidate)) return deny("candidate_digest_mismatch");
  if (approval?.profileId !== candidate.profileId || approval?.code !== candidate.code) return deny("approval_site_mismatch");
  if (approval?.decision !== "approve" || typeof approval?.approvedBy !== "string" || !approval.approvedBy.trim()) return deny("explicit_owner_approval_required");
  if (environmentApproved !== true) return deny("github_environment_approval_required");
  if (!candidate.observation?.observedAt) return deny("exact_observation_timestamp_required");
  if (typeof approval?.independentVisualReview !== "boolean" || approval.independentVisualReview !== true) return deny("independent_visual_review_required");
  return {ready:true,reason:"permission_gate_passed_not_published",destination:site.repo,canonicalOrigin:site.origin};
}
