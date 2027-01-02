import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { validateLocalPackage } from "../scripts/validate-owner-package.mjs";

function fixture(profile = "vip10") {
 const dir=mkdtempSync(join(tmpdir(),"owner-intake-"));
 const bytes=Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),Buffer.alloc(64,42)]);
 writeFileSync(join(dir,"original.png"),bytes);
 const code=profile==="vip10"?"VIP10":"GROWTH10";
 const manifest={
   profileId:profile,code,source:"owner-supplied",ownerAttestation:true,
   observation:{date:"2026-10-18",timezone:"America/Vancouver",context:"Owner cart-only observation"},
   originals:[{profileId:profile,code,kind:"original-screenshot",isOriginal:true,altered:false,filename:"original.png",sha256:createHash("sha256").update(bytes).digest("hex"),capturedAt:"2026-10-18T12:00:00Z"}],
   visibleFacts:{lineItems:[{name:"Sample product",quantity:2,unitPrice:50}],totals:{currency:"CAD",subtotal:100,discount:10,tax:0,total:90},codeDisplayed:code,reviewedAgainstOriginal:true}
 };
 return {dir,manifest,cleanup:()=>rmSync(dir,{recursive:true,force:true})};
}
test("both profiles generate review-only output",()=>{
 for(const p of ["vip10","growth10"]){const f=fixture(p);try{
  const x=validateLocalPackage(f.manifest,f.dir);
  assert.equal(x.acceptedForReview,true);
  assert.equal(x.publication.state,"not_published");
 }finally{f.cleanup()}}
});
test("valid two-decimal GROWTH10 totals survive floating-point normalization",()=>{
 const f=fixture("growth10");try{
  f.manifest.visibleFacts.totals={currency:"CAD",subtotal:70,discount:19.6,tax:0,shipping:20,total:70.4};
  f.manifest.visibleFacts.lineItems=[{name:"Aromasin",quantity:1,unitPrice:70}];
  const x=validateLocalPackage(f.manifest,f.dir);
  assert.equal(x.acceptedForReview,true);
 }finally{f.cleanup()}
});
test("cross-site identity, wrong math, derived flag, and altered file hash all fail",()=>{
 const f=fixture();try{
  const copy=()=>structuredClone(f.manifest);
  let m=copy();m.code="GROWTH10";assert.throws(()=>validateLocalPackage(m,f.dir),/profile_code_mismatch/);
  m=copy();m.originals[0].profileId="growth10";assert.throws(()=>validateLocalPackage(m,f.dir),/cross_site_evidence/);
  m=copy();m.visibleFacts.totals.total=89;assert.throws(()=>validateLocalPackage(m,f.dir),/cart_arithmetic_mismatch/);
  m=copy();m.originals[0].derived=true;assert.throws(()=>validateLocalPackage(m,f.dir),/original_attestation_required/);
  writeFileSync(join(f.dir,"original.png"),Buffer.alloc(80,1));
  assert.throws(()=>validateLocalPackage(copy(),f.dir),/original_hash_mismatch/);
 }finally{f.cleanup()}
});
test("missing independent visual attestation cannot enter review",()=>{
 const f=fixture();try{f.manifest.visibleFacts.reviewedAgainstOriginal=false;assert.throws(()=>validateLocalPackage(f.manifest,f.dir),/visual_review_attestation_required/)}finally{f.cleanup()}
});
