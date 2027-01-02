import { businessDate } from '../lib/supervisor-window.mjs';
import { createHash } from 'node:crypto';
import { SITES, OWNER, scheduledBusinessDate, localTime } from './github-watchdog.mjs';
import { archiveFiles, inventory, timingArtifactName, bindRecoveryExecution } from './github-watchdog-collector.mjs';
import { stateArtifactIdentity } from './checkout-state-restore-policy.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const stopped = value => /merchant_authorization_lost|merchant_access_not_authorized|security|challenge|HTTP[_ ]?(?:401|403|429)|forbidden|unauthorized|rate.limit/i.test(String(value || ''));
const safe = value => typeof value === 'string' && /^[a-zA-Z0-9_:.-]{1,180}$/.test(value) ? value : 'private_diagnostic_withheld';
export const SOURCE_REPAIR_LIMIT = 1; // Runtime retains its six site attempts and seven capture attempts.

export function bindRecoveryState({ profile, dateKey, source, run, artifact, files, manualIdentity = null }) {
  const identity = stateArtifactIdentity(artifact, profile);
  const originalDateBound = manualIdentity
    ? run.event === 'workflow_dispatch' && manualIdentity.eventName === run.event && manualIdentity.mode === 'live' && manualIdentity.scheduledAt === null && manualIdentity.profile === profile && manualIdentity.repository === SITES[profile]?.repository && manualIdentity.runId === String(run.id) && manualIdentity.sourceRevision === run.head_sha && manualIdentity.dateKey === dateKey && businessDate(run.created_at) === dateKey
    : scheduledBusinessDate(run) === dateKey;
  if (!SITES[profile] || source?.sourceAuthenticated !== true || source.profile !== profile || source.repository !== SITES[profile].repository || source.runId !== String(run.id) || source.sourceSha !== run.head_sha || run.sourceAuthenticated !== true || !originalDateBound || !identity || identity.runId !== source.runId || identity.attempt !== Number(run.run_attempt || 1) || artifact.workflow_run?.head_sha !== source.sourceSha || artifact.workflow_run?.head_branch !== 'main') throw Error('exact_source_attempt_state_required');
  const names = Object.keys(files).filter(name => name.endsWith('/attempt-ledger.json'));
  const relative = `${profile}/${dateKey}/attempt-ledger.json`;
  if (names.length !== 1 || names[0] !== relative) throw Error('unique_same_lane_date_ledger_required');
  const ledger = JSON.parse(files[names[0]]);
  if (ledger.schemaVersion !== 2 || ledger.profile !== profile || ledger.dateKey !== dateKey || !Array.isArray(ledger.attempts) || ledger.attempts.length > 6 || typeof ledger.terminal !== 'boolean' || typeof ledger.stage !== 'string' || !Number.isInteger(ledger.captureAttempts || 0) || (ledger.captureAttempts || 0) < 0 || (ledger.captureAttempts || 0) > 7 || ledger.attempts.some((item, index) => item.attempt !== index + 1)) throw Error('durable_attempt_budget_binding_required');
  if (ledger.browserRecoveries !== undefined && (!Number.isInteger(ledger.browserRecoveries) || ledger.browserRecoveries < 0 || ledger.browserRecoveries > 6)) throw Error('durable_browser_recovery_budget_required');
  let handoffBound = false;
  if (ledger.stage === 'handoff_ready') {
    const prefix = `${profile}/${dateKey}/evidence/`, bytes = files[`${prefix}checkout-package.json`];
    if (!bytes || digest(bytes) !== ledger.packageSha256) throw Error('original_handoff_package_hash_required');
    const pkg = JSON.parse(bytes);
    if (pkg.schemaVersion !== 2 || pkg.profileId !== profile || pkg.code !== SITES[profile].code || pkg.dateKey !== dateKey || pkg.observedAt !== ledger.observedAt || pkg.fixture !== false || pkg.provenance?.fixture !== false || pkg.provenance?.repository !== SITES[profile].repository || String(pkg.provenance?.runId) !== source.runId || pkg.provenance?.sourceRevision !== source.sourceSha || pkg.provenance?.workflow !== '.github/workflows/automated-checkout-accept.yml' || pkg.checkoutVerified !== true || pkg.handoffEligible !== true || pkg.evidence?.kind !== 'original-screenshot' || pkg.evidence?.transformed !== false || !Number.isFinite(Date.parse(pkg.observedAt))) throw Error('exact_original_handoff_identity_required');
    if (manualIdentity && (pkg.provenance.githubActions !== true || !/^[1-9]\d*$/.test(String(pkg.provenance.runAttempt || '')) || Number(pkg.provenance.runAttempt) > identity.attempt || businessDate(pkg.observedAt) !== dateKey || Date.parse(pkg.observedAt) < Date.parse(manualIdentity.runCreatedAt) || pkg.scope?.reached_checkout_payment_screen !== true || ['personal_details_entered', 'contact_details_entered', 'identity_entered', 'address_entered', 'payment_details_entered', 'order_submitted', 'payment_submitted'].some(key => pkg.scope[key] !== false))) throw Error('exact_manual_handoff_event_attempt_safety_required');
    for (const item of [pkg.evidence, pkg.sourceHtml, pkg.structuredObservation, pkg.productSourceHtml]) {
      if (!item || !/^[\w.-]+$/.test(item.path || '') || ['.', '..'].includes(item.path) || !files[prefix + item.path]?.length || digest(files[prefix + item.path]) !== item.sha256) throw Error('original_handoff_bytes_required');
    }
    handoffBound = true;
  }
  return { sourceAuthenticated: true, profile, dateKey, sourceRunId: source.runId, sourceSha: source.sourceSha, runAttempt: identity.attempt, artifactId: artifact.id, ledgerSha256: digest(files[names[0]]), observedAt: ledger.observedAt || null, stage: ledger.stage, terminal: ledger.terminal, attemptsUsed: ledger.attempts.length, captureAttempts: ledger.captureAttempts || 0, browserRecoveries: ledger.browserRecoveries || 0, reason: safe(ledger.terminalReason || ledger.lastFailure || 'no_retained_failure'), securityStop: stopped(ledger.terminalReason) || stopped(ledger.lastFailure) || ledger.challenge === true || ledger.securityChallenge === true || ledger.challengeDetected === true, handoffBound };
}

export async function collectRecoveryState({ api, observation, profile, dateKey }) {
  const { source, run } = observation;
  if (!source || !run || run.status !== 'completed' || observation.artifactsComplete !== true) return null;
  const matches = (observation.artifacts || []).filter(item => {
    const identity = stateArtifactIdentity(item, profile);
    return identity?.runId === source.runId && identity.attempt === Number(run.run_attempt || 1);
  });
  if (matches.length !== 1) return null;
  const files = archiveFiles(await api(`repos/${SITES[profile].repository}/actions/artifacts/${matches[0].id}/zip`, { raw: true }), { maxEntries: 3000 });
  return bindRecoveryState({ profile, dateKey, source, run, artifact: matches[0], files });
}

export function stageRecoveryPlan({ profile, dateKey, result, observation, state, accessReady }) {
  const deny = reason => ({ allowed: false, reason, merchantContact: false });
  const { source, run } = observation;
  if (result.healthy || result.material === false) return deny('no_recovery_required');
  if (!source?.sourceAuthenticated || source.profile !== profile || source.repository !== SITES[profile]?.repository || source.runId !== String(run?.id) || source.sourceSha !== run?.head_sha || scheduledBusinessDate(run) !== dateKey) return deny('authenticated_same_date_original_source_required');
  if (stopped(result.reason) || result.stage === 'merchant-authorization' || state?.securityStop) return deny('security_stop_no_retry_or_bypass');
  if (observation.captureInventoryComplete !== true || observation.jobsComplete !== true || observation.artifactsComplete !== true || observation.publisherInventoryComplete !== true || observation.publisherActive || (observation.captureRuns || []).some(item => String(item.id) !== source.runId && item.status !== 'completed')) return deny('complete_nonoverlapping_lane_inventory_required');
  if (observation.acceptedReceipt) return deny('accepted_original_uses_publication_only');
  const current = observation.publicRecord;
  if (!current || current.code !== SITES[profile].code || !Number.isFinite(Date.parse(current.observed_at))) return deny('authoritative_same_site_current_record_required');
  if (['Verified at Checkout', 'Verified at checkout', 'accepted'].includes(current.status) && (state?.handoffBound ? Date.parse(current.observed_at) >= Date.parse(state.observedAt) : businessDate(current.observed_at) >= dateKey)) return deny('accepted_same_date_or_newer_no_repeat');
  if (['in-progress', 'queued'].includes(result.condition) && !(result.condition === 'queued' && result.ageMinutes >= 10)) return deny('original_execution_still_within_bound');
  if (run.status !== 'completed') {
    if (result.condition !== 'stalled' && !(result.condition === 'queued' && result.ageMinutes >= 10)) return deny('terminal_original_or_bounded_stall_required');
    // Reserve cancellation before POST; do not rerun until GitHub confirms terminal and retained state binds.
    return { allowed: true, action: 'cancel_stalled_original', kind: 'cancel', sourceRunId: source.runId, sourceSha: source.sourceSha, merchantContact: false, maxRequests: 1 };
  }
  if (!state?.sourceAuthenticated || state.sourceRunId !== source.runId || state.sourceSha !== source.sourceSha || state.dateKey !== dateKey) return deny('bound_retained_original_state_required_no_fresh_capture');
  if (state.terminal || state.stage === 'capture_in_progress' || state.stage === 'accepted') return deny('terminal_or_interrupted_original_no_recapture');
  if (!['failure', 'cancelled', 'timed_out', 'startup_failure'].includes(run.conclusion)) return deny('failed_original_jobs_required_no_full_rerun');
  if (!state.handoffBound && (state.attemptsUsed >= 6 || state.captureAttempts >= 7 || state.browserRecoveries >= 6)) return deny('durable_runtime_attempts_exhausted');
  if (['validation', 'evidence'].includes(result.stage) && !state.handoffBound) return deny('original_handoff_required_no_screenshot_recapture');
  if (!state.handoffBound && accessReady !== true) return deny('merchant_security_clearance_required');
  if (!['browser-startup', 'browser-readiness', 'product-selection', 'checkout-navigation', 'evidence', 'validation', 'execution'].includes(result.stage) || /mismatch|integrity|facts_incomplete|not_blank|unconfirmed|code.*reject/i.test(result.reason || '')) return deny('nonretryable_integrity_or_business_failure');
  return { allowed: true, action: 'resume_exact_original_failed_jobs', kind: 'source', sourceRunId: source.runId, sourceSha: source.sourceSha, retainedArtifactId: state.artifactId, originalRunAttempt: state.runAttempt, handoffOnly: state.handoffBound, maxRequests: SOURCE_REPAIR_LIMIT, merchantContact: !state.handoffBound };
}

// Outcomes are private decisions, not checkout/publication success. A retry budget
// exhausted alone is an internal engineering problem, not an owner notification.
export function recoveryOutcome({ result, plan, state, request, missing, execution }) {
  const base = { schemaVersion: 1, status: 'internal_recovery_pending', allAuthorizedMethodsExhausted: false, ownerAction: null, executionConfirmed: false, recoveryVerified: false };
  if (result.healthy) return { ...base, status: 'independent_readback_verified', executionConfirmed: true, recoveryVerified: true };
  if (request || plan?.allowed || missing?.shouldRun) return base;
  if (result.material === false || ['in-progress', 'queued', 'not-due'].includes(result.condition)) return base;
  const security = state?.securityStop || result.stage === 'merchant-authorization' || stopped(result.reason) || (result.stage === 'schedule' && result.condition === 'missing' && missing?.reason === 'known_HTTP403_security_stop_no_retry' && execution?.accessReady !== true) || (plan?.reason === 'merchant_security_clearance_required' && execution?.accessReady !== true);
  if (security) return { ...base, status: 'blocked_external_authorization_required', allAuthorizedMethodsExhausted: true, ownerAction: { code: 'merchant_authorization', action: 'Obtain merchant confirmation resolving the retained HTTP403/security stop and provision current same-site anonymous read-only execution approval on the authorized GitHub host.', evidence: 'retained_HTTP403_security_stop_no_retry' } };
  if (state?.terminal || plan?.reason === 'durable_runtime_attempts_exhausted') return { ...base, status: 'authorized_recovery_exhausted_internal', allAuthorizedMethodsExhausted: true };
  return base;
}

// Re-read exact authenticated checkpoint artifacts; never trust a supplied outcome
// flag or a dispatch acknowledgement to prove execution, exhaustion or recovery.
export async function collectRecoveryOutcomes({ api, profile, dateKey, observation }) {
  const outcomes = [];
  const checkpoints = new Map((observation.recoveryExecutions || []).map(item => [item.checkpointRunId, item]));
  for (const checkpoint of [...checkpoints.values()].slice(0, 10)) {
    const root = `repos/${SITES[profile].repository}`;
    const run = await api(`${root}/actions/runs/${checkpoint.checkpointRunId}`);
    if (String(run.id) !== checkpoint.checkpointRunId || run.repository?.full_name !== SITES[profile].repository || run.head_repository?.full_name !== SITES[profile].repository || run.actor?.login !== OWNER || run.triggering_actor?.login !== OWNER || run.head_sha !== checkpoint.checkpointSourceSha || run.head_branch !== 'main' || run.path !== '.github/workflows/automated-checkout-accept.yml' || run.event !== 'schedule' || run.status !== 'completed') throw Error('recovery_outcome_checkpoint_identity_required');
    const artifacts = await inventory(api, `${root}/actions/runs/${run.id}/artifacts`, 'artifacts');
    const matches = artifacts.rows.filter(item => item.name === timingArtifactName(run) && !item.expired);
    if (!artifacts.complete || matches.length !== 1) throw Error('unique_complete_recovery_outcome_artifact_required');
    const files = archiveFiles(await api(`${root}/actions/artifacts/${matches[0].id}/zip`, { raw: true }));
    const bound = bindRecoveryExecution(profile, { ...run, sourceAuthenticated: true }, matches[0], files);
    const receipt = JSON.parse(files['site-recovery.json'] || files['private-results/site-recovery.json']);
    const outcome = receipt.recoveryOutcome;
    if (!outcome) continue; // Legacy routine failures cannot produce new owner alerts.
    if (receipt.checkpointRunId !== String(run.id) || receipt.checkpointSourceSha !== run.head_sha || !Number.isFinite(Date.parse(receipt.checkedAt)) || Date.parse(receipt.checkedAt) < Date.parse(run.run_started_at || run.created_at) || matches[0].created_at && Date.parse(receipt.checkedAt) >= Date.parse(matches[0].created_at) + 1000) throw Error('current_checkpoint_outcome_time_and_identity_required');
    if (bound.dateKey !== dateKey || outcome.schemaVersion !== 1 || typeof outcome.allAuthorizedMethodsExhausted !== 'boolean' || typeof outcome.executionConfirmed !== 'boolean' || typeof outcome.recoveryVerified !== 'boolean') throw Error('recovery_outcome_schema_required');
    const source = receipt.source;
    if (source && (source.runId !== observation.source?.runId || source.sourceSha !== observation.source?.sourceSha)) continue;
    const stageRequest = receipt.stageRequest;
    if (stageRequest && (!source || stageRequest.originalSourceRunId !== source.runId || stageRequest.originalSourceSha !== source.sourceSha || !['API_accepted_execution_unconfirmed', 'failed_or_uncertain_no_retry'].includes(stageRequest.status) || !['cancel_stalled_original', 'resume_exact_original_failed_jobs'].includes(stageRequest.action) || stageRequest.endpoint && stageRequest.endpoint !== `${root}/actions/runs/${source.runId}/${stageRequest.action === 'cancel_stalled_original' ? 'cancel' : 'rerun-failed-jobs'}`)) throw Error('exact_source_stage_request_binding_required');
    if (outcome.ownerAction) {
      if (source && (receipt.recoveryState?.securityStop === true || receipt.stagePlan?.reason === 'merchant_security_clearance_required')) {
        const original = await collectRecoveryState({ api, observation, profile, dateKey });
        if (!original || original.sourceRunId !== source.runId || original.sourceSha !== source.sourceSha || (receipt.recoveryState?.securityStop === true ? !original.securityStop : original.handoffBound || original.terminal)) throw Error('independent_original_external_blocker_binding_required');
      }
      if (outcome.status !== 'blocked_external_authorization_required' || outcome.allAuthorizedMethodsExhausted !== true || outcome.ownerAction.code !== 'merchant_authorization' || outcome.ownerAction.evidence !== 'retained_HTTP403_security_stop_no_retry' || receipt.stageRequest || receipt.publicationRequest || receipt.shouldRun === true || !(receipt.result?.stage === 'merchant-authorization' || stopped(receipt.result?.reason) || receipt.result?.stage === 'schedule' && receipt.result?.condition === 'missing' && receipt.missedRunDecision?.reason === 'known_HTTP403_security_stop_no_retry' || receipt.recoveryState?.securityStop === true || receipt.stagePlan?.reason === 'merchant_security_clearance_required' && receipt.executionConfiguration?.accessReady === false)) throw Error('specific_exhausted_external_action_evidence_required');
    }
    // Verification comes from the independent central classifier, never this artifact.
    outcomes.push({ ...bound, ...(stageRequest ? { status: stageRequest.status, action: stageRequest.action, requestAcknowledged: stageRequest.status === 'API_accepted_execution_unconfirmed' } : {}), outcome: { ...outcome, executionConfirmed: false, recoveryVerified: false }, sourceAuthenticated: true, outcomeAuthenticated: true });
  }
  return outcomes;
}

export async function requireOriginalRecoveryWiring({ api, profile, source }) {
  if (source?.sourceAuthenticated !== true || source.profile !== profile || source.repository !== SITES[profile]?.repository || !/^[a-f0-9]{40}$/.test(source.sourceSha || '')) throw Error('authenticated_original_recovery_wiring_required');
  const file = await api(`repos/${SITES[profile].repository}/contents/.github/workflows/automated-checkout-accept.yml?ref=${source.sourceSha}`);
  if (file.encoding !== 'base64' || !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 100000 || typeof file.content !== 'string') throw Error('bounded_original_recovery_workflow_required');
  const workflow = Buffer.from(file.content, 'base64').toString('utf8');
  if (!workflow.includes('restore-exact-site-runner-state.mjs') || !workflow.includes('assert-site-recovery-guard.mjs') || !workflow.includes('execute-checkout-with-recovery.mjs') || !workflow.includes('github.run_attempt') || /(?:^|\/)restore-runner-state\.mjs/m.test(workflow)) throw Error('original_workflow_exact_attempt_recovery_adapter_required');
  return { sourceSha: source.sourceSha, status: 'original_workflow_exact_attempt_adapter_authenticated' };
}
