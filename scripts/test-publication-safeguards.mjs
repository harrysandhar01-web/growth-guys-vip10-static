// Offline only: real retained evidence, isolated trees and injected own-site responses.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { assessPublicationCompletion } from './publication-completion.mjs';
import { assessFreshCheckout, verifyPublicationFreshness, vancouverDate } from './verify-publication-freshness.mjs';
import { resolveManualCartRequest } from './resolve-manual-cart-request.mjs';
import { readManualCheckout } from './read-manual-checkout.mjs';
const root = process.cwd();
const current = JSON.parse(fs.readFileSync('public/owner-records/vip10-checkout-20261216052600-49727167244/record.json'));
const cartId = 'vip10-cart-6e3b85d025603a4004543c4e';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const gateEnv = { GITHUB_RUN_ID:'123', GITHUB_RUN_ATTEMPT:'2', GITHUB_SHA:'a'.repeat(40), PUBLICATION_DEPLOYMENT_OUTCOME:'success', PUBLICATION_READBACK_OUTCOME:'success' };
const readback = () => ({ site:'VIP10', canonical_origin:'https://growthguysvip10.ca', publication_status:'live_publication_confirmed', workflow_run_id:'123', workflow_run_attempt:'2', source_commit:'a'.repeat(40), current_record_reference:current.record_reference, observed_at:current.observed_at, confirmed_at:new Date(Date.now()-1000).toISOString(), evidence_readback:{status:'match',url:'https://growthguysvip10.ca'+current.evidence_url}, ...Object.fromEntries(['primary_surface_checklist','api_alias_cache_readbacks','declared_route_variant_readbacks','exhaustive_public_asset_readbacks'].map(k=>[k,[{status:'match',variants:[{status:'match'}]}]])) });
function isolated(callback) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),'vip10-publication-safeguard-'));
  try {
    for (const dir of ['public','scripts','operations']) fs.cpSync(path.join(root,dir),path.join(temp,dir),{recursive:true});
    process.chdir(temp);
    for(const rel of ['public/api/current-record.json','public/owner-records/current.json'])fs.writeFileSync(rel,JSON.stringify(current,null,2)+'\n');
    fs.writeFileSync('public/owner-publication-state.json',JSON.stringify({profile:'vip10',code:'VIP10',latest:current.record_reference,observedAt:current.observed_at,submittedAt:current.published_at}));
    fs.writeFileSync('operations/manual-cart-observation.json',JSON.stringify({site:'VIP10',owner_confirmed:true,source_observation:'operations/manual-relay/cart-20261218.json',original_sha256:'6e3b85d025603a4004543c4eae8de588a45071379968abbd930cf91912d493b2'}));
    callback(temp);
  } finally { process.chdir(root); fs.rmSync(temp,{recursive:true,force:true}); }
}
function protectedSnapshot() {
  const files = ['public/api/current-record.json','public/owner-records/current.json','public/owner-publication-state.json','operations/accepted-checkout.json','operations/manual-relay/cart-20261218.json','operations/manual-checkout/2026-12-16-vip10-motsc/observation.json','operations/manual-checkout/2026-12-16-vip10-motsc/checkout.jpg', 'public/evidence/manual-cart-20261218-vip10/original.jpg', 'public/owner-records/'+cartId+'/record.json', 'public/owner-records/'+current.record_reference+'/record.json'];
  return Object.fromEntries(files.map(f=>[f,hash(fs.readFileSync(f))]));
}
test('required success needs exact receipt and deployment/readback stages',()=>{
  assert.equal(assessPublicationCompletion(gateEnv,readback(),current).confirmed,true);
  assert.equal(assessPublicationCompletion(gateEnv,null,current).confirmed,false);
  for(const stage of ['PUBLICATION_DEPLOYMENT_OUTCOME','PUBLICATION_READBACK_OUTCOME']) for(const status of ['', 'skipped','failure','cancelled']) assert.equal(assessPublicationCompletion({...gateEnv,[stage]:status},readback(),current).confirmed,false);
  assert.equal(assessPublicationCompletion({...gateEnv,PUBLICATION_RECORD_OUTCOME:'skipped'},readback(),current).confirmed,false);
});
for(const field of ['site','canonical_origin','workflow_run_id','workflow_run_attempt','source_commit','current_record_reference','observed_at']) test('receipt cannot be reused with mismatched '+field,()=>{
  const r=readback();r[field]='wrong';assert.equal(assessPublicationCompletion(gateEnv,r,current).confirmed,false);
});
test('missing, empty, failed and partial live audits do not confirm',()=>{
  for(const field of ['primary_surface_checklist','api_alias_cache_readbacks','declared_route_variant_readbacks','exhaustive_public_asset_readbacks']) for(const value of [undefined,[],[{status:'unconfirmed'}],[{status:'match',variants:[{status:'unconfirmed'}]}]]) {const r=readback();r[field]=value;assert.equal(assessPublicationCompletion(gateEnv,r,current).confirmed,false);}
  const r=readback();r.evidence_readback.status='not_provided';assert.equal(assessPublicationCompletion(gateEnv,r,current).confirmed,false);
  assert.equal(assessPublicationCompletion({...gateEnv,PUBLICATION_REQUIRED:'false'},null,null).confirmed,false);
});
function freshInput() { return {expectedDate:vancouverDate(current.observed_at),expected:current,current,detail:current,home:current.record_reference+' '+current.product_name+' '+current.total_cad,archive:current.record_url,feed:{records:[{recordReference:current.record_reference,status:'accepted'}]},evidenceHash:current.evidence_sha256,aliases:[current,current,current]}; }
test('a current checkout with independently matching evidence and projections passes freshness',()=>assert.deepEqual(assessFreshCheckout(freshInput()).failures,[]));
test('retained Dec16 checkout cannot satisfy Dec18 Vancouver requirement',()=>{
  const result=assessFreshCheckout({...freshInput(),expectedDate:'2026-12-18'});assert.equal(result.status,'required_checkout_not_current');assert.ok(result.failures.includes('current:stale_checkout_date'));assert.equal(result.daily_checkout_acceptance_claimed,false);
});
test('cart-only original cannot satisfy successful checkout freshness',()=>{
  const cart=JSON.parse(fs.readFileSync('public/owner-records/'+cartId+'/record.json'));const result=assessFreshCheckout({...freshInput(),expectedDate:'2026-12-18',current:cart,detail:cart});assert.ok(result.failures.includes('current:successful_checkout_missing'));
});
test('freshness rejects wrong evidence, missing surfaces, accepted feed and aliases',()=>{
  for(const patch of [{evidenceHash:'0'.repeat(64)},{home:''},{archive:''},{feed:{records:[]}},{aliases:[]},{current:{...current,total_cad:'0.00'}}]) assert.notEqual(assessFreshCheckout({...freshInput(),...patch}).failures.length,0);
});
test('read-only freshness transport requests exact own-site surfaces with uncached responses only', async()=>{
  const calls=[];
  const request=async (url,options)=>{
    assert.equal(url.origin,'https://growthguysvip10.ca');assert.equal(options.redirect,'manual');assert.equal(options.headers['Cache-Control'],'no-cache, no-store');calls.push(url.pathname);
    let body;
    if(url.pathname===current.evidence_url)body=fs.readFileSync('public'+current.evidence_url);
    else if(url.pathname==='/')body=freshInput().home;
    else if(url.pathname==='/verification-archive/')body=current.record_url;
    else if(url.pathname==='/verification-feed.json')body=JSON.stringify(freshInput().feed);
    else body=JSON.stringify(current);
    return {status:200,url:url.href,arrayBuffer:async()=>Buffer.from(body)};
  };
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vip10-freshness-fixture-'));
  fs.mkdirSync(path.join(temp,'api'));fs.writeFileSync(path.join(temp,'api/current-record.json'),JSON.stringify(current));
  try {const result=await verifyPublicationFreshness({publicRoot:temp,expectedDate:vancouverDate(current.observed_at),request});assert.deepEqual(result.failures,[]);assert.equal(calls.length,9);assert.equal(result.daily_checkout_acceptance_claimed,false);}
  finally {fs.rmSync(temp,{recursive:true,force:true});}
});
test('immutable original cart pointer resolves date-only Toronto scope, quantity and unknown shipping idempotently',()=>isolated(()=>{
  const before=protectedSnapshot();const one=resolveManualCartRequest();assert.deepEqual(resolveManualCartRequest(),one);assert.equal(one.OBSERVED_EASTERN,'2026-12-18');assert.equal(one.OBSERVATION_TIMEZONE,'America/Toronto');assert.equal(one.QUANTITY,'1');assert.equal(one.DISPLAYED_SHIPPING,'Calculated at checkout');assert.equal(one.DISPLAYED_TOTAL,'36.00');assert.deepEqual(protectedSnapshot(),before);
}));
test('cart pointer rejects changed original hash or checkout promotion metadata',()=>isolated(()=>{
  const pointer='operations/manual-cart-observation.json';const original=fs.readFileSync(pointer);let r=JSON.parse(original);r.original_sha256='0'.repeat(64);fs.writeFileSync(pointer,JSON.stringify(r));assert.throws(()=>resolveManualCartRequest(),/original_identity_mismatch/);fs.writeFileSync(pointer,original);
  const source='operations/manual-relay/cart-20261218.json';r=JSON.parse(fs.readFileSync(source));r.observation_scope='checkout';fs.writeFileSync(source,JSON.stringify(r));assert.throws(()=>resolveManualCartRequest(),/scope_or_original_precision/);
}));
test('manual checkout reuse validates original hash and immutable values, not image identity alone',()=>isolated(()=>{
  const file='operations/manual-checkout/2026-12-16-vip10-motsc/observation.json';assert.equal(readManualCheckout(file,'VIP10',current).reused,true);
  for(const patch of [{total_cad:'0.00'},{quantity:1},{observed_at:'2026-12-17T05:26:00.000Z'},{evidence_sha256:'0'.repeat(64)},{observation_type:'cart'}])assert.throws(()=>readManualCheckout(file,'VIP10',{...current,...patch}),/already_current_evidence_mismatch/);
  const r=JSON.parse(fs.readFileSync(file));r.source_image_sha256='0'.repeat(64);fs.writeFileSync(file,JSON.stringify(r));assert.throws(()=>readManualCheckout(file,'VIP10',current),/original_image_hash_mismatch/);
}));
test('retained valid checkout recovery repairs derived aliases without changing any original timestamp or hash',()=>isolated(temp=>{
  const before=protectedSnapshot();fs.writeFileSync('public/current-record.json','{}\n');fs.writeFileSync('public/api/current-record','{}\n');
  const env={...process.env,SITE_PROFILE:'vip10',EVIDENCE_PACKAGE:'operations/manual-checkout/2026-12-16-vip10-motsc/observation.json',GITHUB_ACTIONS:'true',GITHUB_ACTOR:'harrysandhar01-web',GITHUB_REF:'refs/heads/main',OWNER_CONFIRMED:'true',OWNER_REASON:'Recover retained original publication without merchant activity',GITHUB_RUN_ID:'123',GITHUB_OUTPUT:path.join(temp,'outputs')};
  for(let i=0;i<2;i++) {const result=spawnSync(process.execPath,['scripts/owner-checkout-publish.mjs'],{env,encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.match(result.stdout,/existing_accepted_record_reused/);assert.deepEqual(protectedSnapshot(),before);assert.deepEqual(JSON.parse(fs.readFileSync('public/current-record.json')),current);}
}));
test('manual republish retains original current, accepted archive, evidence and publication dates',()=>isolated(temp=>{
  const before=protectedSnapshot();const at=new Date(current.observed_at);const parts=Object.fromEntries(new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Toronto',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(at).map(p=>[p.type,p.value]));
  const env={...process.env,SITE_PROFILE:'vip10',GITHUB_ACTOR:'harrysandhar01-web',OWNER_CONFIRMED:'true',PUBLICATION_MODE:'republish',OBSERVATION_SCOPE:'checkout-payment-screen',OWNER_REASON:'Republish original retained accepted record without mutation',OBSERVED_EASTERN:`${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`,OBSERVED_ISO:current.observed_at,GITHUB_OUTPUT:path.join(temp,'outputs')};
  let result=spawnSync(process.execPath,['scripts/owner-manual-publish.mjs'],{env,encoding:'utf8'});assert.equal(result.status,0,result.stderr);assert.deepEqual(protectedSnapshot(),before);
  result=spawnSync(process.execPath,['scripts/owner-manual-publish.mjs'],{env:{...env,DISPLAYED_TOTAL:'0.00'},encoding:'utf8'});assert.notEqual(result.status,0);assert.deepEqual(protectedSnapshot(),before);
}));
test('missing live proof changes successful required diagnostics to failure and still saves artifact',()=>isolated(()=>{
  spawnSync('git',['init','-q']);spawnSync('git',['-c','user.name=Offline','-c','user.email=offline@example.invalid','commit','--allow-empty','-qm','fixture']);
  const result=spawnSync(process.execPath,['scripts/write-publication-execution-receipt.mjs'],{env:{...process.env,...gateEnv,GITHUB_REPOSITORY:'harrysandhar01-web/growth-guys-vip10-static',PUBLICATION_JOB_STATUS:'success'},encoding:'utf8'});assert.notEqual(result.status,0);const receipt=JSON.parse(fs.readFileSync('artifacts/publication-execution-receipt.json'));assert.equal(receipt.job_status,'failure');assert.equal(receipt.public_readback_confirmed,false);assert.equal(receipt.daily_checkout_acceptance_claimed,false);
}));
test('freshness rejects off-site redirects before contacting the merchant', async()=>{
  const calls=[];
  const request=async url=>{calls.push(url.origin);return {status:302,url:url.href,headers:{get:()=> 'https://growthguys.com/checkout/'}};};
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'vip10-redirect-fixture-'));
  fs.mkdirSync(path.join(temp,'api'));fs.writeFileSync(path.join(temp,'api/current-record.json'),JSON.stringify(current));
  try {await assert.rejects(verifyPublicationFreshness({publicRoot:temp,request}),/own_site_redirect_only/);}
  finally {fs.rmSync(temp,{recursive:true,force:true});}
  assert.ok(calls.length>0);assert.ok(calls.every(host=>host==='https://growthguysvip10.ca'));
});
