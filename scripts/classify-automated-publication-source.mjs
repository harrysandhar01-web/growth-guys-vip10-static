import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export function classifySource({profile, repository, runId, eventName, run, inventory, jobs}) {
  if (!['growth10', 'vip10'].includes(profile) || repository !== `harrysandhar01-web/growth-guys-${profile}-static` || !/^\d+$/.test(String(runId))) throw Error('exact_site_source_identity_required');
  if (String(run.id) !== String(runId) || run.repository?.full_name !== repository || run.head_repository?.full_name !== repository || run.path !== '.github/workflows/automated-checkout-accept.yml' || run.name !== 'Automated checkout acceptance (nonpublishing)' || run.status !== 'completed' || run.conclusion !== 'success' || run.head_branch !== 'main' || run.actor?.login !== 'harrysandhar01-web' || run.triggering_actor?.login !== 'harrysandhar01-web' || !['schedule', 'workflow_dispatch'].includes(run.event)) throw Error('authenticated_successful_same_site_source_required');
  if (inventory.total_count !== inventory.artifacts.length || jobs.total_count !== jobs.jobs.length) throw Error('complete_source_inventory_required');
  const captures = jobs.jobs.filter(job => job.name === 'capture-and-accept');
  if (captures.length !== 1) throw Error('exact_capture_job_required');
  const accepted = inventory.artifacts.filter(artifact => artifact.name === 'automated-checkout-acceptance');
  const receipt = {schemaVersion: 1, profile, sourceRunId: String(runId), sourceRevision: run.head_sha, checkedAt: new Date().toISOString(), publicationPerformed: false, merchantVerificationClaimed: false};
  if (!accepted.length) {
    if (eventName !== 'workflow_run') throw Error('explicit_publication_requires_accepted_artifact');
    const captureStep = captures[0].steps?.find(step => step.name === 'Capture exact-code checkout safely with same-day guard');
    if (captures[0].conclusion === 'skipped') return {...receipt, status: 'nonpublishing_scheduling_tick', publishReady: false};
    if (captures[0].conclusion === 'success' && captureStep?.conclusion === 'skipped') return {...receipt, status: 'nonpublishing_diagnostic_run', publishReady: false};
    throw Error('checkout_execution_without_accepted_artifact');
  }
  if (accepted.length !== 1 || accepted[0].expired || String(accepted[0].workflow_run?.id) !== String(runId) || accepted[0].workflow_run?.head_sha !== run.head_sha || captures[0].conclusion !== 'success') throw Error('exact_successful_capture_artifact_required');
  return {...receipt, status: 'candidate_requires_existing_full_acceptance_validation', publishReady: true, acceptanceArtifactId: accepted[0].id};
}

export function main(env = process.env, api = endpoint => JSON.parse(execFileSync('gh', ['api', endpoint], {encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024}))) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_ACTOR !== 'harrysandhar01-web' && env.GITHUB_ACTOR !== 'github-actions[bot]') throw Error('authenticated_workflow_execution_required');
  const repository = env.GITHUB_REPOSITORY, runId = env.AUTOMATED_SOURCE_RUN_ID;
  const base = `repos/${repository}/actions/runs/${runId}`;
  const receipt = classifySource({profile: env.SITE_PROFILE, repository, runId, eventName: env.GITHUB_EVENT_NAME, run: api(base), inventory: api(base + '/artifacts?per_page=100'), jobs: api(base + '/jobs?per_page=100')});
  const filename = 'artifacts/automated-source-gate.json';
  fs.mkdirSync(path.dirname(filename), {recursive: true});
  fs.writeFileSync(filename, JSON.stringify(receipt, null, 2) + '\n');
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `publish_ready=${receipt.publishReady}\nsource_status=${receipt.status}\n`);
  console.log(JSON.stringify(receipt));
  return receipt;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main();
