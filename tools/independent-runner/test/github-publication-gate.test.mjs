import test from "node:test";
import assert from "node:assert/strict";
import { checkPublicationReadiness, hashCandidate, DESTINATIONS } from "../lib/github-publication-gate.mjs";

for (const profileId of ["vip10","growth10"]) {
 test(profileId+" destination is locked and unsigned candidates cannot publish",()=>{
  const site=DESTINATIONS[profileId];
  const candidate={acceptedForReview:true,publication:{state:"not_published"},profileId,code:site.code,observation:{observedAt:"2026-10-18T15:00:00Z"}};
  const approval={candidateSha256:hashCandidate(candidate),profileId,code:site.code,decision:"approve",approvedBy:"owner",independentVisualReview:true};
  const request={candidate,approval,targetRepository:site.repo};
  assert.equal(checkPublicationReadiness({...request}).reason,"github_environment_approval_required");
  assert.equal(checkPublicationReadiness({...request,targetRepository:DESTINATIONS[profileId==="vip10"?"growth10":"vip10"].repo,environmentApproved:true}).reason,"destination_not_site_specific");
  assert.equal(checkPublicationReadiness({...request,approval:{...approval,candidateSha256:"0".repeat(64)},environmentApproved:true}).reason,"candidate_digest_mismatch");
  assert.equal(checkPublicationReadiness({...request,approval:{...approval,independentVisualReview:false},environmentApproved:true}).reason,"independent_visual_review_required");
  assert.equal(checkPublicationReadiness({...request,environmentApproved:true}).ready,true);
 });
}
