import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { extractCompletedState } from '../lib/runner-state-artifact.mjs';
const profile = process.env.RUNNER_PROFILE;
if (!['vip10','growth10'].includes(profile)) throw Error('state_profile_required');
const repo = process.env.GITHUB_REPOSITORY;
if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) throw Error('state_repository_required');
const output = path.resolve(process.env.RUNNER_STATE_DIR || `private-state/${profile}`);
const api = endpoint => JSON.parse(execFileSync('gh', ['api', endpoint], {encoding:'utf8'}));
const prefix = `checkout-state-${profile}-`;
const rows = api(`repos/${repo}/actions/artifacts?per_page=100`).artifacts;
const candidates = rows.filter(a => !a.expired && a.name.startsWith(prefix) && String(a.workflow_run?.id) !== process.env.GITHUB_RUN_ID).sort((a,b)=>b.id-a.id);
let selected;
for (const candidate of candidates) {
  const run = api(`repos/${repo}/actions/runs/${candidate.workflow_run.id}`);
  if (run.repository?.full_name === repo && run.head_repository?.full_name === repo && run.actor?.login === 'harrysandhar01-web' && run.triggering_actor?.login === 'harrysandhar01-web' && candidate.workflow_run?.head_sha === run.head_sha && run.head_branch === 'main' && ['.github/workflows/independent-checkout-runner.yml','.github/workflows/automated-checkout-accept.yml'].includes(run.path) && run.status === 'completed') { selected = candidate; break; }
}
fs.mkdirSync(output,{recursive:true});
if (!selected) { console.log(JSON.stringify({state:'no_prior_retained_state',profile})); process.exit(); }
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'checkout-state-'));
try {
 const zip=path.join(temp,'state.zip');
 fs.writeFileSync(zip,execFileSync('gh',['api',`repos/${repo}/actions/artifacts/${selected.id}/zip`],{maxBuffer:50*1024*1024}));
 const extraction=extractCompletedState(zip,output,true);
 console.log(JSON.stringify({state:'original_state_restored',profile,artifactId:selected.id,sourceRunId:selected.workflow_run.id,restoredAt:new Date().toISOString(),...extraction}));
} finally { fs.rmSync(temp,{recursive:true,force:true}); }
