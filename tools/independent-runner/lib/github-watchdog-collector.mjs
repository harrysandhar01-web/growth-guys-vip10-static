import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { SITES, OWNER, CHECKPOINTS, authenticateRun, scheduledBusinessDate } from './github-watchdog.mjs';
import { bindPublication, bindDeployment, verifyOwnerSiteSnapshot, publicationArtifactName } from './github-watchdog-publication.mjs';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const privateDiagnosticArtifactName = (profile, run) => `automated-checkout-private-${profile}-${run.id}${Number(run.run_attempt || 1) > 1 ? `-attempt-${run.run_attempt}` : ''}`;
export const timingArtifactName = run => `automated-run-timing-${run.id}${Number(run.run_attempt || 1) > 1 ? `-attempt-${run.run_attempt}` : ''}`;
export const originalCaptureRecoveryArtifactName = (profile, run) => `original-capture-recovery-${profile}-${run.id}-attempt-${run.run_attempt}`;
export function bindOriginalCaptureRecovery(profile, run, artifact, files) {
  const site = SITES[profile];
  if (!site || !run.sourceAuthenticated || run.event !== 'schedule' || run.path !== '.github/workflows/automated-checkout-accept.yml' || run.status !== 'completed' || !/^[1-9]\d*$/.test(String(run.run_attempt || '')) || artifact.expired !== false || !Number.isSafeInteger(artifact.id) || artifact.id <= 0 || artifact.name !== originalCaptureRecoveryArtifactName(profile, run) || String(artifact.workflow_run?.id) !== String(run.id) || artifact.workflow_run?.head_sha !== run.head_sha || artifact.workflow_run?.head_branch !== 'main') throw Error('exact_original_recovery_artifact_required');
  // This job uploads private-results/ alone, so Actions strips that directory.
  const relative = `original-recovery/${profile}/${run.id}/original-source-recovery-receipt.json`;
  const names = Object.keys(files).filter(name => name.endsWith('original-source-recovery-receipt.json'));
  if (names.length !== 1 || ![relative, `private-results/${relative}`].includes(names[0])) throw Error('unique_exact_original_recovery_receipt_required');
  const receipt = jsonFile(files, names[0]);
  const statuses = ['no_handoff_ready', 'already_accepted', 'original_run_context_proceed', 'original_capture_superseded_nonpublishing', 'original_publication_recovery_already_requested', 'original_publication_recovery_request_failed_or_uncertain', 'original_publication_recovery_dispatched', 'original_source_recovery_already_requested', 'original_source_rerun_request_failed_or_uncertain', 'original_source_rerun_dispatched', 'original_source_recovery_rejected'];
  const requested = ['original_publication_recovery_dispatched', 'original_source_rerun_dispatched'].includes(receipt.status);
  const authenticated = ['original_publication_recovery_already_requested', 'original_publication_recovery_request_failed_or_uncertain', 'original_publication_recovery_dispatched', 'original_source_recovery_already_requested', 'original_source_rerun_request_failed_or_uncertain', 'original_source_rerun_dispatched'].includes(receipt.status);
  if (receipt.schemaVersion !== 1 || receipt.profile !== profile || receipt.dateKey !== scheduledBusinessDate(run) || receipt.currentRunId !== String(run.id) || !statuses.includes(receipt.status) || receipt.recovery_state !== receipt.status || receipt.originalBytesPreserved !== true || receipt.merchantContacted !== false || receipt.acceptancePerformed !== false || receipt.publicationPerformed !== false || receipt.provenanceRewritten !== false || ![0, 1].includes(receipt.exitCode) || ['recovery_dispatched', 'publication_recovery_dispatched', 'original_source_acceptance_available', 'recovery_skip_capture'].some(key => typeof receipt[key] !== 'boolean')) throw Error('original_recovery_receipt_identity_mismatch');
  const checkedAt = Date.parse(receipt.checkedAt), startedAt = Date.parse(run.run_started_at || run.created_at);
  // GitHub artifact timestamps have second precision; the local receipt includes milliseconds.
  if (!Number.isFinite(checkedAt) || !Number.isFinite(startedAt) || checkedAt < startedAt || artifact.created_at && (!Number.isFinite(Date.parse(artifact.created_at)) || checkedAt >= Date.parse(artifact.created_at) + 1000)) throw Error('original_recovery_receipt_stale');
  const hasSource = receipt.original_source_run_id !== '' || receipt.original_source_revision !== '';
  if (hasSource && (!/^[1-9]\d*$/.test(receipt.original_source_run_id || '') || !/^[a-f0-9]{40}$/.test(receipt.original_source_revision || '')) || authenticated && (!hasSource || receipt.sourceAuthenticated !== true || receipt.original_source_run_id === String(run.id))) throw Error('original_recovery_source_mismatch');
  if (receipt.recovery_dispatched !== (receipt.status === 'original_source_rerun_dispatched') || receipt.publication_recovery_dispatched !== (receipt.status === 'original_publication_recovery_dispatched') || authenticated && !receipt.recovery_skip_capture || receipt.status.startsWith('original_publication_recovery_') && receipt.publicationRequested !== true) throw Error('original_recovery_request_binding_mismatch');
  // The helper can acknowledge a POST or a consumed reservation, never its execution/result.
  return { checkpointRunId: String(run.id), checkpointRunAttempt: Number(run.run_attempt), checkpointSourceSha: run.head_sha, dateKey: receipt.dateKey, artifactId: artifact.id, artifactName: artifact.name, sourceRunId: receipt.sourceAuthenticated === true && hasSource ? receipt.original_source_run_id : null, sourceSha: receipt.sourceAuthenticated === true && hasSource ? receipt.original_source_revision : null, status: receipt.status, requestAcknowledged: requested, executionConfirmed: false, recoveryVerified: false, merchantContacted: false };
}
export function bindRecoveryExecution(profile, run, artifact, files) {
  const site = SITES[profile];
  if (!site || !run.sourceAuthenticated || run.event !== 'schedule' || run.path !== '.github/workflows/automated-checkout-accept.yml' || run.status !== 'completed' || artifact.expired || artifact.name !== timingArtifactName(run) || String(artifact.workflow_run?.id) !== String(run.id) || artifact.workflow_run?.head_sha !== run.head_sha || artifact.workflow_run?.head_branch !== 'main') throw Error('exact_site_checkpoint_artifact_required');
  // Actions upload-artifact strips the common private-results directory.
  const names = ['site-recovery.json', 'private-results/site-recovery.json'].filter(name => files[name]);
  if (names.length !== 1) throw Error('unique_site_checkpoint_receipt_required');
  const receipt = jsonFile(files, names[0]);
  if (receipt.schemaVersion !== 1 || receipt.profile !== profile || receipt.timing?.dateKey !== scheduledBusinessDate(run) || ![...Object.values(CHECKPOINTS), 'primary'].includes(receipt.timing?.checkpoint) || receipt.credential !== 'built_in_own_repository_GITHUB_TOKEN' || receipt.merchantContacted !== false || receipt.productionRecordsModified !== false) throw Error('site_checkpoint_receipt_identity_mismatch');
  const source = receipt.source;
  if (source && (source.profile !== profile || source.repository !== site.repository || source.sourceAuthenticated !== true || !/^\d+$/.test(source.runId || '') || !/^[a-f0-9]{40}$/.test(source.sourceSha || ''))) throw Error('site_checkpoint_original_source_mismatch');
  const request = receipt.publicationRequest;
  if (request && (!source || request.originalSourceRunId && request.originalSourceRunId !== source.runId || !['API_accepted_execution_unconfirmed', 'failed_or_uncertain_no_retry', 'blocked_original_failed_publisher_required_for_committed_record'].includes(request.status))) throw Error('site_checkpoint_request_binding_mismatch');
  const safeStatus = value => typeof value === 'string' && /^[a-zA-Z0-9_:.-]{1,180}$/.test(value) ? value : null;
  return { checkpointRunId: String(run.id), checkpointSourceSha: run.head_sha, dateKey: receipt.timing.dateKey, checkpoint: receipt.timing.checkpoint, artifactId: artifact.id, sourceRunId: source?.runId || null, sourceSha: source?.sourceSha || null, status: request?.status || safeStatus(receipt.reservation?.status) || safeStatus(receipt.missedRunDecision?.reason) || 'checkpoint_completed_no_recovery_request', reservationRef: receipt.reservation?.ref?.startsWith(`refs/heads/automation-recovery/${profile}/${receipt.timing.dateKey}/`) ? receipt.reservation.ref : null, executionConfirmed: false, recoveryVerified: false, merchantContacted: false };
}
export function retainedStageFailure(profile, run, artifact, files) {
  if (!run.sourceAuthenticated || String(artifact.workflow_run?.id) !== String(run.id) || artifact.workflow_run?.head_sha !== run.head_sha || artifact.name !== privateDiagnosticArtifactName(profile, run) || artifact.expired) throw Error('retained_diagnostic_original_source_mismatch');
  const matches = Object.keys(files).filter(name => name === `private-results/${profile}/${run.id}/runner-receipt.json`);
  if (matches.length !== 1) return null;
  const receipt = jsonFile(files, matches[0]);
  if (receipt.profileId !== profile || receipt.code !== SITES[profile].code || receipt.dateKey !== scheduledBusinessDate(run)) throw Error('retained_runner_receipt_identity_mismatch');
  if (receipt.status === 'merchant_access_not_authorized' || receipt.reason === 'merchant_authorization_lost')
    return {stage:'merchant-authorization',condition:'blocked',reason:'merchant_authorization_missing_or_lost_no_retry'};
  if (!['terminal_stop', 'resume_required'].includes(receipt.status)) return null;
  const reason = String(receipt.reason || 'retained_runner_failed');
  if (/security_or_access_challenge|HTTP403|just_a_moment/i.test(reason)) return {stage:'merchant-authorization',condition:'blocked',reason:'retained_HTTP403_or_security_challenge_no_retry'};
  if (/screenshot|capture_attempt|capture_original/i.test(reason)) return {stage:'evidence',condition:'failed',reason:'original_screenshot_capture_failed_no_recapture'};
  if (/exact_coupon|code.*reject|invalid.*coupon/i.test(reason)) return {stage:'code-rejection',condition:'failed',reason:'retained_exact_code_unconfirmed'};
  if (/browser.*launch|browser.*startup|executable/i.test(reason)) return {stage:'browser-startup',condition:'failed',reason:'retained_browser_startup_failed'};
  if (/about.blank|readiness|navigation|connection/i.test(reason)) return {stage:'browser-readiness',condition:'failed',reason:'retained_browser_readiness_failed'};
  const map = {product_selected:'product-selection',cart_ready:'checkout-navigation',cart_coupon_applied:'checkout-navigation',checkout_ready:'checkout-navigation',checkout_coupon_applied:'checkout-navigation',capture_in_progress:'evidence',handoff_ready:'validation',terminal:'execution'};
  return {stage:map[receipt.stage] || 'execution',condition:'failed',reason:'retained_original_runner_failure'};
}
export function archiveFiles(archive, { maxEntries = 500 } = {}) {
  if (!Buffer.isBuffer(archive) || archive.length > 40 * 1024 * 1024) throw Error('bounded_original_artifact_required');
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 3000) throw Error('archive_entry_limit_invalid');
  const result = execFileSync('python3', ['-c', `import sys,zipfile,io,pathlib,stat,json,base64
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); rows=z.infolist(); names=set(); out={}
if len(rows)>int(sys.argv[1]) or sum(x.file_size for x in rows)>40*1024*1024: raise ValueError('artifact_size_limit')
for x in rows:
 p=pathlib.PurePosixPath(x.filename)
 if x.filename in names or p.is_absolute() or '..' in p.parts or '\\\\' in x.filename or stat.S_ISLNK(x.external_attr>>16): raise ValueError('unsafe_artifact_path')
 names.add(x.filename)
 if not x.is_dir(): out[x.filename]=base64.b64encode(z.read(x)).decode()
print(json.dumps(out))`, String(maxEntries)], { input: archive, encoding: 'utf8', timeout: 15000, maxBuffer: 60 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] });
  return Object.fromEntries(Object.entries(JSON.parse(result)).map(([name, bytes]) => [name, Buffer.from(bytes, 'base64')]));
}
function jsonFile(files, name) { if (!files[name] || files[name].length > 2 * 1024 * 1024) throw Error('bounded_original_JSON_missing'); return JSON.parse(files[name]); }
const safe = name => typeof name === 'string' && name.length < 400 && /^[a-zA-Z0-9_./-]+$/.test(name) && !name.startsWith('/') && !name.split('/').some(part => !part || part === '.' || part === '..');
export function bindAcceptance(profile, run, artifact, files) {
  if (run.status !== 'completed' || run.conclusion !== 'success' || !run.sourceAuthenticated || run.actor?.login !== OWNER || run.triggering_actor?.login !== OWNER || run.path !== '.github/workflows/automated-checkout-accept.yml') throw Error('successful_exact_owner_acceptance_run_required');
  if (artifact.name !== 'automated-checkout-acceptance' || artifact.expired || String(artifact.workflow_run?.id) !== String(run.id) || artifact.workflow_run?.head_sha !== run.head_sha || artifact.workflow_run?.head_branch !== 'main') throw Error('exact_artifact_source_binding_required');
  const receipt = jsonFile(files, 'operations/accepted-checkout.json');
  if (receipt.schemaVersion !== 2 || receipt.status !== 'authoritative_acceptance' || receipt.owner !== OWNER || receipt.profile !== profile || receipt.site !== SITES[profile].code || receipt.code !== SITES[profile].code || receipt.publication_authorized !== false || String(receipt.acceptance_workflow_run_id) !== String(run.id) || receipt.acceptance_source_revision !== run.head_sha || receipt.acceptance_workflow_name !== run.name || receipt.acceptance_artifact_name !== artifact.name) throw Error('exact_acceptance_receipt_binding_required');
  if (!safe(receipt.evidence_package) || !new RegExp(`^public/evidence/${profile}-[a-zA-Z0-9_-]+/checkout-package\\.json$`).test(receipt.evidence_package) || !safe(receipt.official_validation_receipt) || !receipt.official_validation_receipt.startsWith('operations/automated-checkout/')) throw Error('safe_exact_site_evidence_paths_required');
  const pkg = jsonFile(files, receipt.evidence_package); const validation = jsonFile(files, receipt.official_validation_receipt);
  if (pkg.schemaVersion !== 2 || pkg.fixture || pkg.profile !== profile || pkg.code !== SITES[profile].code || pkg.site !== SITES[profile].code || pkg.provenance?.repository !== SITES[profile].repository || String(pkg.provenance?.runId) !== String(run.id) || pkg.provenance?.workflow !== run.path || pkg.provenance?.sourceRevision !== run.head_sha || receipt.package_sha256 !== hash(files[receipt.evidence_package]) || receipt.event_key !== pkg.event_key || receipt.observed_at !== pkg.observed_at) throw Error('original_package_provenance_hash_required');
  if (validation.status !== 'validated_checkout_candidate' || validation.profile !== profile || validation.code !== SITES[profile].code || validation.event_key !== pkg.event_key || validation.observed_at !== pkg.observed_at || validation.package_sha256 !== receipt.package_sha256 || validation.screenshot_sha256 !== receipt.screenshot_sha256) throw Error('official_original_validation_binding_required');
  for (const source of [pkg.original_screenshot, pkg.source_excerpt]) {
    if (!source || !safe(source.path)) throw Error('original_evidence_required');
    const file = `${receipt.evidence_package.split('/').slice(0, -1).join('/')}/${source.path}`;
    if (!files[file]?.length || hash(files[file]) !== source.sha256) throw Error('original_evidence_integrity_required');
  }
  if (receipt.screenshot_sha256 !== pkg.original_screenshot.sha256 || !/^\d{4}-\d{2}-\d{2}T/.test(pkg.observed_at || '') || !Number.isFinite(Date.parse(pkg.observed_at))) throw Error('original_timestamp_screenshot_binding_required');
  return { validated: true, validationBasis: 'exact_existing_authoritative_owner_acceptance_and_official_validation_hashes_publisher_revalidates', profile, sourceRunId: String(run.id), sourceSha: run.head_sha, recordReference: pkg.event_key, observedAt: pkg.observed_at, packageSha256: receipt.package_sha256, screenshotSha256: pkg.original_screenshot.sha256, artifactId: artifact.id };
}
export async function inventory(api, endpoint, key, maxPages = 3) {
  const rows = []; let total = null;
  for (let page = 1; page <= maxPages; page++) {
    const value = await api(`${endpoint}${endpoint.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    if (!Array.isArray(value[key]) || value[key].length > 100 || !Number.isSafeInteger(value.total_count) || value.total_count < 0) throw Error('API_inventory_invalid');
    if (total !== null && total !== value.total_count) throw Error('API_inventory_changed_during_pagination');
    total = value.total_count; rows.push(...value[key]);
    const ids = rows.filter(row => row.id !== undefined).map(row => String(row.id));
    if (new Set(ids).size !== ids.length) throw Error('API_inventory_duplicate_identity');
    if (rows.length >= total) return { rows, complete: rows.length === total, total };
    if (!value[key].length) break;
  }
  return { rows, complete: false, total };
}
export async function collectSite({ api, profile, dateKey, now, excludeRunId, includeRecoveryExecutions = false, fetchPublic = globalThis.fetch }) {
  const site = SITES[profile]; const root = `repos/${site.repository}`;
  const workflow = await api(`${root}/actions/workflows/automated-checkout-accept.yml`);
  if (workflow.path !== '.github/workflows/automated-checkout-accept.yml') throw Error('exact_workflow_path_required');
  const listed = await inventory(api, `${root}/actions/workflows/${workflow.id}/runs?event=schedule&branch=main&created=${dateKey}..${new Date(new Date(now).getTime()+86400000).toISOString().slice(0,10)}`, 'workflow_runs');
  if (!listed.complete) throw Error('due_run_inventory_incomplete');
  const candidates = [];
  const recoveryExecutions = []; const checkpointDiagnostics = [];
  const originalSources = new Map();
  let checkpointCount = 0;
  for (const listedRun of listed.rows.filter(run => scheduledBusinessDate(run) === dateKey && String(run.id) !== String(excludeRunId)).sort((a,b) => new Date(b.created_at) - new Date(a.created_at))) {
    const run = await api(`${root}/actions/runs/${listedRun.id}`);
    authenticateRun(profile, run, workflow, await api(`${root}/commits/${run.head_sha}`));
    if (run.status === 'completed') {
      const laneJobs = await inventory(api, `${root}/actions/runs/${run.id}/jobs`, 'jobs');
      if (!laneJobs.complete) throw Error('capture_lane_inventory_incomplete');
      const lane = laneJobs.rows.find(job => /capture-and-accept/.test(job.name));
      if (lane?.conclusion === 'skipped') {
        if (includeRecoveryExecutions && checkpointCount++ < 10) {
          let retained;
          try {
            retained = await inventory(api, `${root}/actions/runs/${run.id}/artifacts`, 'artifacts');
            const matches = retained.rows.filter(a => a.name === timingArtifactName(run) && !a.expired);
            if (!retained.complete || matches.length !== 1) throw Error('complete_unique_checkpoint_artifact_required');
            recoveryExecutions.push(bindRecoveryExecution(profile, { ...run, sourceAuthenticated: true }, matches[0], archiveFiles(await api(`${root}/actions/artifacts/${matches[0].id}/zip`, { raw: true }))));
          } catch (error) { checkpointDiagnostics.push({ checkpointRunId: String(run.id), status: 'acknowledgement_unavailable', reason: /^[a-zA-Z0-9_:.-]+$/.test(error.message) ? error.message : 'checkpoint_receipt_invalid' }); }
          const originalJobs = laneJobs.rows.filter(job => job.name === 'recover-original-only' && job.conclusion !== 'skipped');
          if (originalJobs.length) {
            try {
              const matches = retained?.rows.filter(a => a.name === originalCaptureRecoveryArtifactName(profile, run)) || [];
              if (originalJobs.length !== 1 || !retained?.complete || matches.length !== 1) throw Error('complete_unique_original_recovery_artifact_required');
              const bound = bindOriginalCaptureRecovery(profile, { ...run, sourceAuthenticated: true }, matches[0], archiveFiles(await api(`${root}/actions/artifacts/${matches[0].id}/zip`, { raw: true })));
              if (bound.sourceRunId) {
                // Cache exact source identities across checkpoint receipts; never add a checkpoint as a capture.
                const key = `${bound.sourceRunId}:${bound.sourceSha}`;
                if (!originalSources.has(key)) {
                  const original = await api(`${root}/actions/runs/${bound.sourceRunId}`);
                  const source = authenticateRun(profile, original, workflow, await api(`${root}/commits/${original.head_sha}`));
                  if (source.runId !== bound.sourceRunId || source.sourceSha !== bound.sourceSha || !['schedule', 'workflow_dispatch'].includes(original.event)) throw Error('original_recovery_authenticated_source_mismatch');
                  originalSources.set(key, source);
                }
              }
              recoveryExecutions.push(bound);
            } catch (error) { checkpointDiagnostics.push({ checkpointRunId: String(run.id), checkpointRunAttempt: run.run_attempt, status: 'original_recovery_acknowledgement_unavailable', reason: /^[a-zA-Z0-9_:.-]+$/.test(error.message) ? error.message : 'original_recovery_receipt_invalid' }); }
          }
        }
        continue;
      }
    }
    candidates.push(run);
  }
  const summary = { profile, dateKey, workflowActive: workflow.state === 'active', captureRuns: candidates, captureInventoryComplete: true, publisherFailures: [], run: null, jobs: [], artifacts: [], jobsComplete: true, artifactsComplete: true, receipts: [], readback: null, publicRecord: null, stageDiagnostics: [], preflight: { merchantConnectivity: 'BLOCKED_known_HTTP403_no_repeat', credentialRead: 'authenticated_API_read_succeeded', runnerCapacity: 'GitHub_hosted_capacity_not_guaranteed', evidenceStorage: 'site_Actions_available_private_retention_not_guaranteed_in_public_site_repository', publicationPermissions: 'NOT_TESTED_no_cross_repo_write_probe' } };
  Object.assign(summary, { recoveryExecutions, checkpointDiagnostics, recoveryExecutionInventoryComplete: includeRecoveryExecutions && checkpointCount <= 10 && checkpointDiagnostics.length === 0 });
  const publisher = await api(`${root}/actions/workflows/automated-checkout-publish.yml`);
  if (publisher.path !== '.github/workflows/automated-checkout-publish.yml' || publisher.state !== 'active') throw Error('registered_active_site_publisher_required');
  const publisherRuns = await inventory(api, `${root}/actions/workflows/${publisher.id}/runs?branch=main&created=${dateKey}..${new Date(new Date(now).getTime()+86400000).toISOString().slice(0,10)}`, 'workflow_runs');
  const active = await Promise.all(['queued', 'in_progress', 'waiting', 'pending', 'requested'].map(status => inventory(api, `${root}/actions/workflows/${publisher.id}/runs?branch=main&status=${status}`, 'workflow_runs')));
  summary.publisherActive = active.some(list => list.rows.length > 0);
  summary.publisherInventoryComplete = publisherRuns.complete && active.every(list => list.complete);
  const response = await fetchPublic(`${site.origin}/api/current-record.json?watchdog=${Date.parse(now)}`, { headers: { 'cache-control': 'no-cache, no-store' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (response.status !== 200 || new URL(response.url).origin !== site.origin) throw Error('own_site_public_readback_HTTP_or_origin_mismatch');
  const publicBytes = await response.text(); if (publicBytes.length > 100000) throw Error('public_record_size_limit'); summary.publicRecord = JSON.parse(publicBytes);
  summary.preflight.ownSiteAccessibility = 'HTTP200_current_record_read_only';
  if (!candidates.length) return summary;
  const run = await api(`${root}/actions/runs/${candidates[0].id}`);
  const commit = await api(`${root}/commits/${run.head_sha}`);
  summary.source = authenticateRun(profile, run, workflow, commit); summary.run = { ...run, sourceAuthenticated: true };
  const jobs = await inventory(api, `${root}/actions/runs/${run.id}/jobs`, 'jobs');
  const artifacts = await inventory(api, `${root}/actions/runs/${run.id}/artifacts`, 'artifacts');
  summary.jobs = jobs.rows; summary.jobsComplete = jobs.complete; summary.artifacts = artifacts.rows; summary.artifactsComplete = artifacts.complete;
  const diagnostic = artifacts.rows.filter(a => a.name === privateDiagnosticArtifactName(profile, run) && !a.expired);
  if (diagnostic.length === 1 && artifacts.complete) {
    const archive = await api(`${root}/actions/artifacts/${diagnostic[0].id}/zip`, { raw: true });
    summary.retainedFailure = retainedStageFailure(profile, summary.run, diagnostic[0], archiveFiles(archive));
  }
  const accepted = artifacts.rows.filter(a => a.name === 'automated-checkout-acceptance' && !a.expired);
  if (accepted.length === 1 && artifacts.complete && run.conclusion === 'success') {
    const archive = await api(`${root}/actions/artifacts/${accepted[0].id}/zip`, { raw: true });
    summary.acceptedReceipt = bindAcceptance(profile, summary.run, accepted[0], archiveFiles(archive));
  }
  if (summary.acceptedReceipt && summary.publisherInventoryComplete) {
    for (const failedRun of publisherRuns.rows.filter(r => r.status === 'completed' && ['failure', 'cancelled', 'timed_out'].includes(r.conclusion)).slice(0, 10)) {
      const original = await api(`${root}/actions/runs/${failedRun.id}`);
      if (String(original.workflow_id) !== String(publisher.id) || original.path !== publisher.path || original.repository?.full_name !== site.repository || original.head_repository?.full_name !== site.repository || original.head_branch !== 'main' || ![OWNER, 'github-actions[bot]'].includes(original.actor?.login) || ![OWNER, 'github-actions[bot]'].includes(original.triggering_actor?.login)) throw Error('failed_publisher_identity_mismatch');
      const retained = await inventory(api, `${root}/actions/runs/${original.id}/artifacts`, 'artifacts');
      if (!retained.complete) throw Error('failed_publisher_artifact_inventory_incomplete');
      const matches = retained.rows.filter(a => a.name === publicationArtifactName(profile, original) && !a.expired && String(a.workflow_run?.id) === String(original.id) && a.workflow_run?.head_sha === original.head_sha && a.workflow_run?.head_branch === 'main');
      if (matches.length !== 1) continue;
      const files = archiveFiles(await api(`${root}/actions/artifacts/${matches[0].id}/zip`, { raw: true }));
      if (!files['operations/automated-source.json']) continue;
      const source = jsonFile(files, 'operations/automated-source.json');
      if (source.status === 'authenticated_automated_source_verified' && source.profile === profile && source.repository === site.repository && source.sourceRunId === summary.acceptedReceipt.sourceRunId && source.sourceRevision === summary.acceptedReceipt.sourceSha && source.packageSha256 === summary.acceptedReceipt.packageSha256 && source.eventKey === summary.acceptedReceipt.recordReference && source.observedAt === summary.acceptedReceipt.observedAt) summary.publisherFailures.push({ id: String(original.id), originalSourceRunId: source.sourceRunId, sourceAuthenticated: true });
    }
    for (const listedRun of publisherRuns.rows.filter(r => r.status === 'completed' && r.conclusion === 'success').slice(0, 10)) {
      try {
        const publisherRun = await api(`${root}/actions/runs/${listedRun.id}`);
        const retained = await inventory(api, `${root}/actions/runs/${listedRun.id}/artifacts`, 'artifacts');
        if (!retained.complete) throw Error('publisher_artifact_inventory_incomplete');
        const matches = retained.rows.filter(a => a.name === publicationArtifactName(profile, publisherRun) && !a.expired);
        if (matches.length !== 1) continue;
        const original = await api(`${root}/actions/artifacts/${matches[0].id}/zip`, { raw: true });
        const publication = bindPublication(profile, publisherRun, matches[0], archiveFiles(original), summary.acceptedReceipt);
        const deployment = await bindDeployment(api, profile, publication);
        summary.receipts.push(deployment);
        summary.readback = await verifyOwnerSiteSnapshot({ api, profile, publication: deployment, archiveFiles });
        summary.stageDiagnostics.push({ stage: 'readback', status: 'VERIFIED', reason: 'exact_source_deployment_and_fresh_full_owner_snapshot_verified' });
        break;
      } catch (error) {
        summary.stageDiagnostics.push({ stage: 'publication', status: 'INCOMPLETE', reason: /^[a-zA-Z0-9_:.-]+$/.test(error.message) ? error.message : 'exact_publication_adapter_failed_private_details_withheld' });
      }
    }
  }
  if (!summary.receipts.length) summary.stageDiagnostics.push({ stage: 'publication', status: 'INCOMPLETE', reason: 'no_matching_successful_exact_source_publication_deployment_receipt' });
  return summary;
}
