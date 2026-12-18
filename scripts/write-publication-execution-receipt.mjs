import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { assessPublicationCompletion } from './publication-completion.mjs';
const status = process.env.PUBLICATION_JOB_STATUS;
if (!['success', 'failure', 'cancelled', 'skipped'].includes(status)) throw new Error('invalid_publication_job_status');
const run = process.env.GITHUB_RUN_ID;
if (!/^\d+$/.test(run || '') || process.env.GITHUB_REPOSITORY !== 'harrysandhar01-web/growth-guys-vip10-static') throw new Error('execution_receipt_requires_exact_site_run');
let readback = null, current = null, parseFailure = null;
try {
  if (fs.existsSync('deployment-readback-receipt.json')) readback = JSON.parse(fs.readFileSync('deployment-readback-receipt.json', 'utf8'));
  if (fs.existsSync('public/api/current-record.json')) current = JSON.parse(fs.readFileSync('public/api/current-record.json', 'utf8'));
} catch (error) { parseFailure = 'invalid_completion_input:' + error.message; }
const completion = assessPublicationCompletion(process.env, readback, current);
if (parseFailure) { completion.failures.push(parseFailure); completion.confirmed = false; }
const gateFailed = status === 'success' && completion.required && !completion.confirmed;
const receipt = {schema_version: 2, site: 'VIP10', repository: process.env.GITHUB_REPOSITORY,
  workflow_run_id: run, workflow_run_attempt: process.env.GITHUB_RUN_ATTEMPT || null,
  workflow: process.env.GITHUB_WORKFLOW, event: process.env.GITHUB_EVENT_NAME,
  job_status: gateFailed ? 'failure' : status, reported_job_status: status,
  source_commit: execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim(),
  deployment_url: process.env.PUBLICATION_DEPLOYMENT_URL || null,
  publication_required: completion.required, completion_gate_failures: completion.failures,
  public_readback_confirmed: status === 'success' && completion.confirmed,
  daily_checkout_acceptance_claimed: false, recorded_at: new Date().toISOString(),
  scope: 'Workflow execution diagnostics only. Observation, validation, publication and read-back remain separate acceptance gates.'};
fs.mkdirSync('artifacts', {recursive: true});
fs.writeFileSync('artifacts/publication-execution-receipt.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({site: receipt.site, job_status: receipt.job_status, public_readback_confirmed: receipt.public_readback_confirmed, daily_checkout_acceptance_claimed: false}));
if (gateFailed) throw new Error('publication_completion_gate:' + completion.failures.join(','));
