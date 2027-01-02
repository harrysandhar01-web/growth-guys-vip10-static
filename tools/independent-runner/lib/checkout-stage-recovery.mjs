import fs from 'node:fs';
import path from 'node:path';
import { atomicJson, fileHash, readJson } from './checkout-runner-state.mjs';

const hardStop = /security|challenge|unauthorized|forbidden|permission|integrity|mismatch|state_changed|not_blank|unconfirmed|http_(?:400|401|403|404|405|410|422|429)/i;
const transient = /timeout|timed.out|ECONNRESET|ECONNREFUSED|fetch failed|http_5\d\d|publication_transport_unavailable|stale_cache/i;
const validationInfrastructure = /^validation_(?:processing_timeout|system_(?:EIO|EBUSY|EMFILE|ENFILE|ENOSPC))$/;

/** Retry ONLY the supplied stage, never capture/acceptance. Optional durable state
 * reserves calls BEFORE execution; restored state cannot reset the bounded budget.
 * Callers must serialize use of stageStatePath and verify restored derived outputs.
 * Immutable bytes and timestamps are checked before/after every invocation.
 * This helper does not authorize publication or authenticate source identity.
 */
export async function recoverCheckoutStage({ stage, execute, immutableFiles, acceptanceReceipt, receiptPath,
  repairMissingArtifact, maxAttempts = stage === 'validation' ? 2 : 3,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)), fixtureOnly = false,
  stageStatePath, identity }) {
  if (!['validation', 'publication', 'readback'].includes(stage) || typeof execute !== 'function') throw Error('recovery_stage_invalid');
  const ceiling = stage === 'validation' ? 2 : 3;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > ceiling) throw Error('recovery_stage_budget_invalid');
  if (!Array.isArray(immutableFiles) || !immutableFiles.length) throw Error('recovery_unchanged_original_source_required');
  const files = [...new Set(immutableFiles.map(file => path.resolve(file)))];
  if (stage !== 'validation') {
    if (!acceptanceReceipt) throw Error('recovery_exact_acceptance_required');
    const acceptancePath = path.resolve(acceptanceReceipt), accepted = readJson(acceptancePath);
    if (accepted.status !== 'authoritative_acceptance' || !/^[a-f0-9]{64}$/.test(accepted.package_sha256 || '') || !/^[a-f0-9]{64}$/.test(accepted.screenshot_sha256 || '') || !accepted.event_key || !accepted.observed_at) throw Error('recovery_exact_acceptance_required');
    const hashes = files.map(fileHash);
    if (!hashes.includes(accepted.package_sha256) || !hashes.includes(accepted.screenshot_sha256)) throw Error('recovery_exact_acceptance_source_mismatch');
    files.push(acceptancePath);
  }
  const sources = [...new Set(files)].map(file => {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(file) !== file) throw Error('recovery_original_source_invalid');
    return { file, sha256: fileHash(file), mtimeMs: stat.mtimeMs };
  });
  if ([receiptPath, stageStatePath].filter(Boolean).some(file => sources.some(source => source.file === path.resolve(file)))) throw Error('recovery_receipt_source_collision');
  const unchanged = () => {
    for (const source of sources) {
      const stat = fs.lstatSync(source.file);
      if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(source.file) !== source.file || fileHash(source.file) !== source.sha256 || stat.mtimeMs !== source.mtimeMs) throw Error('recovery_original_source_changed');
    }
  };
  // Absolute workspace paths and restored ZIP mtimes are not source identity.
  // The caller supplies exact run/site/date/SHA identity; content binding remains
  // stable when GitHub restores an immediately prior attempt into a new workspace.
  const binding = sources.map(source => ({ name: path.basename(source.file), sha256: source.sha256 })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  if (stageStatePath && (!identity || typeof identity !== 'object' || !Object.keys(identity).length)) throw Error('recovery_persisted_identity_required');
  let state = stageStatePath && fs.existsSync(stageStatePath) ? readJson(stageStatePath) : {
    schemaVersion: 1, stage, maxAttempts, identity: identity || null, binding, callsReserved: 0, attempts: []
  };
  if (state.schemaVersion !== 1 || state.stage !== stage || state.maxAttempts !== maxAttempts || JSON.stringify(state.identity) !== JSON.stringify(identity || null) || JSON.stringify(state.binding) !== JSON.stringify(binding) || !Number.isInteger(state.callsReserved) || state.callsReserved < 0 || state.callsReserved > maxAttempts || !Array.isArray(state.attempts) || state.attempts.length > state.callsReserved || state.attempts.some((item, i) => !Number.isInteger(item.attempt) || item.attempt < 1 || item.attempt > state.callsReserved || (i && item.attempt <= state.attempts[i - 1].attempt))) throw Error('recovery_stage_state_integrity_mismatch');
  unchanged();
  if (state.result) {
    if (!Number.isInteger(state.result.exitCode)) throw Error('recovery_stage_state_integrity_mismatch');
    return state.result;
  }
  let result;
  while (state.callsReserved < maxAttempts) {
    unchanged();
    const attempt = ++state.callsReserved;
    if (stageStatePath) atomicJson(stageStatePath, state);
    try { result = await execute({ attempt, stage, sources: sources.map(source => ({ ...source })) }); }
    catch (error) { result = { exitCode: 1, status: 'stage_failed', reason: String(error.message || error), retryable: error.retryable }; }
    unchanged();
    if (!result || !Number.isInteger(result.exitCode)) throw Error('recovery_stage_result_invalid');
    state.attempts.push({ attempt, stage, status: result.status || null, exitCode: result.exitCode, reason: result.reason || null });
    const infrastructureRetry = stage === 'validation' && result.failureKind === 'infrastructure' && result.retryable === true && validationInfrastructure.test(result.reason || '');
    const repairRetry = stage === 'validation' && result.reason === 'validation_derived_artifact_missing' && typeof repairMissingArtifact === 'function';
    const stop = result.exitCode === 0 || result.exitCode === 2 || result.originalObservationRequiresReview || result.stage === 'capture_in_progress' || hardStop.test(result.reason || '') || attempt === maxAttempts || (stage === 'validation' ? !(infrastructureRetry || repairRetry) : !(result.retryable ?? transient.test(result.reason || '')));
    if (stop) state.result = result;
    if (stageStatePath) atomicJson(stageStatePath, state);
    if (receiptPath) atomicJson(receiptPath, { schemaVersion: 2, stage, fixtureOnly, maxAttempts, callsReserved: state.callsReserved, attempts: state.attempts, sources, status: result.status,
      originalStatePreserved: true, recapturePerformed: false, acceptanceBypassed: false, publicationAuthorizationGranted: false });
    if (stop) return result;
    if (repairRetry) {
      await repairMissingArtifact({ attempt, sources: sources.map(source => ({ ...source })) });
      unchanged();
    } else await wait(Math.min(1000 * 2 ** (attempt - 1), 5000));
  }
  return { exitCode: 2, status: 'stage_recovery_exhausted', reason: 'recovery_stage_budget_exhausted', retryable: false };
}

/** All lanes settle independently: a failed/thrown lane cannot cancel its peer. */
export async function executeIndependentRecoveryLanes(lanes) {
  return Promise.all(lanes.map(async ({ profile, execute }) => {
    try { return { profile, result: await execute() }; }
    catch (error) { return { profile, result: { exitCode: 1, status: 'lane_failed', reason: String(error.message || error) } }; }
  }));
}
