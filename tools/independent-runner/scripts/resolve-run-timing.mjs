import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scheduledRunDecision } from '../lib/supervisor-window.mjs';
const eventName = process.env.GITHUB_EVENT_NAME || 'workflow_dispatch';
const event = process.env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
const executionAt = new Date().toISOString();
let runCreatedAt = executionAt;
let apiRunStartedAt = null;
if (process.env.GITHUB_ACTIONS === 'true') {
  if (!/^\d+$/.test(process.env.GITHUB_RUN_ID || '') || !/^[\w.-]+\/[\w.-]+$/.test(process.env.GITHUB_REPOSITORY || '')) throw Error('github_run_identity_required');
  const run = JSON.parse(execFileSync('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`], { encoding: 'utf8' }));
  if (String(run.id) !== process.env.GITHUB_RUN_ID || run.repository?.full_name !== process.env.GITHUB_REPOSITORY) throw Error('github_run_provenance_mismatch');
  runCreatedAt = run.created_at;
  apiRunStartedAt = run.run_started_at;
}
const decision = { ...scheduledRunDecision({ eventName, schedule: event.schedule, runCreatedAt, executionAt }), apiRunStartedAt, workflowRunId: process.env.GITHUB_RUN_ID || null, observationTimestamp: null, timestampPolicy: 'Never substitute nominal schedule time for merchant observation time.' };
const output = process.env.TIMING_RECEIPT || 'private-results/run-timing.json';
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(decision, null, 2) + '\n');
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `should_run=${decision.shouldRun}\ndate_key=${decision.dateKey}\nscheduled_at=${decision.scheduledAt || ''}\ndeadline_missed=${decision.deadlineMissed}\n`);
console.log(JSON.stringify(decision));
