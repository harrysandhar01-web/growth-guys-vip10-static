import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const status = process.env.PUBLICATION_JOB_STATUS;
if (!['success', 'failure', 'cancelled', 'skipped'].includes(status)) throw new Error('invalid_publication_job_status');
const run = process.env.GITHUB_RUN_ID;
if (!/^\d+$/.test(run || '') || process.env.GITHUB_REPOSITORY !== 'harrysandhar01-web/growth-guys-vip10-static') throw new Error('execution_receipt_requires_exact_site_run');
const deployment = process.env.PUBLICATION_DEPLOYMENT_URL || null;
const readback = fs.existsSync('deployment-readback-receipt.json') ? JSON.parse(fs.readFileSync('deployment-readback-receipt.json', 'utf8')) : null;
const receipt = {schema_version: 1, site: 'VIP10', repository: process.env.GITHUB_REPOSITORY,
  workflow_run_id: run, workflow: process.env.GITHUB_WORKFLOW, event: process.env.GITHUB_EVENT_NAME,
  job_status: status, source_commit: execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim(),
  deployment_url: deployment, public_readback_confirmed: status === 'success' && readback?.publication_status === 'live_publication_confirmed',
  daily_checkout_acceptance_claimed: false, recorded_at: new Date().toISOString(),
  scope: 'Workflow execution diagnostics only. Observation, validation, publication and read-back remain separate acceptance gates.'};
fs.mkdirSync('artifacts', {recursive: true});
fs.writeFileSync('artifacts/publication-execution-receipt.json', JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({site: receipt.site, job_status: status, public_readback_confirmed: receipt.public_readback_confirmed, daily_checkout_acceptance_claimed: false}));
