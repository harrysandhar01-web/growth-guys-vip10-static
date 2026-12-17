import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { stateArtifactIdentity, stateRestoreSource } from '../lib/checkout-state-restore-policy.mjs';
import { restoreRunnerState } from '../scripts/restore-runner-state.mjs';
const repo='harrysandhar01-web/growth-guys-vip10-static',sha='a'.repeat(40),workflow='.github/workflows/automated-checkout-accept.yml';
const env={RUNNER_PROFILE:'vip10',GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:repo,GITHUB_RUN_ID:'12345',GITHUB_RUN_ATTEMPT:'2',GITHUB_REF:'refs/heads/main',GITHUB_SHA:sha,GITHUB_WORKFLOW_REF:`${repo}/${workflow}@refs/heads/main`};
const artifact=()=>({id:10,name:'checkout-state-vip10-12345',expired:false,workflow_run:{id:12345,head_sha:sha}});
const run=()=>({id:12345,run_attempt:2,repository:{full_name:repo},head_repository:{full_name:repo},head_sha:sha,head_branch:'main',path:workflow,status:'in_progress',actor:{login:'harrysandhar01-web'},triggering_actor:{login:'harrysandhar01-web'}});

test('authenticated own rerun attempt2 restores legacy attempt1 while same run is in progress',()=>{
  const result=stateRestoreSource(artifact(),run(),env);assert.equal(result.allowed,true);assert.equal(result.kind,'authenticated_same_run_prior_attempt');assert.equal(result.sourceAttempt,1);
});
test('attempt3 restores exact attempt2 suffixed state, never current/future attempt',()=>{
  const a=artifact();a.name+='-attempt-2';const r=run();r.run_attempt=3;
  assert.equal(stateRestoreSource(a,r,{...env,GITHUB_RUN_ATTEMPT:'3'}).allowed,true);
  for(const attempt of [3,4]){a.name=`checkout-state-vip10-12345-attempt-${attempt}`;assert.equal(stateRestoreSource(a,r,{...env,GITHUB_RUN_ATTEMPT:'3'}).allowed,false);}
});
for(const [label,mutate] of [
 ['own attempt mismatch',(a,r,e)=>r.run_attempt=3],['first attempt',(a,r,e)=>e.GITHUB_RUN_ATTEMPT='1'],['not Actions',(a,r,e)=>delete e.GITHUB_ACTIONS],
 ['wrong current SHA',(a,r,e)=>e.GITHUB_SHA='b'.repeat(40)],['wrong workflow binding',(a,r,e)=>e.GITHUB_WORKFLOW_REF=`${repo}/.github/workflows/other.yml@refs/heads/main`],
 ['wrong branch',(a,r,e)=>r.head_branch='other'],['wrong ref',(a,r,e)=>e.GITHUB_REF='refs/heads/other'],['wrong source SHA',(a,r,e)=>a.workflow_run.head_sha='b'.repeat(40)],
 ['wrong actor',(a,r,e)=>r.actor.login='other'],['wrong triggering actor',(a,r,e)=>r.triggering_actor.login='other'],['other repository',(a,r,e)=>r.head_repository.full_name='other/repo'],
 ['run ID mismatch',(a,r,e)=>r.id=12346],['wrong workflow',(a,r,e)=>r.path='.github/workflows/other.yml'],['malformed attempt',(a,r,e)=>e.GITHUB_RUN_ATTEMPT='2bad'],
]) test('prior-attempt auth rejects '+label,()=>{
 const a=artifact(),r=run(),e={...env};mutate(a,r,e);assert.equal(stateRestoreSource(a,r,e).allowed,false);
});
for(const name of ['checkout-state-vip10-12345-malicious','checkout-state-vip10-12345-attempt-1','checkout-state-growth10-12345','checkout-state-vip10-999','checkout-state-vip10-12345-attempt-02']) test('artifact identity rejects '+name,()=>{
  const a=artifact();a.name=name;assert.equal(stateArtifactIdentity(a,'vip10'),null);
});
test('other run still must be completed despite valid source and current rerun',()=>{
  const a=artifact();a.name='checkout-state-vip10-999';a.workflow_run.id=999;const r=run();r.id=999;
  assert.equal(stateRestoreSource(a,r,env).allowed,false);r.status='completed';assert.equal(stateRestoreSource(a,r,env).kind,'completed_other_run');
});
test('actual safe prior-attempt archive restore preserves original bytes and omits dead prior lock',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'same-run-state-'));
 try{
   const zip=path.join(root,'state.zip'),destination=path.join(root,'restore');
   execFileSync('python3',['-c',`import zipfile,sys
with zipfile.ZipFile(sys.argv[1],'w') as z:
 z.writestr('vip10/2026-12-17/evidence/checkout-1.png',b'UNCHANGED ORIGINAL FIXTURE BYTES')
 z.writestr('vip10/2026-12-17/attempt-ledger.json',b'{"stage":"capture_in_progress","attempts":[{"attempt":1}]}')
 z.writestr('vip10/2026-12-17/.runner-lock/owner.json',b'{"pid":1}')`,zip]);
   let downloads=0;const result=restoreRunnerState({...env,RUNNER_STATE_DIR:destination},{api:endpoint=>endpoint.includes('/artifacts?')?{artifacts:[artifact()]}:run(),download:()=>{downloads++;return fs.readFileSync(zip);}});
   assert.equal(result.state,'original_state_restored');assert.equal(result.sourceKind,'authenticated_same_run_prior_attempt');assert.equal(downloads,1);
   assert.equal(fs.readFileSync(path.join(destination,'vip10/2026-12-17/evidence/checkout-1.png'),'utf8'),'UNCHANGED ORIGINAL FIXTURE BYTES');
   assert.equal(fs.existsSync(path.join(destination,'vip10/2026-12-17/.runner-lock')),false);
   assert.equal(JSON.parse(fs.readFileSync(path.join(destination,'vip10/2026-12-17/attempt-ledger.json'))).stage,'capture_in_progress');
   assert.throws(()=>restoreRunnerState({...env,RUNNER_STATE_DIR:destination},{api:()=>{throw Error('never call');}}),/state_restore_destination_not_empty/);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
