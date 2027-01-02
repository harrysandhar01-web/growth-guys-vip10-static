import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { recoverCheckoutStage } from './checkout-stage-recovery.mjs';
import { atomicJson, fileHash, readJson } from './checkout-runner-state.mjs';
import { localDate } from './checkout-runner-integrity.mjs';
import { SITE_DESTINATIONS } from './checkout-capture-package.mjs';
import { verifyManualLiveGuard, manualLiveCurrentDecision } from './manual-live-identity.mjs';

const WORKFLOW = '.github/workflows/automated-checkout-accept.yml';
const semantic = /checkout_evidence_invalid|checkout_capture_invalid|checkout_acceptance_(?:invalid|gate)|integrity|mismatch|not_blank|unconfirmed|forbidden|unauthorized|challenge/i;
const systemCodes = new Set(['EIO', 'EBUSY', 'EMFILE', 'ENFILE', 'ENOSPC']);
const natural = value => /^[1-9]\d*$/.test(String(value || '')) && Number.isSafeInteger(Number(value));
function regular(file) {
  const absolute = path.resolve(file), stat = fs.lstatSync(absolute);
  if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(absolute) !== absolute) throw Error('post_capture_original_source_invalid');
  return absolute;
}
function tree(root) {
  const result = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const file = path.join(root, entry.name);
    if (entry.isDirectory() && fs.realpathSync(file) === file) result.push(...tree(file));
    else if (entry.isFile()) result.push(regular(file));
    else throw Error('post_capture_derived_source_invalid');
  }
  return result.sort();
}
function snapshot(root) { return tree(root).map(file => ({ name: path.relative(root, file), sha256: fileHash(file) })); }
function checkSnapshot(root, expected) {
  if (JSON.stringify(snapshot(root)) !== JSON.stringify(expected)) throw Error('post_capture_derived_integrity_mismatch');
}
function exactDirectory(directory) {
  const absolute = path.resolve(directory);
  if (!fs.existsSync(absolute)) {
    exactDirectory(path.dirname(absolute));
    fs.mkdirSync(absolute, { mode: 0o700 });
  }
  if (!fs.lstatSync(absolute).isDirectory() || fs.realpathSync(absolute) !== absolute) throw Error('post_capture_directory_integrity_mismatch');
}
function copyExact(source, destination) {
  regular(source);
  exactDirectory(path.dirname(destination));
  if (fs.existsSync(destination)) {
    regular(destination);
    if (fileHash(source) !== fileHash(destination)) throw Error('post_capture_staging_integrity_mismatch');
    return; // Never overwrite or touch an existing exact copy.
  }
  fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
  const stat = fs.statSync(source); fs.utimesSync(destination, stat.atime, stat.mtime);
}
function copyTreeExact(source, destination) {
  const expected = snapshot(source);
  if (fs.existsSync(destination)) {
    if (!fs.lstatSync(destination).isDirectory() || fs.realpathSync(destination) !== destination) throw Error('post_capture_staging_integrity_mismatch');
    const names = new Set(expected.map(item => item.name));
    if (snapshot(destination).some(item => !names.has(item.name))) throw Error('post_capture_staging_integrity_mismatch');
  }
  for (const item of expected) copyExact(path.join(source, item.name), path.join(destination, item.name));
  checkSnapshot(destination, expected);
}

/** Only process-level errors are transient, never text claiming retryability.
 * The actual validator remains the sole semantic judge. No network retry.
 */
export function classifyValidationExecution(execution) {
  const stderr = String(execution.stderr || '');
  if (semantic.test(stderr)) return { exitCode: 2, status: 'validation_rejected', reason: 'validation_evidence_integrity_rejected', retryable: false, failureKind: 'evidence' };
  if (execution.error?.code === 'ETIMEDOUT') return { exitCode: 1, status: 'validation_infrastructure_failed', reason: 'validation_processing_timeout', retryable: true, failureKind: 'infrastructure' };
  if (systemCodes.has(execution.error?.code)) return { exitCode: 1, status: 'validation_infrastructure_failed', reason: `validation_system_${execution.error.code}`, retryable: true, failureKind: 'infrastructure' };
  if (execution.status !== 0) return { exitCode: 2, status: 'validation_rejected', reason: 'validation_nontransient_failure', retryable: false, failureKind: 'evidence_or_dependency' };
  return { exitCode: 0, status: 'validator_process_completed' };
}
function shell(script, args, root, env) {
  return spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], {
    cwd: root, env, encoding: 'utf8', timeout: 120000, maxBuffer: 2 * 1024 * 1024
  });
}

function bindContext(env, manualIdentity) {
  const profile = env.SITE_PROFILE, cfg = SITE_DESTINATIONS[profile];
  if (!cfg || env.RUNNER_PROFILE !== profile || env.GITHUB_ACTIONS !== 'true' || env.GITHUB_ACTOR !== 'harrysandhar01-web' || env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_REPOSITORY !== cfg.repository || env.GITHUB_WORKFLOW_REF !== `${cfg.repository}/${WORKFLOW}@refs/heads/main` || !natural(env.GITHUB_RUN_ID) || !natural(env.GITHUB_RUN_ATTEMPT) || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '')) throw Error('post_capture_authenticated_same_site_original_required');
  if (env.GITHUB_EVENT_NAME !== 'schedule' && !manualIdentity) throw Error('post_capture_authenticated_manual_live_identity_required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(env.RUNNER_DATE || '') || !env.RUNNER_STATE_DIR || !env.RUNNER_OUTPUT || !env.SITE_SOURCE_ROOT) throw Error('post_capture_exact_state_paths_required');
  const root = path.resolve(env.SITE_SOURCE_ROOT), directory = path.resolve(env.RUNNER_STATE_DIR, profile, env.RUNNER_DATE);
  if (fs.realpathSync(root) !== root || fs.realpathSync(directory) !== directory) throw Error('post_capture_exact_state_paths_required');
  const rawPath = regular(path.join(directory, 'evidence', 'checkout-package.json'));
  const raw = readJson(rawPath), ledger = readJson(regular(path.join(directory, 'attempt-ledger.json')));
  const provenance = raw.provenance;
  if (ledger.schemaVersion !== 2 || ledger.profile !== profile || ledger.dateKey !== env.RUNNER_DATE || ledger.stage !== 'handoff_ready' || ledger.terminal !== false || ledger.packageSha256 !== fileHash(rawPath) || ledger.observedAt !== raw.observedAt || raw.schemaVersion !== 2 || raw.profileId !== profile || raw.code !== cfg.code || raw.dateKey !== env.RUNNER_DATE || localDate(raw.observedAt) !== env.RUNNER_DATE || raw.checkoutVerified !== true || raw.handoffEligible !== true || provenance?.repository !== cfg.repository || provenance.workflow !== WORKFLOW || String(provenance.runId) !== env.GITHUB_RUN_ID || provenance.sourceRevision !== env.GITHUB_SHA || !natural(provenance.runAttempt) || Number(provenance.runAttempt) > Number(env.GITHUB_RUN_ATTEMPT)) throw Error('post_capture_original_identity_integrity_mismatch');
  const fixtureOnly = raw.fixture !== false;
  if (fixtureOnly) {
    const marker = path.join(root, 'ISOLATED_CHECKOUT_REHEARSAL.json');
    const declared = fs.existsSync(marker) && readJson(regular(marker));
    if (env.CHECKOUT_REHEARSAL !== 'isolated-fixture-only' || declared?.fixtureOnly !== true || declared.merchantVerification !== false || declared.ownerAcceptance !== false || declared.publicDeployment !== false) throw Error('post_capture_fixture_not_allowed');
  } else if (provenance.fixture !== false || provenance.githubActions !== true) throw Error('post_capture_original_identity_integrity_mismatch');
  const immutableFiles = [rawPath];
  if (raw.evidence?.kind !== 'original-screenshot' || raw.evidence.transformed !== false || raw.evidence.capturedAt !== raw.observedAt) throw Error('post_capture_original_identity_integrity_mismatch');
  for (const item of [raw.evidence, raw.sourceHtml, raw.structuredObservation, raw.productSourceHtml]) {
    if (!item || !/^[\w.-]+$/.test(item.path || '') || ['.', '..'].includes(item.path)) throw Error('post_capture_original_files_required');
    const file = regular(path.join(path.dirname(rawPath), item.path));
    if (fileHash(file) !== item.sha256) throw Error('post_capture_original_source_integrity_mismatch');
    immutableFiles.push(file);
  }
  // Runner export is a copy only. Verify it instead of accepting a replacement.
  for (const file of immutableFiles) {
    const exported = regular(path.join(path.resolve(env.RUNNER_OUTPUT), path.basename(file)));
    if (fileHash(exported) !== fileHash(file)) throw Error('post_capture_export_integrity_mismatch');
  }
  const identity = { profile, dateKey: env.RUNNER_DATE, repository: cfg.repository, workflow: WORKFLOW,
    runId: env.GITHUB_RUN_ID, sourceRevision: env.GITHUB_SHA, originalAttempt: String(provenance.runAttempt),
    observedAt: raw.observedAt, packageSha256: fileHash(rawPath), screenshotSha256: raw.evidence.sha256,
    ...(manualIdentity ? { eventName: manualIdentity.eventName, runCreatedAt: manualIdentity.runCreatedAt, reservationRef: manualIdentity.reservationRef } : {}) };
  if (manualIdentity && Date.parse(raw.observedAt) < Date.parse(manualIdentity.runCreatedAt)) throw Error('post_capture_observation_precedes_manual_run');
  return { root, directory, rawPath, raw, cfg, profile, immutableFiles, identity, fixtureOnly, manualIdentity };
}
function exactValidation(receipt, pkg, packagePath, context) {
  if (!['validated_checkout_candidate', 'validated_existing_checkout_record'].includes(receipt.status) || receipt.profile !== context.profile || receipt.code !== context.cfg.code || receipt.event_key !== pkg.event_key || receipt.observed_at !== context.raw.observedAt || receipt.package_sha256 !== fileHash(packagePath) || receipt.screenshot_sha256 !== context.raw.evidence.sha256) throw Error('post_capture_official_validation_integrity_mismatch');
}
function boundMarker(file, context) {
  if (!fs.existsSync(file)) return null;
  const marker = readJson(regular(file));
  if (JSON.stringify(marker.identity) !== JSON.stringify(context.identity)) throw Error('post_capture_stage_identity_integrity_mismatch');
  return marker;
}
function handoffFields(context, prepared, validationStatus) {
  const eventKey = readJson(path.join(context.directory, prepared.packageRelative)).event_key;
  if (!/^[a-zA-Z0-9_-]+$/.test(eventKey)) throw Error('post_capture_event_identity_integrity_mismatch');
  const evidence = `public/evidence/${eventKey}`, privateRoot = `operations/automated-checkout/${eventKey}/private-capture`;
  const validation = `operations/automated-checkout/${eventKey}/official-validator-receipt.json`;
  return { candidate: validationStatus === 'validated_checkout_candidate', evidence_package: `${evidence}/checkout-package.json`, evidence_directory: evidence, validation_receipt: validation, private_capture_root: path.join(context.root, privateRoot) };
}

async function handoff(context, env, dependencies) {
  const { root, directory, rawPath, profile, identity, immutableFiles } = context;
  const derived = path.join(directory, 'post-capture', 'derived'), conversionMarker = path.join(directory, 'post-capture', 'conversion.json');
  let prepared = boundMarker(conversionMarker, context);
  if (!prepared) {
    if (fs.existsSync(derived)) throw Error('post_capture_unmarked_derived_artifact_blocked');
    atomicJson(conversionMarker, { identity, status: 'conversion_reserved' });
    try {
      const validator = await import(pathToFileURL(path.join(root, 'scripts/validate-checkout-evidence-v2.mjs')).href);
      const result = validator.prepareRunnerCapture(rawPath, derived, profile);
      // Copy metadata, not content, for the copied original screenshot/private sources.
      for (const source of immutableFiles) {
        const stat = fs.statSync(source);
        const copies = [path.join(result.privateRoot, source === rawPath ? 'runner-receipt.json' : path.basename(source))];
        if (source !== rawPath && path.basename(source) === context.raw.evidence.path) copies.push(path.join(path.dirname(result.packagePath), path.basename(source)));
        for (const copy of copies) if (fs.existsSync(copy)) { if (fileHash(copy) !== fileHash(source)) throw Error('post_capture_conversion_integrity_mismatch'); fs.utimesSync(copy, stat.atime, stat.mtime); }
      }
      prepared = { identity, status: 'converted', packageRelative: path.relative(directory, result.packagePath), privateRelative: path.relative(directory, result.privateRoot), tree: snapshot(derived) };
      atomicJson(conversionMarker, prepared);
    } catch (error) { atomicJson(conversionMarker, { identity, status: 'conversion_failed_terminal' }); throw error; }
  }
  if (prepared.status !== 'converted') throw Error('post_capture_conversion_incomplete_no_regeneration');
  checkSnapshot(derived, prepared.tree);
  const packagePath = path.join(directory, prepared.packageRelative), privateRoot = path.join(directory, prepared.privateRelative), pkg = readJson(packagePath);
  if (pkg.profile !== profile || pkg.observed_at !== context.raw.observedAt || JSON.stringify(pkg.provenance) !== JSON.stringify(context.raw.provenance)) throw Error('post_capture_conversion_identity_integrity_mismatch');
  const official = path.join(directory, 'post-capture', 'official-validator-receipt.json');
  const validationMarkerPath = path.join(directory, 'post-capture', 'validated.json');
  let validated = boundMarker(validationMarkerPath, context);
  const result = await recoverCheckoutStage({ stage: 'validation', identity, immutableFiles: [...immutableFiles, ...tree(derived)], fixtureOnly: context.fixtureOnly,
    stageStatePath: path.join(directory, 'post-capture', 'validation-budget.json'), receiptPath: path.join(directory, 'post-capture', 'validation-recovery-receipt.json'),
    wait: dependencies.wait,
    execute: async () => {
      // A receipt not paired with a persisted successful marker is uncertain; never trust/rewrite it.
      if (fs.existsSync(official)) return { exitCode: 2, status: 'validation_uncertain', reason: 'validation_unmarked_receipt_integrity_blocked' };
      const execution = dependencies.validate ? await dependencies.validate({ root, packagePath, official, privateRoot, env }) : shell('validate-checkout-evidence.mjs', [packagePath, official], root, { ...env, PRIVATE_CAPTURE_ROOT: privateRoot });
      const classification = classifyValidationExecution(execution);
      if (classification.exitCode !== 0) return classification;
      const receipt = readJson(regular(official)); exactValidation(receipt, pkg, packagePath, context);
      validated = { identity, status: receipt.status, receiptSha256: fileHash(official) };
      atomicJson(validationMarkerPath, validated);
      return { exitCode: 0, status: receipt.status };
    }
  });
  if (result.exitCode !== 0) return result;
  validated = boundMarker(validationMarkerPath, context);
  if (!validated || fileHash(regular(official)) !== validated.receiptSha256) throw Error('post_capture_official_validation_integrity_mismatch');
  const receipt = readJson(official); exactValidation(receipt, pkg, packagePath, context);
  const fields = handoffFields(context, prepared, receipt.status);
  if (!fields.candidate) return { exitCode: 0, status: 'existing_accepted_record_preserved', fields: { candidate: false, reason: 'existing_accepted_record_preserved' } };
  const stagePath = path.join(directory, 'post-capture', 'staging.json');
  const prior = boundMarker(stagePath, context);
  if (prior && (!['staging_reserved', 'staging_infrastructure_failed', 'staging_failed_terminal', 'staged'].includes(prior.status) || !Number.isInteger(prior.callsReserved) || prior.callsReserved < 1 || prior.callsReserved > 2)) throw Error('post_capture_staging_state_integrity_mismatch');
  if (prior?.status === 'staging_failed_terminal') throw Error('post_capture_staging_integrity_failure_terminal');
  let alreadyStaged = false;
  if (prior?.status === 'staged' && fs.existsSync(path.join(root, fields.evidence_directory)) && fs.existsSync(fields.private_capture_root) && fs.existsSync(path.join(root, fields.validation_receipt))) {
    checkSnapshot(path.join(root, fields.evidence_directory), prior.evidence);
    checkSnapshot(fields.private_capture_root, prior.privateCapture);
    if (fileHash(regular(path.join(root, fields.validation_receipt))) !== prior.validationSha256) throw Error('post_capture_staging_integrity_mismatch');
    alreadyStaged = true;
  }
  if (!prior) {
    // Existing public evidence is not an adapter-owned repair target.
    if (fs.existsSync(path.join(root, fields.evidence_directory)) || fs.existsSync(path.dirname(fields.private_capture_root))) throw Error('post_capture_original_event_directory_already_exists');
  }
  if (!alreadyStaged) {
    let callsReserved = prior?.callsReserved || 0;
    if (callsReserved >= 2) throw Error('post_capture_staging_budget_exhausted');
    while (callsReserved < 2) {
      atomicJson(stagePath, { identity, status: 'staging_reserved', callsReserved: ++callsReserved });
      try {
        checkSnapshot(derived, prepared.tree);
        // In-memory injection tests filesystem transport only; no CLI/env override.
        if (dependencies.beforeStageCopy) await dependencies.beforeStageCopy({ callsReserved });
        copyTreeExact(path.dirname(packagePath), path.join(root, fields.evidence_directory));
        copyTreeExact(privateRoot, fields.private_capture_root);
        copyExact(official, path.join(root, fields.validation_receipt));
        atomicJson(stagePath, { identity, status: 'staged', callsReserved, evidence: snapshot(path.join(root, fields.evidence_directory)), privateCapture: snapshot(fields.private_capture_root), validationSha256: fileHash(official) });
        break;
      } catch (error) {
        const retryable = systemCodes.has(error.code) && !semantic.test(String(error.message || error));
        atomicJson(stagePath, { identity, status: retryable ? 'staging_infrastructure_failed' : 'staging_failed_terminal', callsReserved });
        if (!retryable) throw error;
        if (callsReserved >= 2) return { exitCode: 1, status: 'staging_infrastructure_exhausted', reason: `post_capture_staging_system_${error.code}`, retryable: false };
        await (dependencies.wait || (ms => new Promise(resolve => setTimeout(resolve, ms))))(1000);
      }
    }
  }
  // Existing workflows retain private-handoff diagnostics, but durable authority
  // lives in the exact-attempt checkout-state artifact, not this output copy.
  if (env.HANDOFF_OUTPUT) atomicJson(path.join(path.resolve(env.HANDOFF_OUTPUT), 'handoff-receipt.json'), { schemaVersion: 3, identity, profile, code: context.cfg.code, status: 'validated_private_handoff', captureValidated: true, validationStatus: receipt.status, ownerAccepted: false, publicationAuthorized: false, merchantContacted: false, ...fields });
  return { exitCode: 0, status: 'validated_private_handoff', fields };
}

function verifyStaged(context) {
  const prepared = boundMarker(path.join(context.directory, 'post-capture', 'conversion.json'), context);
  const staged = boundMarker(path.join(context.directory, 'post-capture', 'staging.json'), context);
  const validated = boundMarker(path.join(context.directory, 'post-capture', 'validated.json'), context);
  if (prepared?.status !== 'converted' || staged?.status !== 'staged' || validated?.status !== 'validated_checkout_candidate') throw Error('post_capture_staged_validation_required');
  const fields = handoffFields(context, prepared, validated.status);
  checkSnapshot(path.join(context.root, fields.evidence_directory), staged.evidence);
  checkSnapshot(fields.private_capture_root, staged.privateCapture);
  const official = regular(path.join(context.root, fields.validation_receipt));
  if (fileHash(official) !== staged.validationSha256 || staged.validationSha256 !== validated.receiptSha256) throw Error('post_capture_official_validation_integrity_mismatch');
  const packagePath = regular(path.join(context.root, fields.evidence_package));
  exactValidation(readJson(official), readJson(packagePath), packagePath, context);
  return fields;
}
function verifyAccepted(file, context, fields) {
  const r = readJson(regular(file));
  if (r.schemaVersion !== 2 || r.status !== 'authoritative_acceptance' || r.profile !== context.profile || r.code !== context.cfg.code || r.owner !== 'harrysandhar01-web' || r.evidence_package !== fields.evidence_package || r.package_sha256 !== fileHash(path.join(context.root, fields.evidence_package)) || r.screenshot_sha256 !== context.raw.evidence.sha256 || r.observed_at !== context.raw.observedAt || r.event_key !== readJson(path.join(context.root, fields.evidence_package)).event_key || r.acceptance_workflow_run_id !== context.identity.runId || r.acceptance_source_revision !== context.identity.sourceRevision || r.acceptance_workflow_name !== 'Automated checkout acceptance (nonpublishing)' || r.acceptance_artifact_name !== 'automated-checkout-acceptance' || r.official_validation_receipt !== fields.validation_receipt || r.official_validation_package_sha256 !== r.package_sha256 || r.publication_authorized !== false || !Number.isFinite(Date.parse(r.accepted_at))) throw Error('post_capture_exact_acceptance_integrity_mismatch');
  if (context.manualIdentity && (r.acceptance_event_name !== 'workflow_dispatch' || r.acceptance_date_key !== context.identity.dateKey || r.acceptance_run_created_at !== context.manualIdentity.runCreatedAt)) throw Error('post_capture_manual_acceptance_provenance_mismatch');
}
async function acceptance(context, env) {
  const fields = verifyStaged(context);
  if (env.EVIDENCE_PACKAGE !== fields.evidence_package || env.VALIDATION_RECEIPT !== fields.validation_receipt || path.resolve(env.PRIVATE_CAPTURE_ROOT || '') !== fields.private_capture_root || env.ACCEPTANCE_RECEIPT !== 'operations/accepted-checkout.json' || env.ACCEPTANCE_RUN_ID !== context.identity.runId || env.ACCEPTANCE_SOURCE_REVISION !== context.identity.sourceRevision || env.ACCEPTANCE_WORKFLOW_NAME !== 'Automated checkout acceptance (nonpublishing)' || env.ACCEPTANCE_ARTIFACT_NAME !== 'automated-checkout-acceptance' || env.OWNER_CONFIRMED !== 'true') throw Error('post_capture_existing_acceptance_gate_inputs_required');
  const markerPath = path.join(context.directory, 'post-capture', 'acceptance.json');
  const marker = boundMarker(markerPath, context), original = path.join(context.directory, 'post-capture', 'original-accepted-checkout.json');
  const destination = path.join(context.root, env.ACCEPTANCE_RECEIPT);
  if (marker) {
    if (marker.status !== 'accepted' || !fs.existsSync(original) || fileHash(regular(original)) !== marker.receiptSha256) throw Error('post_capture_acceptance_uncertain_no_repeat');
    verifyAccepted(original, context, fields);
    copyExact(original, destination);
    return { exitCode: 0, status: 'original_acceptance_restored_without_reacceptance', acceptancePerformed: false, publicationPerformed: false };
  }
  if (fs.existsSync(destination) || fs.existsSync(original)) throw Error('post_capture_existing_acceptance_no_overwrite');
  // Acceptance is NOT a transient stage and is never retried. Reserve first so
  // uncertain process interruption cannot manufacture a replacement accepted_at.
  atomicJson(markerPath, { identity: context.identity, status: 'acceptance_reserved_no_repeat', callsReserved: 1 });
  const execution = shell('accept-checkout-evidence.mjs', [], context.root, env);
  if (execution.status !== 0) return { exitCode: 2, status: 'acceptance_failed_terminal', reason: 'post_capture_acceptance_failed_no_repeat', acceptancePerformed: false, publicationPerformed: false };
  verifyAccepted(destination, context, fields);
  copyExact(destination, original);
  atomicJson(markerPath, { identity: context.identity, status: 'accepted', callsReserved: 1, receiptSha256: fileHash(original) });
  return { exitCode: 0, status: 'site_owned_acceptance_completed_once', acceptancePerformed: true, publicationPerformed: false, fixtureOnly: context.fixtureOnly };
}

/** Actual site-owned scheduled/manual acceptance entrypoint. No capture/publication callback,
 * dispatch, merchant network, acceptance synthesis or permission modification.
 * Dependencies are in-memory test injections, never environment/shell overrides.
 */
export async function executeActualCheckoutStage(stage, env = process.env, dependencies = {}) {
  if (!['handoff', 'acceptance'].includes(stage)) throw Error('post_capture_stage_invalid');
  const manualIdentity = env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    ? await verifyManualLiveGuard(env, { apiOverride: dependencies.apiOverride }) : null;
  if (manualIdentity) env = { ...env, ACCEPTANCE_RUN_CREATED_AT: manualIdentity.runCreatedAt };
  // Keep the runner's authenticated no-candidate duplicate outcome. No retained
  // screenshot, merchant retry or replacement acceptance is required for this path.
  if (stage === 'handoff' && (env.GITHUB_EVENT_NAME === 'schedule' || manualIdentity) && env.RUNNER_OUTPUT && env.RUNNER_STATE_DIR) {
    const runnerFile = path.resolve(env.RUNNER_OUTPUT, 'runner-receipt.json');
    const ledgerFile = path.resolve(env.RUNNER_STATE_DIR, env.RUNNER_PROFILE || '', env.RUNNER_DATE || '', 'attempt-ledger.json');
    if (fs.existsSync(runnerFile) && fs.existsSync(ledgerFile)) {
      const runner = readJson(regular(runnerFile)), ledger = readJson(regular(ledgerFile)), cfg = SITE_DESTINATIONS[env.RUNNER_PROFILE];
      if (runner.status === 'already_accepted' && runner.profileId === env.RUNNER_PROFILE && runner.code === cfg?.code && runner.dateKey === env.RUNNER_DATE && ledger.stage === 'accepted' && ledger.profile === env.RUNNER_PROFILE && ledger.dateKey === env.RUNNER_DATE && env.SITE_PROFILE === env.RUNNER_PROFILE && env.GITHUB_REPOSITORY === cfg?.repository && env.GITHUB_ACTIONS === 'true' && env.GITHUB_ACTOR === 'harrysandhar01-web' && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_WORKFLOW_REF === `${cfg?.repository}/${WORKFLOW}@refs/heads/main` && natural(env.GITHUB_RUN_ID) && natural(env.GITHUB_RUN_ATTEMPT) && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '')) return { exitCode: 0, status: 'existing_accepted_record_preserved', fields: { candidate: false, reason: 'existing_accepted_record_preserved' }, acceptancePerformed: false, publicationPerformed: false };
    }
  }
  const context = bindContext(env, manualIdentity);
  if (manualIdentity && !manualLiveCurrentDecision(readJson(regular(path.join(context.root, 'public/api/current-record.json'))), manualIdentity).shouldRun) {
    if (stage !== 'handoff') throw Error('post_capture_same_date_or_newer_accepted_no_reacceptance');
    return { exitCode: 0, status: 'existing_accepted_record_preserved', fields: { candidate: false, reason: 'existing_accepted_record_preserved' }, acceptancePerformed: false, publicationPerformed: false };
  }
  const durable = path.join(context.directory, 'post-capture');
  exactDirectory(durable);
  if (env.HANDOFF_OUTPUT) {
    if (path.resolve(env.HANDOFF_OUTPUT).split(path.sep).some(part => ['public', '.pages-deploy', 'accepted', 'owner-records'].includes(part))) throw Error('post_capture_private_output_required');
    exactDirectory(path.resolve(env.HANDOFF_OUTPUT));
  }
  // Share the existing completed-process lock restoration rule. This stage runs
  // only after execute-checkout-with-recovery releases the same lane lock.
  const lock = path.join(context.directory, '.controlled-recovery-lock');
  try { fs.mkdirSync(lock); } catch (error) { if (error.code === 'EEXIST') throw Error('post_capture_same_lane_stage_already_locked'); throw error; }
  const originals = context.immutableFiles.map(file => ({ file, sha256: fileHash(file), mtimeMs: fs.statSync(file).mtimeMs }));
  try { return stage === 'handoff' ? await handoff(context, env, dependencies) : await acceptance(context, env); }
  finally {
    fs.rmSync(lock, { recursive: true, force: true });
    for (const source of originals) if (fileHash(regular(source.file)) !== source.sha256 || fs.statSync(source.file).mtimeMs !== source.mtimeMs) throw Error('post_capture_original_source_changed');
  }
}
