import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITES, classifySite, recoveryPlan } from '../lib/github-watchdog.mjs';
import { githubApi } from '../lib/github-watchdog-storage.mjs';
import { collectSite } from '../lib/github-watchdog-collector.mjs';
import { scheduledRunDecision, seasonalCheckpointTiming, PRIMARY_SCHEDULES, vancouverScheduledAt } from '../lib/supervisor-window.mjs';
import { checkoutReplayBlocker, reserveSiteRecovery, missedRunDecision, assertRecoveryContext } from '../lib/github-site-recovery.mjs';
import { checkoutExecutionConfig } from '../lib/checkout-execution-config.mjs';
import { collectRecoveryState, stageRecoveryPlan, recoveryOutcome, requireOriginalRecoveryWiring } from '../lib/github-stage-recovery.mjs';
const safeReason = error => /^[a-zA-Z0-9_:.-]{1,180}$/.test(error.message || '') ? error.message : 'private_recovery_error_withheld';
function persistSiteRecoveryReceipt(receipt, env) {
  const output = env.RECOVERY_RECEIPT || 'private-results/site-recovery.json';
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `should_run=${receipt.shouldRun}\ndate_key=${receipt.timing.dateKey}\nscheduled_at=${vancouverScheduledAt(receipt.timing.dateKey)}\nrecovery_ref=${receipt.reservation?.ref || ''}\n`);
  if (env.GITHUB_STEP_SUMMARY && receipt.missedRunDecision?.reason === 'known_HTTP403_security_stop_no_retry' && !receipt.source) {
    fs.appendFileSync(env.GITHUB_STEP_SUMMARY,
      `### ${receipt.profile} · ${receipt.timing.dateKey} · Checkout blocked\n\nNo new capture was started by this checkpoint. Merchant access is unprovisioned or unconfirmed after HTTP 403. This timing receipt does not verify checkout, publication or live readback.\n`);
    console.warn('::warning::Checkout blocked pending approved merchant access. See the timing receipt.');
  }
  return receipt;
}

export async function siteRecoveryMain(env = process.env, { apiOverride, collect = collectSite, configuration = checkoutExecutionConfig, clock = () => new Date().toISOString() } = {}) {
  // Successful initial timing is retained by rerun-failed-jobs. A full rerun
  // must never reclassify that source or reset its attempt-1 capture reservation.
  if (env.GITHUB_RUN_ATTEMPT !== undefined && env.GITHUB_RUN_ATTEMPT !== '1') throw Error('initial_scheduled_timing_attempt_required_no_full_rerun');
  const api = apiOverride || githubApi(env.GH_TOKEN);
  // A site-owned built-in token can write only this site. No PAT or cross-repo route.
  const ownApi = (endpoint, options) => {
    if (!endpoint.startsWith(`repos/${env.GITHUB_REPOSITORY}/`)) throw Error('cross_repository_recovery_forbidden');
    return api(endpoint, options);
  };
  const self = await ownApi(`repos/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`);
  const profile = assertRecoveryContext(env, self);
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const now = clock();
  const timing = PRIMARY_SCHEDULES.includes(event.schedule) ? { ...scheduledRunDecision({ eventName: 'schedule', schedule: event.schedule, runCreatedAt: self.created_at, executionAt: now }), checkpoint: 'primary' } : seasonalCheckpointTiming({ schedule: event.schedule, runCreatedAt: self.created_at, executionAt: now });
  const root = `repos/${SITES[profile].repository}`;
  if (timing.shouldRun === false) {
    return persistSiteRecoveryReceipt({ schemaVersion: 1, profile, timing, timingOnly: true,
      result: { stage: 'schedule', condition: 'inactive-seasonal-checkpoint', reason: 'inactive_seasonal_schedule_candidate', healthy: false, material: false },
      checkedAt: now, checkpointRunId: String(self.id), checkpointSourceSha: self.head_sha,
      merchantContacted: false, productionRecordsModified: false, ownerReceived: false,
      credential: 'built_in_own_repository_GITHUB_TOKEN', shouldRun: false, source: null,
      recoveryOutcome: { schemaVersion: 1, status: 'internal_recovery_pending', allAuthorizedMethodsExhausted: false, ownerAction: null, executionConfirmed: false, recoveryVerified: false } }, env);
  }
  const observation = await collect({ api: ownApi, profile, dateKey: timing.dateKey, now, excludeRunId: env.GITHUB_RUN_ID });
  const result = timing.shouldRun === false ? { stage: 'schedule', condition: 'inactive-seasonal-checkpoint', reason: 'inactive_seasonal_schedule_candidate', healthy: false, material: false } : classifySite({ ...observation, checkpoint: timing.checkpoint, now });
  const receipt = { schemaVersion: 1, profile, timing, result, checkedAt: now, checkpointRunId: String(self.id), checkpointSourceSha: self.head_sha, merchantContacted: false, productionRecordsModified: false, ownerReceived: false, credential: 'built_in_own_repository_GITHUB_TOKEN', shouldRun: false, source: observation.source || null };
  const execution = configuration({ root: env.GITHUB_WORKSPACE || process.cwd(), profile, at: now });
  receipt.executionConfiguration = execution;

  if (timing.shouldRun !== false && observation.source && observation.acceptedReceipt) {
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
          // Preserve the original failed publisher's public record ID. For a never-
          // committed event dispatch only the existing independently validating publisher.
          const endpoint = original ? `${root}/actions/runs/${original.id}/rerun-failed-jobs` : `${root}/actions/workflows/automated-checkout-publish.yml/dispatches`;
          try {
            await ownApi(endpoint, { method: 'POST', ...(original ? {} : { body: { ref: 'main', inputs: { source_run_id: observation.source.runId } } }) });
            receipt.publicationRequest = { status: 'API_accepted_execution_unconfirmed', endpoint, originalSourceRunId: observation.source.runId, originalObservedAt: observation.acceptedReceipt.observedAt };
          } catch (error) { receipt.publicationRequest = { status: 'failed_or_uncertain_no_retry', reason: safeReason(error), originalSourceRunId: observation.source.runId }; }
        }
      }
    }
  } else if (timing.shouldRun !== false && observation.source) {
    try { receipt.recoveryState = await collectRecoveryState({ api: ownApi, observation, profile, dateKey: timing.dateKey }); }
    catch (error) { receipt.stateBindingError = safeReason(error); }
    const plan = stageRecoveryPlan({ profile, dateKey: timing.dateKey, result, observation, state: receipt.recoveryState, accessReady: execution.accessReady });
    receipt.stagePlan = plan;
    if (plan.allowed && plan.kind === 'source') {
      try { receipt.originalRecoveryWiring = await requireOriginalRecoveryWiring({ api: ownApi, profile, source: observation.source }); }
      catch (error) { plan.allowed = false; plan.reason = safeReason(error); }
    }
    if (plan.allowed && plan.kind === 'source') {
      const blocker = await checkoutReplayBlocker(ownApi, profile, observation.publicRecord, self.id, timing.dateKey);
      if (blocker) Object.assign(plan, { allowed: false, action: 'escalate_without_recapture', merchantContact: false, reason: blocker });
    }
    if (plan.allowed) {
      const reservation = await reserveSiteRecovery({ api: ownApi, profile, dateKey: timing.dateKey, kind: plan.kind, sourceRunId: plan.sourceRunId, sha: self.head_sha });
      receipt.reservation = reservation;
      if (reservation.allowed) {
        const endpoint = `${root}/actions/runs/${plan.sourceRunId}/${plan.kind === 'cancel' ? 'cancel' : 'rerun-failed-jobs'}`;
        try {
          const latest = await ownApi(`${root}/actions/runs/${plan.sourceRunId}`);
          if (String(latest.id) !== plan.sourceRunId || latest.head_sha !== plan.sourceSha || latest.repository?.full_name !== SITES[profile].repository || latest.head_repository?.full_name !== SITES[profile].repository || latest.actor?.login !== env.GITHUB_ACTOR || latest.triggering_actor?.login !== env.GITHUB_ACTOR || latest.head_branch !== 'main' || latest.path !== '.github/workflows/automated-checkout-accept.yml' || latest.event !== 'schedule' || (plan.kind === 'source' ? latest.status !== 'completed' || Number(latest.run_attempt || 1) !== plan.originalRunAttempt : latest.status === 'completed')) throw Error('reserved_original_changed_no_side_effect');
          await ownApi(endpoint, { method: 'POST' });
          receipt.stageRequest = { status: 'API_accepted_execution_unconfirmed', action: plan.action, endpoint, originalSourceRunId: plan.sourceRunId, originalSourceSha: plan.sourceSha };
        } catch (error) {
          // Even a timeout or 403 consumes the durable one-shot. Cancellation is
          // never followed by a resume until a later checkpoint confirms terminal state.
          receipt.stageRequest = { status: 'failed_or_uncertain_no_retry', action: plan.action, originalSourceRunId: plan.sourceRunId, originalSourceSha: plan.sourceSha, reason: safeReason(error) };
        }
      }
    }
  }

  // Timing-only/skipped jobs are not merchant captures. Missing-run repair uses
  // the current site's guarded engine; it is not a cross-repository dispatch.
  let missing = missedRunDecision({ profile, dateKey: timing.dateKey, schedule: event.schedule, now, runCreatedAt: self.created_at, runs: observation.captureRuns, inventoryComplete: observation.captureInventoryComplete === true, currentRecord: observation.publicRecord, merchantStop: { cleared: execution.accessReady === true } });
  if (missing.shouldRun && !receipt.stageRequest && !receipt.publicationRequest) {
    const blocker = await checkoutReplayBlocker(ownApi, profile, observation.publicRecord, self.id, timing.dateKey);
    if (blocker) missing = { ...missing, shouldRun: false, reason: blocker };
  }
  receipt.missedRunDecision = missing;
  if (missing.shouldRun && !receipt.stageRequest && !receipt.publicationRequest) {
    const reservation = await reserveSiteRecovery({ api: ownApi, profile, dateKey: timing.dateKey, kind: 'missed-run', sourceRunId: '0', sha: self.head_sha });
    receipt.reservation = reservation;
    receipt.shouldRun = reservation.allowed;
    if (reservation.allowed) receipt.localExecution = { status: 'durably_reserved_existing_engine_output_not_execution', checkpointRunId: String(self.id), guard: { profile, dateKey: timing.dateKey, sourceSha: self.head_sha, reservationRef: reservation.ref }, runtimeMaxSiteAttempts: 6, runtimeMaxCaptureAttempts: 7 };
  }
  receipt.recoveryOutcome = recoveryOutcome({ result, plan: receipt.stagePlan || receipt.publicationPlan, state: receipt.recoveryState, request: receipt.stageRequest || receipt.publicationRequest || receipt.localExecution, missing, execution });
  return persistSiteRecoveryReceipt(receipt, env);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await siteRecoveryMain())); }
  catch (error) { console.error(safeReason(error)); process.exitCode = 1; }
}
