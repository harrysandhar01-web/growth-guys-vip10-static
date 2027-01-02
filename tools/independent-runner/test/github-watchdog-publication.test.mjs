import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bindPublication, bindDeployment, verifyOwnerSiteSnapshot } from '../lib/github-watchdog-publication.mjs';
import { SITES, OWNER } from '../lib/github-watchdog.mjs';
const sha = 'a'.repeat(40), snapshot = 'b'.repeat(40);
function fixture(profile='vip10') {
  const site=SITES[profile], accepted={validated:true,profile,sourceRunId:'10',sourceSha:sha,packageSha256:'c'.repeat(64),recordReference:`${profile}-event`,observedAt:'2026-12-17T04:02:00.000Z'};
  const run={id:20,repository:{full_name:site.repository},head_repository:{full_name:site.repository},head_branch:'main',head_sha:sha,path:'.github/workflows/automated-checkout-publish.yml',status:'completed',conclusion:'success',actor:{login:OWNER},triggering_actor:{login:OWNER}};
  const artifact={id:3,expired:false,name:`automated-publication-receipts-${profile}-20`,workflow_run:{id:20,head_sha:sha,head_branch:'main'}};
  const id=`${profile}-checkout-20261217040200-20`;
  const source={status:'authenticated_automated_source_verified',profile,code:site.code,repository:site.repository,owner:OWNER,sourceRunId:'10',sourceRevision:sha,packageSha256:accepted.packageSha256,eventKey:accepted.recordReference,observedAt:accepted.observedAt};
  const execution={repository:site.repository,site:site.code,workflow_run_id:'20',job_status:'success',public_readback_confirmed:true,source_commit:snapshot,deployment_url:site.origin+'/'};
  const readback={site:site.code,canonical_origin:site.origin,publication_status:'live_publication_confirmed',current_record_reference:id,observed_at:accepted.observedAt,workflow_run_id:'20',source_commit:sha,confirmed_at:'2026-12-17T04:10:00.000Z',primary_surface_checklist:Array.from({length:13},(_,i)=>({status:'match',record_reference:id,observed_at:accepted.observedAt,url:site.origin+'/surface'+i})),evidence_readback:{status:'match',record_reference:id},api_alias_cache_readbacks:[{status:'match'}],declared_route_variant_readbacks:[{status:'match'}],exhaustive_public_asset_readbacks:[{status:'match'}]};
  const files=()=>Object.fromEntries([['operations/automated-source.json',source],['artifacts/publication-execution-receipt.json',execution],['deployment-readback-receipt.json',readback]].map(([p,v])=>[p,Buffer.from(JSON.stringify(v))]));
  return {profile,accepted,run,artifact,source,execution,readback,files};
}
for(const profile of ['vip10','growth10']) {
  test(profile+': exact source binds to correct published ID rather than evidence event ID',()=>{const f=fixture(profile),p=bindPublication(profile,f.run,f.artifact,f.files(),f.accepted);assert.equal(p.recordReference,`${profile}-checkout-20261217040200-20`);assert.equal(p.sourceRunId,'10');});
  for(const [name,mutate] of [
    ['wrong coupon',f=>f.source.code=profile==='vip10'?'GROWTH10':'VIP10'],
    ['wrong source',f=>f.source.sourceRunId='11'],
    ['wrong package',f=>f.source.packageSha256='d'.repeat(64)],
    ['failed deployment',f=>f.execution.job_status='failure'],
    ['expired artifact',f=>f.artifact.expired=true],
    ['old record',f=>f.readback.current_record_reference='old'],
    ['missing full variants',f=>f.readback.declared_route_variant_readbacks=[]],
    ['incomplete primary',f=>f.readback.primary_surface_checklist.pop()],
    ['wrong readback SHA',f=>f.readback.source_commit=snapshot]
  ]) test(profile+': rejects '+name,()=>{const f=fixture(profile);mutate(f);assert.throws(()=>bindPublication(profile,f.run,f.artifact,f.files(),f.accepted));});
}
test('actual deployment requires exact publisher-run status log URL',async()=>{const f=fixture(),p=bindPublication(f.profile,f.run,f.artifact,f.files(),f.accepted);const api=async endpoint=>endpoint.includes('/statuses')?[{state:'success',log_url:`https://github.com/${SITES.vip10.repository}/actions/runs/20/job/30`,created_at:'2026-12-17T04:09:00Z'}]:[{id:9,sha,environment:'github-pages'}];assert.equal((await bindDeployment(api,'vip10',p)).deploymentId,'9');});
test('another run deployment never resolves incident',async()=>{const f=fixture(),p=bindPublication(f.profile,f.run,f.artifact,f.files(),f.accepted);await assert.rejects(bindDeployment(async e=>e.includes('/statuses')?[{state:'success',log_url:'https://github.com/wrong/actions/runs/99/job/30'}]:[{id:9,sha,environment:'github-pages'}],'vip10',p),/unique_successful/);});
test('snapshot source must descend from exact publisher source',async()=>{await assert.rejects(verifyOwnerSiteSnapshot({api:async()=>({status:'diverged'}),profile:'vip10',publication:{deploymentId:'9',snapshotSha:snapshot,publisherHeadSha:sha},archiveFiles:()=>{throw Error('must_not_extract');}}),/not_source_descendant/);});
test('full snapshot executes existing validators and retains fresh receipt only',async()=>{const f=fixture(),p={...bindPublication(f.profile,f.run,f.artifact,f.files(),f.accepted),deploymentId:'9'};const current={record_reference:p.recordReference,code:'VIP10',observed_at:p.observedAt};let calls=0;const result=await verifyOwnerSiteSnapshot({profile:'vip10',publication:p,api:async e=>e.includes('/compare/')?{status:'ahead'}:Buffer.from('isolated-owner-source-fixture'),archiveFiles:()=>({'owner/public/api/current-record.json':Buffer.from(JSON.stringify(current))}),execute:(_node,args,opts)=>{calls++;if(args[0].includes('confirm-live'))fs.writeFileSync(opts.cwd+'/deployment-readback-receipt.json',JSON.stringify({publication_status:'live_publication_confirmed',current_record_reference:p.recordReference,observed_at:p.observedAt,source_commit:snapshot,confirmed_at:'2026-12-17T04:11:00Z'}));}});assert.equal(calls,2);assert.equal(result.verified,true);assert.equal(result.snapshotSha,snapshot);});
