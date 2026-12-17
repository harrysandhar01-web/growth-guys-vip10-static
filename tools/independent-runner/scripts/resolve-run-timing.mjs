import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scheduledRunDecision } from '../lib/supervisor-window.mjs';

export function resolveRunTiming(env = process.env, { clock = () => new Date().toISOString(), getRun = (repository, runId) => JSON.parse(execFileSync('gh', ['api', `repos/${repository}/actions/runs/${runId}`], { encoding: 'utf8' })) } = {}) {
  const eventName = env.GITHUB_EVENT_NAME || 'workflow_dispatch';
  const event = env.GITHUB_EVENT_PATH ? JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
  let run;
  if (env.GITHUB_ACTIONS === 'true') {
    if (!/^\d+$/.test(env.GITHUB_RUN_ID || '') || !/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY || '')) throw Error('github_run_identity_required');
    run = getRun(env.GITHUB_REPOSITORY, env.GITHUB_RUN_ID);
    if (String(run.id) !== env.GITHUB_RUN_ID || run.repository?.full_name !== env.GITHUB_REPOSITORY || run.event && run.event !== eventName) throw Error('github_run_provenance_mismatch');
  } else if (eventName === 'schedule') {
    // Scheduled decisions must not guess created_at from the process clock or
    // accept an event-file timestamp as authenticated GitHub provenance.
    throw Error('authenticated_schedule_run_required');
  }
  const executionAt = clock();
  const runCreatedAt = run ? run.created_at : executionAt;
  const decision = {
    ...scheduledRunDecision({ eventName, schedule: event.schedule, runCreatedAt, executionAt }),
    apiRunStartedAt: run?.run_started_at || null,
    workflowRunId: env.GITHUB_RUN_ID || null,
    runCreatedAtBasis: run ? 'authenticated_github_run_API' : 'local_non_schedule_execution',
    observationTimestamp: null,
    timestampPolicy: 'Never substitute nominal schedule time for merchant observation time. Late execution remains eligible; actual evidence retains its original observation timestamp.',
  };
  const output = env.TIMING_RECEIPT || 'private-results/run-timing.json';
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(decision, null, 2) + '\n');
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `should_run=${decision.shouldRun}\ndate_key=${decision.dateKey}\nscheduled_at=${decision.scheduledAt || ''}\ndeadline_missed=${decision.deadlineMissed}\ndelay_seconds=${decision.delaySeconds}\nexecution_at=${decision.executionAt}\ntimezone=${decision.timezone}\n`);
  return decision;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(JSON.stringify(resolveRunTiming()));
