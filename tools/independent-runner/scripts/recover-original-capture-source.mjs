import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { atomicJson, readJson, fileHash } from '../lib/checkout-runner-state.mjs';
import { localDate, merchantBlocked } from '../lib/checkout-runner-integrity.mjs';
import { SITE_DESTINATIONS, privateOutputDirectory, sha256 } from '../lib/checkout-capture-package.mjs';

const WORKFLOW_PATH = '.github/workflows/automated-checkout-accept.yml';
const WORKFLOW_NAME = 'Automated checkout acceptance (nonpublishing)';
const ACCEPTANCE_ARTIFACT = 'automated-checkout-acceptance';
const OWNER = 'harrysandhar01-web';
const ROUTE = 'GitHub Actions isolated anonymous Playwright context';
const requireThat = (ok, reason) => { if (!ok) throw Error(reason); };
const positiveId = value => /^[1-9]\d*$/.test(String(value || ''));
const revision = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);
const exactTimestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

// No URL/token/transport overrides: the production entry point always uses authenticated gh.
function ghApi(endpoint, { method = 'GET' } = {}) {
  requireThat(process.env.GH_TOKEN, 'authenticated_GH_TOKEN_required');
  const result = execFileSync('gh', ['api', '--method', method, endpoint], {
    encoding: 'utf8', timeout: 30000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, GH_HOST: 'github.com', GH_DEBUG: '' },
  });
  return result.trim() ? JSON.parse(result) : null;
}

function originalFile(file) {
  requireThat(fs.lstatSync(file).isFile() && fs.realpathSync(file) === file, 'original_regular_file_required');
  return fs.readFileSync(file);
}
function sourceFile(root, source) {
  requireThat(source && typeof source.path === 'string' && /^[\w.-]+$/.test(source.path)
    && !['.', '..'].includes(source.path) && /^[a-f0-9]{64}$/.test(source.sha256 || ''), 'unsafe_or_unhashed_original_evidence');
  const bytes = originalFile(path.join(root, source.path));
  requireThat(bytes.length > 0 && bytes.length < 8 * 1024 * 1024 && sha256(bytes) === source.sha256, 'original_evidence_hash_mismatch');
  return bytes;
}
function validatePackage(pkg, bytes, ledger, profile, dateKey, repository, evidenceRoot) {
  requireThat(ledger.profile === profile && ledger.dateKey === dateKey && Array.isArray(ledger.attempts)
    && ledger.terminal === false, 'durable_ledger_identity_or_terminal_mismatch');
  requireThat(sha256(bytes) === ledger.packageSha256, 'original_package_hash_mismatch');
  requireThat(pkg.schemaVersion === 2 && pkg.profileId === profile && pkg.code === profile.toUpperCase()
    && pkg.dateKey === dateKey && localDate(pkg.observedAt) === dateKey, 'original_package_lane_or_date_mismatch');
  requireThat(exactTimestamp(pkg.observedAt) && pkg.observedAt === ledger.observedAt
    && Date.parse(pkg.observedAt) <= Date.now(), 'exact_original_observedAt_required');
  requireThat(pkg.fixture === false && pkg.provenance?.fixture === false, 'production_capture_not_fixture_required');
  const p = pkg.provenance;
  requireThat(p?.source === 'browser-runner' && p.observationContext === ROUTE && p.anonymous === true
    && p.isolatedContext === true && p.githubActions === true && p.repository === repository
    && p.workflow === WORKFLOW_PATH && positiveId(p.runId) && positiveId(p.runAttempt)
    && revision(p.sourceRevision), 'exact_original_production_provenance_required');
  requireThat(pkg.observationType === 'checkout' && pkg.checkoutVerified === true && pkg.handoffEligible === true
    && pkg.checkoutUrl === 'https://growthguys.com/checkout/' && pkg.finalUrl === pkg.checkoutUrl
    && pkg.visibleFacts?.scope === 'checkout' && pkg.visibleFacts.complete === true
    && Array.isArray(pkg.visibleFacts.requiredMissing) && pkg.visibleFacts.requiredMissing.length === 0,
  'successful_original_checkout_required');
  requireThat(pkg.evidence?.kind === 'original-screenshot' && pkg.evidence.transformed === false
    && pkg.evidence.capturedAt === pkg.observedAt, 'untransformed_original_screenshot_required');
  const png = sourceFile(evidenceRoot, pkg.evidence);
  requireThat(png.length >= 1000 && png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    && png.toString('ascii', 12, 16) === 'IHDR' && png.readUInt32BE(16) > 0 && png.readUInt32BE(20) > 0,
  'original_browser_PNG_required');
  const html = sourceFile(evidenceRoot, pkg.sourceHtml).toString('utf8');
  requireThat(exactTimestamp(pkg.sourceHtml.capturedAt) && Date.parse(pkg.sourceHtml.capturedAt) >= Date.parse(pkg.observedAt)
    && Date.parse(pkg.sourceHtml.capturedAt) - Date.parse(pkg.observedAt) < 15000, 'original_HTML_capture_continuity_required');
  requireThat(!merchantBlocked(null, html) && !merchantBlocked(null, JSON.stringify(pkg.visibleFacts))
    && !pkg.challenge && !pkg.challengeDetected && !pkg.securityChallenge
    && !ledger.challenge && !ledger.challengeDetected && !ledger.securityChallenge
    && !/controlled\s+(?:merchant\s+)?fixture|not\s+production|https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])/i.test(html + JSON.stringify(pkg.visibleFacts))
    && !/challenge|security|fixture/i.test(String(ledger.lastFailure || ledger.terminalReason || '')),
  'challenge_or_fixture_source_rejected');
  const observation = JSON.parse(sourceFile(evidenceRoot, pkg.structuredObservation));
  requireThat(observation.profileId === profile && observation.code === pkg.code && observation.observedAt === pkg.observedAt
    && observation.observationType === 'checkout' && observation.checkoutVerified === true
    && observation.finalUrl === pkg.finalUrl && JSON.stringify(observation.visibleFacts) === JSON.stringify(pkg.visibleFacts),
  'original_structured_observation_binding_mismatch');
  const forbidden = ['personal_details_entered', 'contact_details_entered', 'identity_entered', 'address_entered',
    'payment_details_entered', 'order_submitted', 'payment_submitted'];
  requireThat(pkg.scope?.reached_checkout_payment_screen === true && forbidden.every(key => pkg.scope[key] === false)
    && pkg.publication?.accepted === false && pkg.publication.publicationEligible === false,
  'original_nonpublishing_safety_required');
}

async function fullInventory(api, endpoint) {
  const artifacts = [];
  let total;
  for (let page = 1; page <= 1000; page++) {
    const inventory = await api(`${endpoint}/artifacts?per_page=100&page=${page}`, { method: 'GET' });
    requireThat(inventory && Number.isSafeInteger(inventory.total_count) && inventory.total_count >= 0
      && Array.isArray(inventory.artifacts) && inventory.artifacts.length <= 100, 'complete_original_artifact_inventory_required');
    total ??= inventory.total_count;
    requireThat(inventory.total_count === total, 'original_artifact_inventory_changed');
    artifacts.push(...inventory.artifacts);
    requireThat(artifacts.length <= total && new Set(artifacts.map(a => a.id)).size === artifacts.length,
      'original_artifact_inventory_duplicate_or_count_mismatch');
    if (artifacts.length === total) return artifacts;
    requireThat(inventory.artifacts.length === 100, 'complete_original_artifact_inventory_required');
  }
  throw Error('original_artifact_inventory_limit');
}
function validateArtifact(artifact, run, name) {
  requireThat(Number.isSafeInteger(artifact.id) && artifact.id > 0 && artifact.name === name
    && typeof artifact.expired === 'boolean' && artifact.size_in_bytes > 0
    && String(artifact.workflow_run?.id) === String(run.id) && artifact.workflow_run?.head_sha === run.head_sha
    && artifact.workflow_run?.head_branch === 'main', 'exact_original_artifact_binding_required');
}

/** Restored state must already come from restore-runner-state's authenticated artifact restoration.
 * API injection is available only inside node:test, never via environment/CLI production switches.
 * This helper neither restores/downloads evidence nor accepts/publishes/copies a capture as a new one.
 */
export async function recoverOriginalCaptureSource(env = process.env, { api } = {}) {
  let receipt, output, lock, ledgerPath, ledger;
  const fields = { recovery_dispatched: false, original_source_run_id: '', original_source_revision: '',
    original_source_acceptance_available: false, recovery_skip_capture: false, recovery_state: 'not_needed' };
  const finish = (status, extra = {}, exitCode = 0) => {
    fields.recovery_state = status;
    receipt = { schemaVersion: 1, status, profile: env.RUNNER_PROFILE || null, dateKey: env.RUNNER_DATE || null,
      currentRunId: env.GITHUB_RUN_ID || null, ...fields, ...extra, checkedAt: new Date().toISOString(),
      originalBytesPreserved: true, merchantContacted: false, acceptancePerformed: false,
      publicationPerformed: false, provenanceRewritten: false, exitCode };
    if (output) atomicJson(path.join(output, 'original-source-recovery-receipt.json'), receipt);
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, Object.entries(fields).map(([key, value]) => `${key}=${value}\n`).join(''));
    return receipt;
  };
  try {
    requireThat(!api || Boolean(process.env.NODE_TEST_CONTEXT), 'API_injection_test_only');
    api ||= ghApi;
    output = privateOutputDirectory(env.RUNNER_OUTPUT);
    const profile = env.RUNNER_PROFILE, dateKey = env.RUNNER_DATE, cfg = SITE_DESTINATIONS[profile];
    requireThat(cfg && env.SITE_PROFILE === profile, 'recovery_lane_required');
    requireThat(typeof env.RUNNER_STATE_DIR === 'string' && env.RUNNER_STATE_DIR && /^\d{4}-\d{2}-\d{2}$/.test(dateKey || ''), 'recovery_state_and_date_required');
    requireThat(env.GITHUB_REPOSITORY === cfg.repository && positiveId(env.GITHUB_RUN_ID) && revision(env.GITHUB_SHA), 'own_repository_natural_run_context_required');
    const directory = path.resolve(env.RUNNER_STATE_DIR, profile, dateKey);
    ledgerPath = path.join(directory, 'attempt-ledger.json');
    if (!fs.existsSync(ledgerPath)) return finish('no_handoff_ready');
    requireThat(fs.realpathSync(directory) === directory, 'original_state_symlink_forbidden');
    lock = path.join(directory, '.runner-lock');
    try { fs.mkdirSync(lock); } catch { lock = undefined; throw Error('site_day_runner_already_locked'); }
    ledger = JSON.parse(originalFile(ledgerPath));
    if (ledger.stage !== 'handoff_ready') return finish(ledger.stage === 'accepted' ? 'already_accepted' : 'no_handoff_ready');
    const evidenceRoot = path.join(directory, 'evidence'), packagePath = path.join(evidenceRoot, 'checkout-package.json');
    const bytes = originalFile(packagePath), pkg = JSON.parse(bytes);
    validatePackage(pkg, bytes, ledger, profile, dateKey, cfg.repository, evidenceRoot);
    fields.original_source_run_id = String(pkg.provenance.runId);
    fields.original_source_revision = pkg.provenance.sourceRevision;
    if (fields.original_source_run_id === String(env.GITHUB_RUN_ID)) {
      requireThat(pkg.provenance.sourceRevision === env.GITHUB_SHA, 'same_run_source_revision_mismatch');
      return finish('original_run_context_proceed', { packageSha256: ledger.packageSha256, originalObservedAt: pkg.observedAt });
    }
    fields.recovery_skip_capture = true;
    // Do not use the runner's broader same-date guard: an older accepted record on this date does not supersede this capture.
    const currentPath = path.resolve(env.CURRENT_RECORD_PATH || path.join(env.SITE_SOURCE_ROOT || '.', 'public/api/current-record.json'));
    const current = JSON.parse(originalFile(currentPath));
    requireThat(current.code === cfg.code && (!current.profileId || current.profileId === profile) && (!current.profile || current.profile === profile)
      && ['Verified at checkout', 'accepted'].includes(current.status) && Number.isFinite(Date.parse(current.observed_at))
      && typeof current.record_reference === 'string' && current.record_reference, 'authoritative_local_current_record_required');
    if (Date.parse(current.observed_at) >= Date.parse(pkg.observedAt)) {
      return finish('original_capture_superseded_nonpublishing', { packageSha256: ledger.packageSha256,
        originalObservedAt: pkg.observedAt, currentObservedAt: current.observed_at, currentRecord: current.record_reference });
    }
    requireThat(env.GH_TOKEN, 'authenticated_GH_TOKEN_required');
    const endpoint = `repos/${cfg.repository}/actions/runs/${fields.original_source_run_id}`;
    const run = await api(endpoint, { method: 'GET' });
    requireThat(run && String(run.id) === fields.original_source_run_id && run.repository?.full_name === cfg.repository
      && run.head_repository?.full_name === cfg.repository && run.path === WORKFLOW_PATH && run.name === WORKFLOW_NAME
      && run.actor?.login === OWNER && run.triggering_actor?.login === OWNER && run.head_branch === 'main'
      && run.head_sha === pkg.provenance.sourceRevision && run.status === 'completed'
      && ['schedule', 'workflow_dispatch'].includes(run.event), 'authenticated_exact_original_owner_run_required');
    const artifacts = await fullInventory(api, endpoint);
    const stateName = `checkout-state-${profile}-${fields.original_source_run_id}`;
    const states = artifacts.filter(a => a.name === stateName);
    requireThat(states.length <= 1, 'ambiguous_original_state_artifact');
    for (const artifact of states) validateArtifact(artifact, run, stateName);
    const accepts = artifacts.filter(a => a.name === ACCEPTANCE_ARTIFACT);
    requireThat(accepts.length <= 1, 'ambiguous_original_acceptance_artifact');
    // Recheck durable bytes after the API reads, before any side effect.
    requireThat(fileHash(packagePath) === ledger.packageSha256 && JSON.stringify(readJson(ledgerPath)) === JSON.stringify(ledger), 'original_state_changed_during_authentication');
    const latestCurrent = JSON.parse(originalFile(currentPath));
    if (JSON.stringify(latestCurrent) !== JSON.stringify(current)) {
      requireThat(latestCurrent.code === cfg.code && (!latestCurrent.profileId || latestCurrent.profileId === profile)
        && (!latestCurrent.profile || latestCurrent.profile === profile) && ['Verified at checkout', 'accepted'].includes(latestCurrent.status)
        && Number.isFinite(Date.parse(latestCurrent.observed_at)) && typeof latestCurrent.record_reference === 'string'
        && latestCurrent.record_reference, 'authoritative_local_current_record_changed_invalid');
      if (Date.parse(latestCurrent.observed_at) >= Date.parse(pkg.observedAt)) {
        return finish('original_capture_superseded_nonpublishing', { sourceAuthenticated: true,
          packageSha256: ledger.packageSha256, originalObservedAt: pkg.observedAt,
          currentObservedAt: latestCurrent.observed_at, currentRecord: latestCurrent.record_reference });
      }
      throw Error('authoritative_local_current_record_changed_during_authentication');
    }
    if (accepts.length) {
      validateArtifact(accepts[0], run, ACCEPTANCE_ARTIFACT);
      requireThat(!accepts[0].expired && run.conclusion === 'success', 'successful_available_original_acceptance_required');
      fields.original_source_acceptance_available = true;
      return finish('authenticated_original_acceptance_source_available', { sourceAuthenticated: true,
        originalAcceptanceArtifactId: accepts[0].id, originalStateArtifactId: states[0]?.id || null,
        packageSha256: ledger.packageSha256, originalObservedAt: pkg.observedAt,
        note: 'Existing original source available for the parent publication recovery; full acceptance artifact/receipt verification remains mandatory.' });
    }
    const prior = ledger.originalSourceRecovery;
    if (prior) {
      requireThat(prior.dispatchCount === 1 && prior.sourceRunId === fields.original_source_run_id
        && prior.sourceRevision === pkg.provenance.sourceRevision && prior.packageSha256 === ledger.packageSha256
        && prior.observedAt === ledger.observedAt && exactTimestamp(prior.dispatchRequestedAt), 'durable_original_recovery_binding_mismatch');
      return finish('original_source_recovery_already_requested', { sourceAuthenticated: true, dispatchRequestedAt: prior.dispatchRequestedAt,
        dispatchStatus: prior.dispatchStatus, packageSha256: ledger.packageSha256, originalObservedAt: pkg.observedAt });
    }
    // Persist the sole reservation BEFORE POST: ambiguous timeout/crash must never authorize another request.
    ledger.originalSourceRecovery = { schemaVersion: 1, sourceRunId: fields.original_source_run_id,
      sourceRevision: pkg.provenance.sourceRevision, packageSha256: ledger.packageSha256, observedAt: ledger.observedAt,
      dispatchCount: 1, dispatchRequestedAt: new Date().toISOString(), requestingRunId: String(env.GITHUB_RUN_ID), dispatchStatus: 'reserved' };
    atomicJson(ledgerPath, ledger);
    try {
      await api(`${endpoint}/rerun`, { method: 'POST' });
    } catch {
      ledger.originalSourceRecovery.dispatchStatus = 'failed_or_uncertain_no_retry';
      atomicJson(ledgerPath, ledger);
      return finish('original_source_rerun_request_failed_or_uncertain', { reason: 'authenticated_rerun_API_failed_no_second_request_allowed', sourceAuthenticated: true }, 1);
    }
    ledger.originalSourceRecovery.dispatchStatus = 'dispatched';
    ledger.originalSourceRecovery.dispatchedAt = new Date().toISOString();
    atomicJson(ledgerPath, ledger);
    fields.recovery_dispatched = true;
    return finish('original_source_rerun_dispatched', { sourceAuthenticated: true, packageSha256: ledger.packageSha256,
      originalObservedAt: pkg.observedAt, dispatchRequestedAt: ledger.originalSourceRecovery.dispatchRequestedAt,
      originalStateArtifactId: states[0]?.id || null, rerunEndpoint: `${endpoint}/rerun`,
      note: 'Finish this current job and upload the same-lane durable state; the original run rerun resumes the original handoff without browser capture.' });
  } catch (error) {
    return finish('original_source_recovery_rejected', { reason: String(error.message || error) }, 1);
  } finally {
    if (lock) fs.rmSync(lock, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await recoverOriginalCaptureSource();
  console.log(JSON.stringify(result));
  process.exitCode = result.exitCode;
}
