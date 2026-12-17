import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { bindAcceptance, archiveFiles, inventory, collectSite } from '../lib/github-watchdog-collector.mjs';
import { classifySite, SITES } from '../lib/github-watchdog.mjs';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
// UTC fixture timestamps are retained observations/queue times, not a winter UTC-08 policy.
// Actual Vancouver is UTC-07 after March 8, 2026; see docs/vancouver-official-time-20261217.md.
const sha='a'.repeat(40);
function fixture(profile='vip10') {
 const code=SITES[profile].code;
 const run={id:123,path:'.github/workflows/automated-checkout-accept.yml',name:'Automated checkout acceptance (nonpublishing)',status:'completed',conclusion:'success',sourceAuthenticated:true,actor:{login:'harrysandhar01-web'},triggering_actor:{login:'harrysandhar01-web'},head_sha:sha};
 const screenshot=Buffer.from('fixture-bytes-not-live');const excerpt=Buffer.from('fixture-excerpt-not-live');const event=`${profile}-checkout-original`;const pkgPath=`public/evidence/${event}/checkout-package.json`;
 const pkg={schemaVersion:2,profile,site:code,code,event_key:event,observed_at:'2026-12-17T05:03:00Z',provenance:{repository:SITES[profile].repository,runId:'123',workflow:run.path,sourceRevision:sha},original_screenshot:{path:'checkout.png',sha256:hash(screenshot)},source_excerpt:{path:'checkout.html',sha256:hash(excerpt)}};
 const bytes=Buffer.from(JSON.stringify(pkg));
 const validation={status:'validated_checkout_candidate',profile,code,event_key:event,observed_at:pkg.observed_at,package_sha256:hash(bytes),screenshot_sha256:hash(screenshot)};
 const receipt={schemaVersion:2,status:'authoritative_acceptance',owner:'harrysandhar01-web',profile,site:code,code,publication_authorized:false,acceptance_workflow_run_id:'123',acceptance_source_revision:sha,acceptance_workflow_name:run.name,acceptance_artifact_name:'automated-checkout-acceptance',evidence_package:pkgPath,official_validation_receipt:`operations/automated-checkout/${event}/validation.json`,package_sha256:hash(bytes),event_key:event,observed_at:pkg.observed_at,screenshot_sha256:hash(screenshot)};
 const files={'operations/accepted-checkout.json':Buffer.from(JSON.stringify(receipt)),[pkgPath]:bytes,[receipt.official_validation_receipt]:Buffer.from(JSON.stringify(validation)),[`public/evidence/${event}/checkout.png`]:screenshot,[`public/evidence/${event}/checkout.html`]:excerpt};
 const artifact={id:9,name:'automated-checkout-acceptance',expired:false,workflow_run:{id:123,head_sha:sha,head_branch:'main'}};
 return {profile,run,artifact,files,receipt,pkg,pkgPath};
}
for(const profile of ['vip10','growth10']) {
 test(`${profile}: exact accepted original receipt/package/evidence binding passes in isolated fixture`,()=>{const f=fixture(profile);assert.equal(bindAcceptance(profile,f.run,f.artifact,f.files).validated,true);});
 test(`${profile}: corrupt original screenshot rejected`,()=>{const f=fixture(profile);f.files[`public/evidence/${f.pkg.event_key}/checkout.png`]=Buffer.from('corrupt');assert.throws(()=>bindAcceptance(profile,f.run,f.artifact,f.files),/integrity/);});
 test(`${profile}: fixture-marked package never eligible for production`,()=>{const f=fixture(profile);f.pkg.fixture=true;f.files[f.pkgPath]=Buffer.from(JSON.stringify(f.pkg));assert.throws(()=>bindAcceptance(profile,f.run,f.artifact,f.files),/provenance/);});
 test(`${profile}: artifact with wrong original SHA rejected`,()=>{const f=fixture(profile);assert.throws(()=>bindAcceptance(profile,f.run,{...f.artifact,workflow_run:{id:123,head_sha:'b'.repeat(40),head_branch:'main'}},f.files));});
 test(`${profile}: receipt cannot borrow opposite site's code`,()=>{const f=fixture(profile);f.receipt.code=profile==='vip10'?'GROWTH10':'VIP10';f.files['operations/accepted-checkout.json']=Buffer.from(JSON.stringify(f.receipt));assert.throws(()=>bindAcceptance(profile,f.run,f.artifact,f.files));});
 test(`${profile}: accepted original with missing official validator rejected`,()=>{const f=fixture(profile);delete f.files[f.receipt.official_validation_receipt];assert.throws(()=>bindAcceptance(profile,f.run,f.artifact,f.files));});
}
for(const path of ['../escape.json','/absolute.json','dir\\escape.json'])test(`unsafe artifact ${path} rejected`,()=>{const zip=execFileSync('python3',['-c','import zipfile,io,sys; b=io.BytesIO(); z=zipfile.ZipFile(b,"w"); z.writestr(sys.argv[1],"{}"); z.close(); sys.stdout.buffer.write(b.getvalue())',path]);assert.throws(()=>archiveFiles(zip));});
test('original safe ZIP bytes extracted without relabeling or filesystem writes',()=>{const zip=execFileSync('python3',['-c','import zipfile,io,sys; b=io.BytesIO(); z=zipfile.ZipFile(b,"w"); z.writestr("operations/receipt.json","original"); z.close(); sys.stdout.buffer.write(b.getvalue())']);assert.equal(archiveFiles(zip)['operations/receipt.json'].toString(),'original');});
test('bounded inventory detects partial list, no silent healthy assumption',async()=>{const result=await inventory(async()=>({total_count:301,jobs:[{}]}),'repos/harrysandhar01-web/growth-guys-supervisor/actions/runs/1/jobs','jobs',2);assert.equal(result.complete,false);assert.equal(result.rows.length,2);});
test('collector misses due run without contacting merchant or dispatching',async()=>{const endpoints=[];let fetched='';const result=await collectSite({profile:'vip10',dateKey:'2026-12-16',now:'2026-12-17T05:05:00Z',api:async endpoint=>{endpoints.push(endpoint);if(endpoint.endsWith('automated-checkout-publish.yml'))return{id:8,path:'.github/workflows/automated-checkout-publish.yml',state:'active'};if(endpoint.includes('/actions/workflows/')&&endpoint.endsWith('.yml'))return{id:7,path:'.github/workflows/automated-checkout-accept.yml',state:'active'};return{workflow_runs:[],total_count:0};},fetchPublic:async url=>{fetched=url;return{status:200,url,text:async()=>JSON.stringify({code:'VIP10'})};}});assert.equal(result.run,null);assert.match(fetched,/growthguysvip10\.ca/);assert.equal(endpoints.some(x=>/dispatch|merchant|growthguys\.com/.test(x)),false);});
const run={id:123,sourceAuthenticated:true,head_sha:sha,created_at:'2026-12-17T05:02:00Z',run_started_at:'2026-12-17T05:02:00Z',status:'completed',conclusion:'success'};
const publicRecord={code:'VIP10',status:'Verified at checkout',record_reference:'vip10-real',observed_at:'2026-12-17T05:03:00Z'};
const base={profile:'vip10',dateKey:'2026-12-16',checkpoint:'window-outcome',now:'2026-12-17T05:15:00Z',run,jobs:[{name:'capture-and-accept',steps:[],conclusion:'success'}],artifacts:[{name:'automated-checkout-acceptance',expired:false}],publicRecord,receipts:[{sourceRunId:'123',sourceSha:sha,recordReference:'vip10-real',deploymentId:'deployment'}],readback:{verified:true,recordReference:'vip10-real',code:'VIP10',sourceRunId:'123',verifiedAt:'2026-12-17T05:12:00Z'}};
test('four distinct gates complete only with matching independent full receipt',()=>assert.equal(classifySite(base).healthy,true));
test('publication receipt without exact SHA cannot complete',()=>assert.equal(classifySite({...base,receipts:[{...base.receipts[0],sourceSha:'b'.repeat(40)}]}).healthy,false));
test('old accepted public observation remains stale not rewritten',()=>assert.equal(classifySite({...base,publicRecord:{...publicRecord,observed_at:'2026-12-16T05:26:00Z'}}).condition,'stale'));
test('readback mismatch cannot close incident',()=>assert.equal(classifySite({...base,readback:{...base.readback,recordReference:'wrong'}}).condition,'inconsistent'));
for(const [step,stage] of [['Install independently hosted anonymous browser','browser-startup'],['Readiness','browser-readiness'],['Product selection','product-selection'],['Capture exact-code checkout safely','checkout-navigation'],['Rejected discount code','code-rejection'],['Missing screenshot evidence retained','evidence'],['Accept validated package','validation'],['Commit only public projections','publication'],['Deploy Pages','deployment'],['Independent uncached readback','readback']])test(`failed ${step} classified ${stage}`,()=>assert.equal(classifySite({...base,run:{...run,conclusion:'failure'},jobs:[{steps:[{name:step,conclusion:'failure'}]}]}).stage,stage));
