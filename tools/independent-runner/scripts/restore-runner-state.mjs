import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { extractCompletedState } from '../lib/runner-state-artifact.mjs';
import { stateArtifactIdentity, stateRestoreSource } from '../lib/checkout-state-restore-policy.mjs';

export function restoreRunnerState(env=process.env, { api=endpoint=>JSON.parse(execFileSync('gh',['api',endpoint],{encoding:'utf8'})), download=endpoint=>execFileSync('gh',['api',endpoint],{maxBuffer:50*1024*1024}) }={}) {
  const profile=env.RUNNER_PROFILE;
  if(!['vip10','growth10'].includes(profile)) throw Error('state_profile_required');
  const repo=env.GITHUB_REPOSITORY;
  if(!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw Error('state_repository_required');
  const output=path.resolve(env.RUNNER_STATE_DIR || `private-state/${profile}`);
  if(fs.existsSync(output) && (!fs.lstatSync(output).isDirectory() || fs.realpathSync(output)!==output || fs.readdirSync(output).length)) throw Error('state_restore_destination_not_empty');
  const rows=api(`repos/${repo}/actions/artifacts?per_page=100`).artifacts;
  if(!Array.isArray(rows)) throw Error('state_artifact_inventory_invalid');
  const candidates=rows.filter(a=>stateArtifactIdentity(a,profile)).sort((a,b)=>b.id-a.id);
  let selected,source;
  for(const candidate of candidates) {
    const run=api(`repos/${repo}/actions/runs/${candidate.workflow_run.id}`);
    const decision=stateRestoreSource(candidate,run,env);
    if(decision.allowed){selected=candidate;source=decision;break;}
  }
  fs.mkdirSync(output,{recursive:true,mode:0o700});
  if(!selected) return {state:'no_prior_retained_state',profile};
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'checkout-state-'));
  try {
    const zip=path.join(temp,'state.zip');fs.writeFileSync(zip,download(`repos/${repo}/actions/artifacts/${selected.id}/zip`));
    // The policy above confirms either a completed other run or a strictly prior ended attempt.
    const extraction=extractCompletedState(zip,output,true);
    return {state:'original_state_restored',profile,artifactId:selected.id,sourceRunId:selected.workflow_run.id,sourceKind:source.kind,
      sourceAttempt:source.sourceAttempt,...(source.currentAttempt?{currentAttempt:source.currentAttempt}:{}),restoredAt:new Date().toISOString(),...extraction};
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) console.log(JSON.stringify(restoreRunnerState()));
