import { createHash } from 'node:crypto';

export const OWNER = 'harrysandhar01-web';
export const SUPERVISOR = `${OWNER}/growth-guys-supervisor`;
export const STATE_BRANCH = 'watchdog-state';
export const SITES = Object.freeze({
  vip10: Object.freeze({ code: 'VIP10', repository: `${OWNER}/growth-guys-vip10-static`, origin: 'https://growthguysvip10.ca' }),
  growth10: Object.freeze({ code: 'GROWTH10', repository: `${OWNER}/growth-guys-growth10-static`, origin: 'https://growthguysgrowth10.ca' }),
});
export const CHECKPOINTS = Object.freeze({ '45 3 * * *': 'preflight', '55 3 * * *': 'readiness', '4 4 * * *': 'missed-start', '5 4 * * *': 'material-failure', '10 4 * * *': 'persistent-failure', '15 4 * * *': 'window-outcome', '25 4 * * *': 'continued-recovery' });
export const PROTECTED_RECORDS = Object.freeze({ vip10: 'vip10-checkout-20261216052600-49727167244', growth10: 'growth10-checkout-20261216052300-49726806857' });
export const MERCHANT_STOP = Object.freeze({ runId: '49898646532', detectedAt: '2026-12-16T20:36:17.147Z', reason: 'HTTP403_Just_a_moment', cleared: false });
const iso = value => { const date = new Date(value); if (!Number.isFinite(date.getTime())) throw Error('invalid_timestamp'); return date.toISOString(); };
export function localTime(value) {
  const shifted = new Date(new Date(iso(value)).getTime() - 7 * 3600000);
  return { dateKey: shifted.toISOString().slice(0, 10), local: `${shifted.toISOString().slice(0, 19)}-07:00`, timezone: 'America/Vancouver', offsetPolicy: 'owner_fixed_UTC_minus_07' };
}
export function validDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '') || iso(`${value}T12:00:00Z`).slice(0, 10) !== value) throw Error('invalid_business_date');
  return value;
}
export function checkpointTiming({ schedule, runCreatedAt, executionAt }) {
  if (!CHECKPOINTS[schedule]) throw Error('unsupported_checkpoint_cron');
  const [minute, hour] = schedule.split(' ').map(Number);
  const nominal = new Date(iso(runCreatedAt)); nominal.setUTCHours(hour, minute, 0, 0);
  if (nominal > new Date(runCreatedAt)) nominal.setUTCDate(nominal.getUTCDate() - 1);
  return { checkpoint: CHECKPOINTS[schedule], ...localTime(nominal), inferredNominalAt: nominal.toISOString(), nominalBasis: 'most_recent_tick_before_authenticated_run_created_at', runCreatedAt: iso(runCreatedAt), executionAt: iso(executionAt), delaySeconds: Math.max(0, (new Date(executionAt) - nominal) / 1000), precisionGuaranteed: false };
}
export function scheduledBusinessDate(run) {
  const nominal = new Date(iso(run.created_at)); nominal.setUTCHours(4, 1, 0, 0);
  if (nominal > new Date(run.created_at)) nominal.setUTCDate(nominal.getUTCDate() - 1);
  return localTime(nominal).dateKey;
}
export function authenticateRun(profile, run, workflow, commit) {
  const site = SITES[profile];
  if (!site || run.repository?.full_name !== site.repository || run.head_repository?.full_name !== site.repository || run.repository?.owner?.login !== OWNER) throw Error('site_run_repository_mismatch');
  if (run.actor?.login !== OWNER || run.triggering_actor?.login !== OWNER || run.head_branch !== 'main' || !/^[a-f0-9]{40}$/.test(run.head_sha || '') || commit?.sha !== run.head_sha) throw Error('run_actor_branch_or_SHA_mismatch');
  if (String(run.workflow_id) !== String(workflow.id) || run.path?.split('@')[0] !== workflow.path || !['.github/workflows/automated-checkout-accept.yml', '.github/workflows/automated-checkout-publish.yml'].includes(workflow.path)) throw Error('run_workflow_mismatch');
  if (!['schedule', 'workflow_dispatch', 'workflow_run'].includes(run.event)) throw Error('run_event_not_authorized');
  return { profile, repository: site.repository, runId: String(run.id), workflowId: workflow.id, workflowPath: workflow.path, sourceSha: run.head_sha, actor: run.actor.login, sourceAuthenticated: true };
}
export const STAGES = Object.freeze(['browser-startup', 'browser-readiness', 'product-selection', 'checkout-navigation', 'code-rejection', 'evidence', 'validation', 'publication', 'deployment', 'readback']);
export function stageFromStep(name = '') {
  if (/install.*browser|browser.*startup/i.test(name)) return 'browser-startup';
  if (/readiness|navigation.*merchant/i.test(name)) return 'browser-readiness';
  if (/product.*select|eligible.*product/i.test(name)) return 'product-selection';
  if (/checkout.*navig|capture exact-code/i.test(name)) return 'checkout-navigation';
  if (/rejected.*code|code.*reject/i.test(name)) return 'code-rejection';
  if (/artifact|retain.*package|screenshot|evidence.*retained/i.test(name)) return 'evidence';
  if (/handoff|accept validated|validate|revalidate/i.test(name)) return 'validation';
  if (/deploy|configure-pages|build.*deployment/i.test(name)) return 'deployment';
  if (/readback|read.back|uncached/i.test(name)) return 'readback';
  if (/projection|commit.*public|publish/i.test(name)) return 'publication';
  return 'execution';
}
function classified(stage, condition, reason, extra = {}) { return { stage, condition, reason, healthy: false, ...extra }; }
export function classifySite({ profile, dateKey, checkpoint, run, jobs = [], jobsComplete = true, artifacts = [], artifactsComplete = true, publicRecord, readback, receipts = [], workflowActive = true, accessError, retainedFailure, preflight, now }) {
  if (!SITES[profile]) throw Error('invalid_profile'); validDateKey(dateKey); iso(now);
  if (accessError) return classified('authentication', 'status-unavailable', accessError);
  if (!workflowActive) return classified('schedule', 'disabled-workflow', 'site_workflow_not_active');
  if (['preflight', 'readiness'].includes(checkpoint) && preflight?.merchantConnectivity === 'BLOCKED_known_HTTP403_no_repeat') return classified('merchant-authorization', 'blocked', 'known_HTTP403_Just_a_moment_no_connectivity_repeat_authorized');
  if (['preflight', 'readiness'].includes(checkpoint) && !run) return classified('preflight', 'readiness-unconfirmed', 'no_due_checkout_expected_before_21_01', { material: false });
  if (!run && new Date(now) < new Date(`${dateKey}T21:01:00-07:00`)) return classified('schedule', 'not-due', 'before_intended_business_date_21_01', { material: false });
  if (!run) return classified('schedule', 'missing', 'no_authenticated_due_scheduled_run');
  if (!run.sourceAuthenticated) return classified('authentication', 'untrusted-run', 'run_not_independently_authenticated');
  if (scheduledBusinessDate(run) !== dateKey) return classified('schedule', 'wrong-business-date', 'run_does_not_belong_to_intended_date');
  if (!jobsComplete || !artifactsComplete) return classified('execution', 'partial-status', 'bounded_API_inventory_incomplete');
  const ageMinutes = (new Date(now) - new Date(run.run_started_at || run.created_at)) / 60000;
  if (['queued', 'requested', 'waiting', 'pending'].includes(run.status)) return classified('execution', 'queued', 'run_has_not_started', { ageMinutes });
  const failed = jobs.flatMap(job => (job.steps || []).filter(step => ['failure', 'cancelled', 'timed_out'].includes(step.conclusion)).map(step => ({ job, step })))[0];
  const running = jobs.flatMap(job => (job.steps || []).filter(step => step.status === 'in_progress').map(step => ({ job, step })))[0];
  const stage = stageFromStep(failed?.step?.name || running?.step?.name);
  if (run.status !== 'completed') {
    const start = running?.step?.started_at || run.run_started_at || run.created_at;
    return classified(stage, (new Date(now) - new Date(start)) / 60000 >= 10 ? 'stalled' : 'in-progress', 'workflow_not_terminal', { ageMinutes });
  }
  if (['cancelled', 'skipped', 'timed_out', 'action_required', 'stale', 'startup_failure'].includes(run.conclusion)) return classified(stage, run.conclusion === 'timed_out' ? 'timedout' : run.conclusion, 'workflow_terminal_without_verified_readback');
  const skippedLane = jobs.find(job => /capture-and-accept/.test(job.name) && job.conclusion === 'skipped');
  if (skippedLane) return classified('execution', 'skipped', 'capture_lane_skipped_not_checkout_success');
  if (!jobs.length) return classified('execution', 'partial', 'completed_workflow_has_no_jobs');
  if (retainedFailure) return classified(retainedFailure.stage, retainedFailure.condition, retainedFailure.reason);
  if (run.conclusion !== 'success') return classified(stage, failed?.step?.conclusion === 'timed_out' ? 'timedout' : 'failed', 'workflow_failed_exact_error_not_inferred_from_success');
  const accepted = artifacts.find(item => item.name === 'automated-checkout-acceptance' && !item.expired);
  if (!accepted) return classified('evidence', 'missing-artifact', 'Actions_success_is_not_accepted_checkout_evidence');
  if (!receipts.length) return classified('publication', 'missing-receipt', 'accepted_evidence_is_not_publication');
  if (!publicRecord || publicRecord.code !== SITES[profile].code || publicRecord.status !== 'Verified at checkout') return classified('readback', 'invalid-public-record', 'exact_site_code_and_checkout_status_required');
  const identity = receipts.find(receipt => receipt.sourceRunId === String(run.id) && receipt.sourceSha === run.head_sha && receipt.recordReference === publicRecord.record_reference && receipt.deploymentId);
  if (!identity) return classified('publication', 'missing-receipt', 'matching_source_SHA_record_and_deployment_receipt_required');
  if (localTime(publicRecord.observed_at).dateKey !== dateKey) return classified('readback', 'stale', 'public_observation_not_intended_business_date');
  if (!readback?.verified || readback.recordReference !== publicRecord.record_reference || readback.code !== SITES[profile].code || readback.sourceRunId !== String(run.id) || !readback.verifiedAt) return classified('readback', 'inconsistent', 'independent_same_record_live_readback_required');
  return { stage: 'readback', condition: 'verified', healthy: true, reason: 'matching_authenticated_source_deployment_and_independent_readback', recordReference: publicRecord.record_reference };
}
export function recoveryPlan({ profile, incident, source, currentRecord, acceptedReceipt, publisherActive = false, publisherInventoryComplete = true, result }) {
  const deny = reason => ({ allowed: false, action: 'escalate_without_recapture', reason });
  if (result?.healthy) return deny('verified_readback_requires_no_recovery');
  if (!SITES[profile] || !incident || !source?.sourceAuthenticated) return deny('authenticated_exact_original_source_required');
  if (source.profile !== profile || source.repository !== SITES[profile].repository || incident.sourceRunId !== source.runId || incident.sourceSha !== source.sourceSha) return deny('exact_incident_source_mismatch');
  if (publisherActive || !publisherInventoryComplete) return deny('publisher_active_or_status_unconfirmed_no_overlapping_request');
  if (!['publication', 'deployment', 'readback'].includes(incident.stage)) return deny('retained_stage_adapter_unavailable_no_full_run_rerun');
  if (!acceptedReceipt?.validated || acceptedReceipt.profile !== profile || acceptedReceipt.sourceRunId !== source.runId || acceptedReceipt.sourceSha !== source.sourceSha || !acceptedReceipt.recordReference || !acceptedReceipt.observedAt) return deny('exact_valid_accepted_original_evidence_required');
  if (Object.values(PROTECTED_RECORDS).includes(acceptedReceipt.recordReference)) return deny('protected_manual_record_never_rerun');
  if (!Number.isFinite(Date.parse(acceptedReceipt.observedAt))) return deny('valid_original_observation_time_required');
  const exactCommittedEvent = currentRecord?.evidence_event_key === acceptedReceipt.recordReference && currentRecord.observed_at === acceptedReceipt.observedAt && currentRecord.evidence_sha256 === acceptedReceipt.screenshotSha256 && currentRecord.run_type === 'automated';
  if (currentRecord?.record_reference && !Number.isFinite(Date.parse(currentRecord.observed_at))) return deny('current_record_time_unconfirmed_no_overwrite');
  if (currentRecord?.record_reference && currentRecord.record_reference !== acceptedReceipt.recordReference && new Date(currentRecord.observed_at) >= new Date(acceptedReceipt.observedAt) && !exactCommittedEvent) return deny('newer_or_equal_accepted_record_must_not_be_overwritten');
  if (incident.recovery?.dispatchCount >= 1) return deny('durable_one_shot_already_reserved');
  return { allowed: true, action: 'exact_source_publication_only', sourceRunId: source.runId, sourceSha: source.sourceSha, workflow: 'automated-checkout-publish.yml', repository: SITES[profile].repository, recordReference: acceptedReceipt.recordReference, observedAt: acceptedReceipt.observedAt, reuseCommittedEvent: exactCommittedEvent, maxDispatches: 1, merchantContact: false };
}
export function notificationDue(entry, now) {
  if (!entry) return true;
  // Only an explicit rate-limit refusal is safely retryable. Timeouts and 5xx
  // responses can follow a committed issue creation and must not be re-POSTed.
  return entry.status === 'temporary_refusal_not_delivered' && entry.error === 'github_API_429_POST' && typeof entry.title === 'string' && typeof entry.body === 'string' && (entry.attempts || 1) < 3 && Number.isFinite(Date.parse(entry.nextAttemptAt)) && Date.parse(now) >= Date.parse(entry.nextAttemptAt);
}
export function retainRecoveryExecutions(state, executions = []) {
  const next = structuredClone(state);
  for (const execution of executions) {
    for (const incident of Object.values(next.incidents)) {
      if (incident.profile !== next.profile || incident.dateKey !== execution.dateKey || incident.sourceRunId !== execution.sourceRunId || incident.sourceSha !== execution.sourceSha) continue;
      incident.siteRecoveryExecutions ||= [];
      if (!incident.siteRecoveryExecutions.some(item => item.checkpointRunId === execution.checkpointRunId && item.artifactId === execution.artifactId)) incident.siteRecoveryExecutions.push(structuredClone(execution));
    }
  }
  return next;
}
export function incidentTransition(state, { profile, dateKey, result, source, now, checkpoint }) {
  validDateKey(dateKey); iso(now);
  if (state && (state.schemaVersion !== 1 || state.profile !== profile || !state.incidents || !Array.isArray(state.notifications))) throw Error('durable_state_identity_invalid');
  const next = structuredClone(state || { schemaVersion: 1, profile, incidents: {}, notifications: [], recurringFailures: {} });
  next.recurringFailures ||= {};
  const key = `${profile}:${dateKey}:${source?.runId || 'missing'}:${result.stage}`;
  let incident = next.incidents[key];
  const resolved = [];
  if (result.healthy) {
    // Only the same source/date may resolve earlier stages. Other sources remain unresolved.
    for (const item of Object.values(next.incidents)) if (source?.sourceAuthenticated && item.dateKey === dateKey && ((item.sourceRunId === source.runId && item.sourceSha === source.sourceSha) || (!item.sourceRunId && item.stage === 'schedule' && item.condition === 'missing')) && !item.resolvedAt) { item.resolvedAt = iso(now); item.status = 'resolved'; item.readbackRecordReference = result.recordReference; item.resolvedBySourceRunId = source.runId; resolved.push(item.id); }
    incident = next.incidents[key];
  } else if (result.material !== false) {
    if (!incident || incident.resolvedAt) {
      // Keep prior recovery reservations and incident IDs across recurrence. Replacing
      // this key without archiving it would reset the exact-source one-shot budget.
      if (incident) next.incidents[`${key}:history:${incident.id}`] = incident;
      const recurrence = (next.recurringFailures[result.stage] || 0) + 1; next.recurringFailures[result.stage] = recurrence;
      incident = { id: createHash('sha256').update(`${key}:${now}:${recurrence}`).digest('hex').slice(0, 24), profile, dateKey, stage: result.stage, sourceRunId: source?.runId || null, sourceSha: source?.sourceSha || null, detectedAt: iso(now), status: 'open', recurrence, recovery: null };
      next.incidents[key] = incident;
    }
    incident.lastSeenAt = iso(now); incident.condition = result.condition; incident.reason = result.reason;
  }
  next.updatedAt = iso(now);
  const fingerprint = createHash('sha256').update(JSON.stringify([profile, dateKey, source?.runId, result.healthy ? resolved.sort() : incident?.id || null, result.stage, result.condition, incident?.recovery?.status || null, !result.healthy && ['persistent-failure', 'window-outcome'].includes(checkpoint) ? checkpoint : null])).digest('hex');
  const notify = result.material !== false && (!result.healthy || resolved.length > 0) && notificationDue(next.notifications.find(item => item.fingerprint === fingerprint), now);
  return { state: next, incident, key, fingerprint, notify, resolvedIncidentIds: resolved };
}
export function reserveRecovery(state, key, plan, now, requestingRunId) {
  if (!plan.allowed || !state.incidents[key] || state.incidents[key].recovery?.dispatchCount >= 1) throw Error('unsafe_or_duplicate_recovery');
  if (Object.values(state.incidents).some(item => item.recovery?.dispatchCount >= 1 && item.recovery.sourceRunId === plan.sourceRunId && item.recovery.sourceSha === plan.sourceSha)) throw Error('original_source_already_reserved_across_stages');
  const next = structuredClone(state);
  next.incidents[key].recovery = { dispatchCount: 1, status: 'reserved', reservedAt: iso(now), requestingRunId: String(requestingRunId), sourceRunId: plan.sourceRunId, sourceSha: plan.sourceSha, action: plan.action, result: null };
  return next;
}
export function notificationBody({ profile, dateKey, result, incident, checkpoint, now, diagnosticUrl }) {
  if (!/^https:\/\/github\.com\/harrysandhar01-web\/growth-guys-supervisor\/actions\/runs\/\d+$/.test(diagnosticUrl || '')) throw Error('private_diagnostic_link_required');
  return `@${OWNER}\n\n${SITES[profile].code} • ${dateKey} • ${checkpoint}\n\nDetected: ${iso(now)} (${localTime(now).local}, America/Vancouver fixed UTC−07).\nStage: ${result.stage}. Condition: ${result.condition}. Reason: ${result.reason}.\nIncident: ${incident?.id || 'none'}. Original source run: ${incident?.sourceRunId || 'not available'}.\nRecovery: ${incident?.recovery?.status || 'not dispatched; no merchant recapture'}. Manual intervention: ${result.healthy ? 'not required for this verified source' : 'required if the retained-stage adapter or authorization is unavailable'}.\n\nPrivate diagnostics: ${diagnosticUrl}\n\nExecution success ≠ checkout acceptance ≠ publication ≠ public readback. GitHub issue API acceptance is not proof of owner receipt. No email delivery is claimed.`;
}
