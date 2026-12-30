import { businessDate } from './supervisor-window.mjs';
import { createHash } from 'node:crypto';
import { SEASONAL_CHECKPOINTS as CHECKPOINTS, vancouverLocalTime as localTime, validBusinessDate as validDateKey, seasonalCheckpointTiming as checkpointTiming, scheduledBusinessDateForRun as scheduledBusinessDate, captureAt } from './supervisor-window.mjs';

// Central collection and site recovery share actual Vancouver timing.
// The helper discloses the official B.C. rule when hosted ICU data is obsolete.
export { CHECKPOINTS, localTime, validDateKey, checkpointTiming, scheduledBusinessDate };

export const OWNER = 'harrysandhar01-web';
export const SUPERVISOR = `${OWNER}/growth-guys-supervisor`;
export const STATE_BRANCH = 'watchdog-state';
export const SITES = Object.freeze({
  vip10: Object.freeze({ code: 'VIP10', repository: `${OWNER}/growth-guys-vip10-static`, origin: 'https://growthguysvip10.ca' }),
  growth10: Object.freeze({ code: 'GROWTH10', repository: `${OWNER}/growth-guys-growth10-static`, origin: 'https://growthguysgrowth10.ca' }),
});
export const PROTECTED_RECORDS = Object.freeze({ vip10: 'vip10-checkout-20261216052600-49727167244', growth10: 'growth10-checkout-20261216052300-49726806857' });
export const MERCHANT_STOP = Object.freeze({ runId: '49898646532', detectedAt: '2026-12-16T20:36:17.147Z', reason: 'HTTP403_Just_a_moment', cleared: false });
const iso = value => { const date = new Date(value); if (!Number.isFinite(date.getTime())) throw Error('invalid_timestamp'); return date.toISOString(); };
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
  if (!run && new Date(now) < new Date(captureAt(dateKey))) return classified('schedule', 'not-due', 'before_intended_business_date_21_01', { material: false });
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
  if (!publicRecord || publicRecord.code !== SITES[profile].code || !['Verified at Checkout', 'Verified at checkout'].includes(publicRecord.status)) return classified('readback', 'invalid-public-record', 'exact_site_code_and_checkout_status_required');
  const identity = receipts.find(receipt => receipt.sourceRunId === String(run.id) && receipt.sourceSha === run.head_sha && receipt.recordReference === publicRecord.record_reference && receipt.deploymentId);
  if (!identity) return classified('publication', 'missing-receipt', 'matching_source_SHA_record_and_deployment_receipt_required');
  if (businessDate(publicRecord.observed_at) !== dateKey) return classified('readback', 'stale', 'public_observation_not_intended_business_date');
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
export function ownerAlertDecision({ result, profile, dateKey, source, recoveryOutcomes = [] }) {
  const deny = reason => ({ eligible: false, reason });
  if (result.healthy || result.material === false) return deny('healthy_or_nonmaterial_internal_only');
  if (['in-progress', 'queued', 'stalled', 'partial-status', 'partial', 'status-unavailable', 'untrusted-run', 'wrong-business-date', 'not-due'].includes(result.condition) || ['authentication', 'authentication-or-storage'].includes(result.stage)) return deny('current_execution_or_status_unconfirmed_internal_only');
  // Only independently authenticated, current same-source site decisions qualify.
  // Attempts/POST acknowledgements alone cannot prove exhausted recovery.
  const relevant = recoveryOutcomes.filter(item => item.outcomeAuthenticated === true && item.sourceAuthenticated === true && item.dateKey === dateKey && (source ? item.sourceRunId === source.runId && item.sourceSha === source.sourceSha : !item.sourceRunId && !item.sourceSha));
  relevant.sort((a, b) => Number(b.artifactId) - Number(a.artifactId));
  const latest = relevant[0];
  const outcome = latest?.outcome;
  if (!outcome || outcome.allAuthorizedMethodsExhausted !== true || outcome.recoveryVerified === true || outcome.status !== 'blocked_external_authorization_required') return deny('authorized_recovery_pending_or_internal_only');
  const action = outcome.ownerAction;
  if (action?.code !== 'merchant_authorization' || action.evidence !== 'retained_HTTP403_security_stop_no_retry' || typeof action.action !== 'string' || action.action.length < 20 || action.action.length > 600) return deny('specific_external_owner_action_required');
  // One consolidated authorization request across dates, sources, stages and
  // checkpoints for the same site/retained external blocker. Internal recurrence
  // and recovery are still retained but do not reopen issues.
  return { eligible: true, profile, action, fingerprint: createHash('sha256').update(JSON.stringify(['owner-action-v2', profile, action.code, action.evidence])).digest('hex') };
}
export function incidentTransition(state, { profile, dateKey, result, source, now, checkpoint, recoveryOutcomes = [] }) {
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
  for (const item of Object.values(next.incidents)) {
    if (result.healthy && item.dateKey === dateKey && item.resolvedAt && item.resolvedBySourceRunId === source?.runId && !item.sourceRunId && item.stage === 'schedule') item.recoveryConfirmation = { status: 'independent_source_deployment_readback_verified', verifiedAt: iso(now), sourceRunId: source.runId, sourceSha: source.sourceSha, recordReference: result.recordReference, executionConfirmed: true, recoveryVerified: true };
    if (item.dateKey !== dateKey || item.sourceRunId !== (source?.runId || null) || item.sourceSha !== (source?.sourceSha || null)) continue;
    item.recoveryOutcomes ||= [];
    for (const outcome of recoveryOutcomes.filter(value => value.outcomeAuthenticated === true && value.dateKey === item.dateKey && value.sourceRunId === item.sourceRunId && value.sourceSha === item.sourceSha)) if (!item.recoveryOutcomes.some(value => value.artifactId === outcome.artifactId && value.checkpointRunId === outcome.checkpointRunId)) item.recoveryOutcomes.push(structuredClone(outcome));
    if (result.healthy && item.resolvedAt) item.recoveryConfirmation = { status: 'independent_source_deployment_readback_verified', verifiedAt: iso(now), sourceRunId: source.runId, sourceSha: source.sourceSha, recordReference: result.recordReference, executionConfirmed: true, recoveryVerified: true };
  }
  next.updatedAt = iso(now);
  const ownerAlert = ownerAlertDecision({ result, profile, dateKey, source, recoveryOutcomes });
  const fingerprint = ownerAlert.fingerprint || createHash('sha256').update(JSON.stringify(['internal-only', profile, dateKey, source?.runId, incident?.id, result.stage, result.condition])).digest('hex');
  const notify = ownerAlert.eligible && notificationDue(next.notifications.find(item => item.fingerprint === fingerprint), now);
  return { state: next, incident, key, fingerprint, notify, ownerAlert, resolvedIncidentIds: resolved };
}
export function reserveRecovery(state, key, plan, now, requestingRunId) {
  if (!plan.allowed || !state.incidents[key] || state.incidents[key].recovery?.dispatchCount >= 1) throw Error('unsafe_or_duplicate_recovery');
  if (Object.values(state.incidents).some(item => item.recovery?.dispatchCount >= 1 && item.recovery.sourceRunId === plan.sourceRunId && item.recovery.sourceSha === plan.sourceSha)) throw Error('original_source_already_reserved_across_stages');
  const next = structuredClone(state);
  next.incidents[key].recovery = { dispatchCount: 1, status: 'reserved', reservedAt: iso(now), requestingRunId: String(requestingRunId), sourceRunId: plan.sourceRunId, sourceSha: plan.sourceSha, action: plan.action, result: null };
  return next;
}
export function notificationBody({ profile, dateKey, result, incident, checkpoint, now, diagnosticUrl, ownerAction }) {
  if (!/^https:\/\/github\.com\/harrysandhar01-web\/growth-guys-supervisor\/actions\/runs\/\d+$/.test(diagnosticUrl || '')) throw Error('private_diagnostic_link_required');
  const detected = localTime(now);
  return `@${OWNER}\n\n${SITES[profile].code} • external authorization required\n\nDetected: ${iso(now)} (${detected.local}). Business date: ${dateKey}; checkpoint: ${checkpoint}.\nTiming: ${detected.timezone}; actual Vancouver policy ${detected.offsetPolicy}; rule source ${detected.timezoneRuleSource}. Official B.C. source: ${detected.officialTimeSource}.\nStage: ${result.stage}. Condition: ${result.condition}. Reason: ${result.reason}.\nIncident: ${incident?.id || 'none'}. Original source run: ${incident?.sourceRunId || 'not available'}.\nAll authorized safe recovery methods for this external blocker are exhausted; no security bypass or recapture is authorized.\nRequired owner action: ${ownerAction?.action || 'Specific external action must be confirmed before sending.'}\nRoutine failures, duplicate checkpoints and recovered incidents remain internal.\n\nPrivate diagnostics: ${diagnosticUrl}\n\nExecution success ≠ checkout acceptance ≠ publication ≠ public readback. GitHub issue API acceptance is not proof of owner receipt. No email delivery is claimed.`;
}
