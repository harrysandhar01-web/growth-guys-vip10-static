import test from 'node:test';
import assert from 'node:assert/strict';
import {assessPublicationCompletion} from './publication-completion.mjs';
const current={code:'VIP10',status:'Verified at Checkout',verification_date:'2026-12-20',verification_date_precision:'date',record_reference:'vip10-confirmation-20261220',record_url:'/owner-records/vip10-confirmation-20261220/'};
const env={GITHUB_RUN_ID:'123',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:'a'.repeat(40),PUBLICATION_DEPLOYMENT_OUTCOME:'success',PUBLICATION_READBACK_OUTCOME:'success'};
const receipt=()=>({site:'VIP10',canonical_origin:'https://growthguysvip10.ca',publication_status:'live_publication_confirmed',workflow_run_id:'123',workflow_run_attempt:'1',source_commit:env.GITHUB_SHA,current_record_reference:current.record_reference,observed_at:null,verification_date:current.verification_date,verification_date_precision:'date',confirmation_record_url:current.record_url+'record.json',confirmed_at:new Date(Date.now()-1000).toISOString(),evidence_readback:{status:'date_only_archive_match',url:'https://growthguysvip10.ca'+current.record_url+'record.json',historical_originals_checked:24,historical_originals_total:24},...Object.fromEntries(['primary_surface_checklist','api_alias_cache_readbacks','declared_route_variant_readbacks','exhaustive_public_asset_readbacks'].map(key=>[key,[{status:'match',variants:[{status:'match'}]}]]))});
test('date-only completion requires exact date identity archive and retained original readbacks without an observation instant',()=>{
 assert.equal(assessPublicationCompletion(env,receipt(),current).confirmed,true);
 for(const patch of [{verification_date:'2026-12-19'},{observed_at:'2026-12-20T00:00:00Z'},{source_commit:'b'.repeat(40)},{confirmation_record_url:'/wrong'},{verification_date_precision:'seconds'}])assert.equal(assessPublicationCompletion(env,{...receipt(),...patch},current).confirmed,false);
 const bad=receipt();bad.evidence_readback.historical_originals_checked=23;assert.equal(assessPublicationCompletion(env,bad,current).confirmed,false);
 assert.equal(assessPublicationCompletion({...env,PUBLICATION_DEPLOYMENT_OUTCOME:'failure'},receipt(),current).confirmed,false);
 assert.equal(assessPublicationCompletion(env,receipt(),{...current,product:'invented'}).confirmed,false);
});
