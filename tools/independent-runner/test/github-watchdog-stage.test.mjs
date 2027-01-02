import test from 'node:test';
import assert from 'node:assert/strict';
import { retainedStageFailure } from '../lib/github-watchdog-collector.mjs';
import { classifySite, reserveRecovery, authenticateRun, SITES } from '../lib/github-watchdog.mjs';
// UTC fixture timestamps are retained observations/queue times, not a winter UTC-08 policy.
// Actual Vancouver is UTC-07 after March 8, 2026; see docs/vancouver-official-time-20261217.md.
const sha='a'.repeat(40);
const run={id:123,sourceAuthenticated:true,head_sha:sha,created_at:'2026-12-17T05:02:00Z',run_started_at:'2026-12-17T05:02:00Z',status:'completed',conclusion:'failure'};
const artifact={name:'automated-checkout-private-vip10-123',expired:false,workflow_run:{id:123,head_sha:sha}};
const file=receipt=>({'private-results/vip10/123/runner-receipt.json':Buffer.from(JSON.stringify({profileId:'vip10',code:'VIP10',dateKey:'2026-12-16',status:'terminal_stop',stage:'terminal',...receipt}))});
for(const [reason,stage] of [['security_or_access_challenge','merchant-authorization'],['screenshot_capture_attempt_limit','evidence'],['exact_coupon_discount_unconfirmed','code-rejection'],['browser_launch_failed','browser-startup'],['about_blank_readiness_failed','browser-readiness']])test(`retained original receipt classifies ${stage} without guessing code acceptance`,()=>assert.equal(retainedStageFailure('vip10',run,artifact,file({reason})).stage,stage));
test('forged retained diagnostic is rejected',()=>assert.throws(()=>retainedStageFailure('vip10',run,{...artifact,workflow_run:{id:999,head_sha:sha}},file({reason:'security_or_access_challenge'}))));
test('wrong site retained runner receipt is rejected',()=>assert.throws(()=>retainedStageFailure('vip10',run,artifact,file({code:'GROWTH10'}))));
test('retained exact evidence failure overrides generic checkout step classification',()=>{const result=classifySite({profile:'vip10',dateKey:'2026-12-16',now:'2026-12-17T05:05:00Z',run,jobs:[{steps:[{name:'Capture exact-code checkout safely',conclusion:'failure'}]}],retainedFailure:{stage:'evidence',condition:'failed',reason:'original_capture_failed'}});assert.equal(result.stage,'evidence');});
test('preflight surfaces known merchant stop without live merchant probe',()=>assert.equal(classifySite({profile:'vip10',dateKey:'2026-12-16',now:'2026-12-17T03:45:00Z',checkpoint:'preflight',preflight:{merchantConnectivity:'BLOCKED_known_HTTP403_no_repeat'}}).stage,'merchant-authorization'));
test('same source cannot dispatch again at a later stage or day',()=>{const state={schemaVersion:1,profile:'vip10',incidents:{old:{recovery:{dispatchCount:1,sourceRunId:'123',sourceSha:sha}},new:{stage:'readback'}}};assert.throws(()=>reserveRecovery(state,'new',{allowed:true,sourceRunId:'123',sourceSha:sha},'2026-12-17T05:05:00Z','9'),/across_stages/);});
test('triggering actor must also be owner',()=>assert.throws(()=>authenticateRun('vip10',{repository:{full_name:SITES.vip10.repository,owner:{login:'harrysandhar01-web'}},head_repository:{full_name:SITES.vip10.repository},actor:{login:'harrysandhar01-web'},triggering_actor:{login:'attacker'},head_branch:'main',head_sha:sha,workflow_id:7,path:'.github/workflows/automated-checkout-accept.yml',event:'schedule'},{id:7,path:'.github/workflows/automated-checkout-accept.yml'},{sha}),/actor/));

test('manual diagnostic before due cannot report a missed scheduled run',()=>{const result=classifySite({profile:'vip10',dateKey:'2026-12-16',now:'2026-12-16T22:20:00Z',run:null});assert.equal(result.condition,'not-due');assert.equal(result.material,false);});
