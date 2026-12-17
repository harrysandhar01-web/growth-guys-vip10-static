import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITES, checkpointTiming, classifySite, recoveryPlan } from '../lib/github-watchdog.mjs';
import { githubApi } from '../lib/github-watchdog-storage.mjs';
import { collectSite, inventory } from '../lib/github-watchdog-collector.mjs';
import { scheduledRunDecision } from '../lib/supervisor-window.mjs';
import { reserveSiteRecovery, missedRunDecision, assertRecoveryContext } from '../lib/github-site-recovery.mjs';
import { checkoutExecutionConfig } from '../lib/checkout-execution-config.mjs';

export async function siteRecoveryMain(env = process.env, { apiOverride, collect = collectSite, clock = () => new Date().toISOString() } = {}) {
  const api = apiOverride || githubApi(env.GH_TOKEN);
  // The same token is explicitly restricted to this repository, even in tests.
  const ownApi = (endpoint, options) => {
    if (!endpoint.startsWith(`repos/${env.GITHUB_REPOSITORY}/`)) throw Error('cross_repository_recovery_forbidden');
    return api(endpoint, options);
  };
  const self = await ownApi(`repos/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`);
  const profile = assertRecoveryContext(env, self);
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const now = clock();
  const timing = event.schedule === '1 4 * * *' ? { ...scheduledRunDecision({ eventName: 'schedule', schedule: event.schedule, runCreatedAt: self.created_at, executionAt: now }), checkpoint: 'primary' } : checkpointTiming({ schedule: event.schedule, runCreatedAt: self.created_at, executionAt: now });
  const root = `repos/${SITES[profile].repository}`;
  const observation = await collect({ api: ownApi, profile, dateKey: timing.dateKey, now, excludeRunId: env.GITHUB_RUN_ID });
  const result = classifySite({ ...observation, checkpoint: timing.checkpoint, now });
  const receipt = { schemaVersion: 1, profile, timing, result, merchantContacted: false, productionRecordsModified: false, ownerReceived: false, credential: 'built_in_own_repository_GITHUB_TOKEN', shouldRun: false, source: observation.source || null };
  if (observation.source && observation.acceptedReceipt) {
    const incident = { stage: result.stage, sourceRunId: observation.source.runId, sourceSha: observation.source.sourceSha };
    const plan = recoveryPlan({ profile, incident, source: observation.source, currentRecord: observation.publicRecord, acceptedReceipt: observation.acceptedReceipt, publisherActive: observation.publisherActive, publisherInventoryComplete: observation.publisherInventoryComplete === true, result });
    receipt.publicationPlan = plan;
    if (plan.allowed) {
      const original = (observation.publisherFailures || []).find(run => run.sourceAuthenticated === true && run.originalSourceRunId === observation.source.runId && (!plan.reuseCommittedEvent || observation.publicRecord.record_reference?.endsWith('-' + run.id)));
      if (plan.reuseCommittedEvent && !original) {
        receipt.publicationRequest = { status: 'blocked_original_failed_publisher_required_for_committed_record' };
      } else {
      const reservation = await reserveSiteRecovery({ api: ownApi, profile, dateKey: timing.dateKey, kind: 'publication', sourceRunId: observation.source.runId, sha: self.head_sha });
      receipt.reservation = reservation;
      if (reservation.allowed) {
        // Rerun only an authenticated original failed publisher to preserve its public record ID.
        // No full acceptance rerun, new capture, or manual evidence conversion is allowed.
        const endpoint = original ? `${root}/actions/runs/${original.id}/rerun-failed-jobs` : `${root}/actions/workflows/automated-checkout-publish.yml/dispatches`;
        try {
          await ownApi(endpoint, { method: 'POST', ...(original ? {} : { body: { ref: 'main', inputs: { source_run_id: observation.source.runId } } }) });
          receipt.publicationRequest = { status: 'API_accepted_execution_unconfirmed', endpoint, originalSourceRunId: observation.source.runId, originalObservedAt: observation.acceptedReceipt.observedAt };
        } catch (error) { receipt.publicationRequest = { status: 'failed_or_uncertain_no_retry', reason: error.message }; }
      }
      }
    }
  }
  // Each completed timing-only checkpoint is NOT a merchant run. The collector
  // supplies a complete inventory of actual capture lanes, including active ones.
  const execution = checkoutExecutionConfig({ root: env.GITHUB_WORKSPACE || process.cwd(), profile, at: now });
  receipt.executionConfiguration = execution;
  const missing = missedRunDecision({ profile, dateKey: timing.dateKey, schedule: event.schedule, now, runs: observation.captureRuns, inventoryComplete: observation.captureInventoryComplete === true, currentRecord: observation.publicRecord, merchantStop: { cleared: execution.accessReady === true } });
  receipt.missedRunDecision = missing;
  if (missing.shouldRun) {
    const reservation = await reserveSiteRecovery({ api: ownApi, profile, dateKey: timing.dateKey, kind: 'missed-run', sourceRunId: '0', sha: self.head_sha });
    receipt.reservation = reservation;
    receipt.shouldRun = reservation.allowed;
  }
  const output = env.RECOVERY_RECEIPT || 'private-results/site-recovery.json';
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `should_run=${receipt.shouldRun}\ndate_key=${timing.dateKey}\nscheduled_at=${new Date(`${timing.dateKey}T21:01:00-07:00`).toISOString()}\n`);
  return receipt;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await siteRecoveryMain())); }
  catch (error) { console.error(/^[a-zA-Z0-9_:.-]+$/.test(error.message) ? error.message : 'site_recovery_blocked_raw_details_withheld'); process.exitCode = 1; }
}
