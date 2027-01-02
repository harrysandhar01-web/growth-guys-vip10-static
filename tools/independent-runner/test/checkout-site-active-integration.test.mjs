import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { SOURCE_ROOTS } from './checkout-rehearsal-fixtures.mjs';

const sha = 'a'.repeat(40), hash = bytes => createHash('sha256').update(bytes).digest('hex');
for (const profile of ['growth10','vip10']) {
  const root = SOURCE_ROOTS[profile], target = path.join(root, 'tools/independent-runner');
  const available = fs.existsSync(path.join(target,'scripts/assert-site-recovery-guard.mjs'));
  const { PRIMARY_SCHEDULES, SEASONAL_CHECKPOINTS, scheduledRunDecision, seasonalCheckpointTiming } = await import((available ? path.join(root, 'tools/independent-runner/lib/supervisor-window.mjs') : '../lib/supervisor-window.mjs'));
  const options = { skip: !available ? 'actual synchronized site source unavailable' : false };
  const repository = `harrysandhar01-web/growth-guys-${profile}-static`;
  function context() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(),'site-active-integration-'));
    const env = { RUNNER_PROFILE:profile, SITE_PROFILE:profile, RUNNER_DATE:'2026-12-16', GITHUB_ACTIONS:'true', GITHUB_REF:'refs/heads/main', GITHUB_ACTOR:'harrysandhar01-web', GITHUB_SHA:sha, GITHUB_REPOSITORY:repository, GITHUB_RUN_ID:'999', GITHUB_RUN_ATTEMPT:'1', GITHUB_WORKFLOW_REF:`${repository}/.github/workflows/automated-checkout-accept.yml@refs/heads/main`, GITHUB_EVENT_PATH:path.join(dir,'event.json'), GITHUB_OUTPUT:path.join(dir,'output'), RECOVERY_RECEIPT:path.join(dir,'site-recovery.json'), RUNNER_STATE_DIR:path.join(dir,'state') };
    const self = { id:999, run_attempt:1, repository:{full_name:repository}, head_repository:{full_name:repository}, head_sha:sha, head_branch:'main', actor:{login:env.GITHUB_ACTOR}, triggering_actor:{login:env.GITHUB_ACTOR}, path:'.github/workflows/automated-checkout-accept.yml', event:'schedule', created_at:'2026-12-17T05:15:00Z', status:'in_progress' };
    return {dir,env,self,close:()=>fs.rmSync(dir,{recursive:true,force:true})};
  }
  async function script(name) { return import(pathToFileURL(path.join(target,'scripts',name)).href); }
  for (const [season,day] of [['winter','2026-12-17'],['summer','2026-07-17']]) {
    test(`${profile}: ${season} all eight inactive seasonal ticks persist timing only before any collection or side effect`, options, async () => {
      const {siteRecoveryMain} = await script('github-site-recovery.mjs'); let inactive=0;
      for (const schedule of [...PRIMARY_SCHEDULES,...Object.keys(SEASONAL_CHECKPOINTS)]) {
        const [minute,hour]=schedule.split(' '), at=`${day}T${hour.padStart(2,'0')}:${minute.padStart(2,'0')}:00Z`;
        const timing=(PRIMARY_SCHEDULES.includes(schedule)?scheduledRunDecision:seasonalCheckpointTiming)({eventName:'schedule',schedule,runCreatedAt:at,executionAt:at});
        if(timing.shouldRun) continue; inactive++;
        const c=context(), calls=[]; c.self.created_at=at; fs.writeFileSync(c.env.GITHUB_EVENT_PATH,JSON.stringify({schedule}));
        try {
          const receipt=await siteRecoveryMain(c.env,{clock:()=>at,apiOverride:async(e,o)=>{assert.equal(o,undefined);calls.push(e);return c.self;},collect:async()=>{throw Error('inactive_must_not_collect');},configuration:()=>{throw Error('inactive_must_not_configure');}});
          assert.equal(receipt.timingOnly,true); assert.equal(receipt.shouldRun,false); assert.equal(receipt.source,null); assert.equal(receipt.recoveryOutcome.allAuthorizedMethodsExhausted,false);
          assert.deepEqual(calls,[`repos/${repository}/actions/runs/999`]); assert.deepEqual(JSON.parse(fs.readFileSync(c.env.RECOVERY_RECEIPT)),receipt);
          assert.match(fs.readFileSync(c.env.GITHUB_OUTPUT,'utf8'),/should_run=false/);
        } finally {c.close();}
      }
      assert.equal(inactive,8);
    });
  }
  test(`${profile}: full scheduled rerun rejects before APIs, original timing receipt overwrite or collection`,options,async()=>{
    const {siteRecoveryMain}=await script('github-site-recovery.mjs'),c=context();
    try {
      fs.writeFileSync(c.env.RECOVERY_RECEIPT,'ORIGINAL ATTEMPT ONE RECEIPT');
      await assert.rejects(siteRecoveryMain({...c.env,GITHUB_RUN_ATTEMPT:'2'},{apiOverride:async()=>{throw Error('must_not_call_API');},collect:async()=>{throw Error('must_not_collect');}}),/initial_scheduled_timing_attempt_required/);
      assert.equal(fs.readFileSync(c.env.RECOVERY_RECEIPT,'utf8'),'ORIGINAL ATTEMPT ONE RECEIPT');
    } finally {c.close();}
  });
  test(`${profile}: exact initial artifact guard requires same run SHA date and durable reservation`,options,async()=>{
    const {assertSiteRecoveryGuard}=await script('assert-site-recovery-guard.mjs'),c=context(),ref=`refs/heads/automation-recovery/${profile}/${c.env.RUNNER_DATE}/missed-run-0`;
    const receipt={schemaVersion:1,profile,checkpointRunId:'999',checkpointSourceSha:sha,timing:{dateKey:c.env.RUNNER_DATE},shouldRun:true,reservation:{allowed:true,ref},localExecution:{guard:{profile,dateKey:c.env.RUNNER_DATE,sourceSha:sha,reservationRef:ref}}};
    const api=async e=>e.endsWith('/runs/999')?c.self:{ref,object:{sha}};
    try {
      fs.writeFileSync(c.env.RECOVERY_RECEIPT,JSON.stringify(receipt));
      assert.equal((await assertSiteRecoveryGuard(c.env,{apiOverride:api})).merchantContacted,false);
      for(const change of [{checkpointRunId:'888'},{checkpointSourceSha:'b'.repeat(40)},{profile:profile==='vip10'?'growth10':'vip10'},{shouldRun:false}]) {
        fs.writeFileSync(c.env.RECOVERY_RECEIPT,JSON.stringify({...receipt,...change})); await assert.rejects(assertSiteRecoveryGuard(c.env,{apiOverride:api}),/mismatch/);
      }
    } finally {c.close();}
  });
  test(`${profile}: immediate previous same-source handoff restores original bytes and budgets without browser or merchant access`,options,async()=>{
    const {restoreExactSiteRunnerState}=await script('restore-exact-site-runner-state.mjs'), {executeWithRecovery}=await script('execute-checkout-with-recovery.mjs'),c=context();
    const dateKey=c.env.RUNNER_DATE,prefix=`${profile}/${dateKey}/evidence/`,bytes=Buffer.from('ISOLATED TEST ORIGINAL BYTES NOT MERCHANT EVIDENCE');
    const item=name=>({path:name,sha256:hash(bytes)});
    const pkg={schemaVersion:2,profileId:profile,code:profile.toUpperCase(),dateKey,observedAt:'2026-12-17T05:03:00Z',fixture:false,provenance:{fixture:false,repository,runId:'999',sourceRevision:sha,workflow:c.self.path},checkoutVerified:true,handoffEligible:true,evidence:{...item('original.png'),kind:'original-screenshot',transformed:false},sourceHtml:item('checkout.html'),structuredObservation:item('observation.json'),productSourceHtml:item('product.html')};
    const packageBytes=Buffer.from(JSON.stringify(pkg)), ledger={schemaVersion:2,profile,dateKey,stage:'handoff_ready',terminal:false,attempts:[{attempt:1}],captureAttempts:5,observedAt:pkg.observedAt,packageSha256:hash(packageBytes)};
    const files={[`${profile}/${dateKey}/attempt-ledger.json`]:JSON.stringify(ledger),[prefix+'checkout-package.json']:packageBytes.toString(),...Object.fromEntries(['original.png','checkout.html','observation.json','product.html'].map(name=>[prefix+name,bytes.toString()]))};
    files[`${profile}/${dateKey}/.controlled-recovery-lock/owner.json`]='{"pid":123}';
    files[`${profile}/${dateKey}/controlled-recovery-budget.json`]=JSON.stringify({profile,dateKey,callsReserved:6});
    const archive=execFileSync('python3',['-c','import io,zipfile,json,sys; b=io.BytesIO(); z=zipfile.ZipFile(b,"w"); [z.writestr(k,v) for k,v in json.load(sys.stdin).items()]; z.close(); sys.stdout.buffer.write(b.getvalue())'],{input:JSON.stringify(files)});
    const artifact={id:77,name:`checkout-state-${profile}-999`,expired:false,workflow_run:{id:999,head_sha:sha,head_branch:'main'}};
    const current=path.join(c.dir,'current.json'); fs.writeFileSync(current,JSON.stringify({code:profile.toUpperCase(),status:'Verified at checkout',observed_at:'2026-12-01T05:00:00Z'}));
    try {
      c.self.created_at='2026-12-17T05:01:00Z'; c.self.run_attempt=2;
      const restored=await restoreExactSiteRunnerState({...c.env,GITHUB_RUN_ATTEMPT:'2'},{apiOverride:async e=>e.endsWith('/runs/999')?c.self:e.includes('/artifacts?')?{total_count:1,artifacts:[artifact]}:archive});
      assert.equal(restored.sourceAttempt,1); assert.equal(restored.handoffOnly,true); assert.equal(restored.merchantContacted,false);
      assert.equal(fs.existsSync(path.join(c.env.RUNNER_STATE_DIR,profile,dateKey,'.controlled-recovery-lock')),false);
      const result=await executeWithRecovery({...c.env,RUNNER_LIVE:'true',CURRENT_RECORD_PATH:current,RUNNER_OUTPUT:path.join(c.dir,'output-capture')});
      assert.equal(result.status,'handoff_ready'); assert.equal(result.exitCode,0); assert.equal(result.packageSha256,hash(packageBytes));
      assert.equal(JSON.parse(fs.readFileSync(path.join(c.env.RUNNER_STATE_DIR,profile,dateKey,'controlled-recovery-budget.json'))).callsReserved,6);
      assert.deepEqual(fs.readFileSync(result.packagePath),packageBytes); assert.deepEqual(fs.readFileSync(path.join(c.env.RUNNER_STATE_DIR,profile,dateKey,'evidence/original.png')),bytes);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(c.env.RUNNER_STATE_DIR,profile,dateKey,'attempt-ledger.json'))).attempts,ledger.attempts);
      fs.rmSync(c.env.RUNNER_STATE_DIR,{recursive:true,force:true});
      await assert.rejects(restoreExactSiteRunnerState({...c.env,GITHUB_RUN_ATTEMPT:'3'},{apiOverride:async e=>e.endsWith('/runs/999')?{...c.self,run_attempt:3}:{total_count:1,artifacts:[artifact]}}),/unique_immediately_prior_original_state_required/);
    } finally {c.close();}
  });
}
