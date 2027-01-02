import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertManualLiveContext, prepareManualLive, verifyManualLiveGuard, manualLiveCurrentDecision, assertManualLiveHost } from '../lib/manual-live-identity.mjs';
import { executeActualCheckoutStage } from '../lib/checkout-actual-stage-adapter.mjs';
import { restoreExactSiteRunnerState } from '../scripts/restore-exact-site-runner-state.mjs';
import { bindRecoveryState } from '../lib/github-stage-recovery.mjs';
import { assertRecoveryContext } from '../lib/github-site-recovery.mjs';
import { merchantAccess, RETAINED_MERCHANT_STOP } from '../lib/checkout-merchant-access.mjs';
import { checkAutomatedSourceMetadata } from '../../../scripts/verify-automated-source.mjs';
import { captureFixture, json, REVISION, apiFixture, buildArtifact } from './checkout-rehearsal-fixtures.mjs';
import { fileHash, readJson } from '../lib/checkout-runner-state.mjs';
const repo = path.resolve(new URL('../../..', import.meta.url).pathname);
const sources = { growth10: process.env.GROWTH10_SOURCE_ROOT || repo, vip10: process.env.VIP10_SOURCE_ROOT || repo };
const created = '2026-12-16T19:00:00.000Z', clock = () => '2026-12-16T19:01:00.000Z';
function setup(profile = 'growth10') {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-live-OFFLINE-FIXTURE-'));
  const repository = `harrysandhar01-web/growth-guys-${profile}-static`;
  const env = { RUNNER_PROFILE: profile, SITE_PROFILE: profile, GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_ACTOR: 'harrysandhar01-web', GITHUB_TRIGGERING_ACTOR: 'harrysandhar01-web', GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: repository, GITHUB_WORKFLOW_REF: `${repository}/.github/workflows/automated-checkout-accept.yml@refs/heads/main`, GITHUB_RUN_ID: '123456789', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: REVISION, GITHUB_EVENT_PATH: json(path.join(tmp, 'event.json'), { repository: { full_name: repository }, inputs: { mode: 'live' } }), MANUAL_LIVE_RECEIPT: path.join(tmp, 'manual-live-identity.json') };
  const run = { ...apiFixture(profile).run, event: 'workflow_dispatch', run_attempt: 1, created_at: created };
  const identity = assertManualLiveContext(env, run);
  const receipt = { ...identity, shouldRun: true, reason: 'authenticated_manual_live_original', checkedAt: clock(), originalAttempt: '1', merchantContacted: false, acceptancePerformed: false, publicationPerformed: false };
  const prior = { code: profile.toUpperCase(), status: 'Verified at checkout', observed_at: '2026-12-01T00:00:00.000Z', record_reference: 'OFFLINE-FIXTURE-prior' };
  const readiness = { profile, accessReady: true }; // In-memory fixture only, not merchant approval.
  let reserved = false;
  const calls = [];
  const api = async (endpoint, options) => {
    calls.push({ endpoint, options });
    if (endpoint.endsWith('/actions/runs/123456789')) return run;
    if (endpoint.includes('/contents/public/api/current-record.json')) return { encoding: 'base64', size: JSON.stringify(prior).length, content: Buffer.from(JSON.stringify(prior)).toString('base64') };
    if (endpoint.endsWith('/git/refs')) { reserved = true; return { ref: identity.reservationRef, object: { sha: REVISION } }; }
    if (endpoint.endsWith(`/git/ref/${identity.reservationRef.slice(5)}`) && reserved) return { ref: identity.reservationRef, object: { sha: REVISION } };
    throw Object.assign(Error('OFFLINE fixture missing endpoint'), { status: 404 });
  };
  return { tmp, profile, env, run, identity, receipt, prior, readiness, api, calls, reserve() { reserved = true; json(env.MANUAL_LIVE_RECEIPT, receipt); env.RUNNER_DATE = identity.dateKey; }, close() { fs.rmSync(tmp, { recursive: true, force: true }); } };
}
function captured(f) {
  const site = path.join(f.tmp, 'ISOLATED-site'); fs.mkdirSync(site);
  fs.cpSync(path.join(sources[f.profile], 'scripts'), path.join(site, 'scripts'), { recursive: true });
  json(path.join(site, 'public/api/current-record.json'), f.prior);
  json(path.join(site, 'ISOLATED_CHECKOUT_REHEARSAL.json'), { fixtureOnly: true, merchantVerification: false, ownerAcceptance: false, publicDeployment: false });
  const fixture = captureFixture(f.tmp, f.profile), raw = fixture.raw, observed = Date.parse(raw.observedAt);
  raw.dateKey = f.identity.dateKey; raw.handoffEligible = true;
  const product = raw.visibleFacts.visibleText.product.replace(/\s*×.*$/, '');
  const productPath = 'OFFLINE-fixture-product.html';
  fs.writeFileSync(path.join(fixture.dir, productPath), `<html><link rel="canonical" href="${raw.productUrl}"><h1 class="product_title">${product}</h1></html>`);
  raw.productSourceHtml = { path: productPath, sha256: fileHash(path.join(fixture.dir, productPath)), url: raw.productUrl, productName: product, capturedAt: new Date(observed - 2900).toISOString(), addStartedAt: new Date(observed - 2500).toISOString() };
  json(fixture.packagePath, raw);
  const stateRoot = path.join(f.tmp, 'private-state', f.profile), directory = path.join(stateRoot, f.profile, raw.dateKey), evidence = path.join(directory, 'evidence');
  fs.cpSync(fixture.dir, evidence, { recursive: true });
  const rawPath = path.join(evidence, 'checkout-package.json');
  json(path.join(directory, 'attempt-ledger.json'), { schemaVersion: 2, profile: f.profile, dateKey: raw.dateKey, stage: 'handoff_ready', terminal: false, attempts: [{ attempt: 1 }], captureAttempts: 1, packageSha256: fileHash(rawPath), observedAt: raw.observedAt });
  const output = path.join(f.tmp, 'private-results', f.profile, raw.provenance.runId); fs.cpSync(evidence, output, { recursive: true });
  Object.assign(f.env, { ...process.env, ...f.env, CHECKOUT_REHEARSAL: 'isolated-fixture-only', RUNNER_DATE: raw.dateKey, RUNNER_STATE_DIR: stateRoot, RUNNER_OUTPUT: output, SITE_SOURCE_ROOT: site, HANDOFF_OUTPUT: path.join(f.tmp, 'private-handoff'), OWNER_CONFIRMED: 'true', OWNER_REASON: 'OFFLINE UNIT FIXTURE ONLY - not merchant verification or production acceptance', ACCEPTANCE_RECEIPT: 'operations/accepted-checkout.json', ACCEPTANCE_RUN_ID: raw.provenance.runId, ACCEPTANCE_WORKFLOW_NAME: 'Automated checkout acceptance (nonpublishing)', ACCEPTANCE_ARTIFACT_NAME: 'automated-checkout-acceptance', ACCEPTANCE_SOURCE_REVISION: REVISION });
  const originals = fs.readdirSync(evidence).map(name => { const file = path.join(evidence, name); return { file, hash: fileHash(file), mtime: fs.statSync(file).mtimeMs }; });
  return Object.assign(f, { site, raw, evidence, directory, output, originals });
}
async function stage(f, name, changes = {}) {
  const cwd = process.cwd(), old = process.env.CHECKOUT_REHEARSAL;
  process.chdir(f.site); process.env.CHECKOUT_REHEARSAL = 'isolated-fixture-only';
  try { return await executeActualCheckoutStage(name, { ...f.env, ...changes }, { apiOverride: f.api }); }
  finally { process.chdir(cwd); if (old === undefined) delete process.env.CHECKOUT_REHEARSAL; else process.env.CHECKOUT_REHEARSAL = old; }
}
for (const profile of ['growth10', 'vip10']) {
  test(`${profile}: immutable authenticated manual created_at date, not scheduled tick or rerun clock`, async () => {
    const f = setup(profile);
    try {
      assert.equal(f.identity.dateKey, '2026-12-16'); assert.equal(f.identity.scheduledAt, null); assert.equal(f.identity.eventName, 'workflow_dispatch');
      const result = await prepareManualLive(f.env, { apiOverride: f.api, clock, executionConfig: f.readiness });
      assert.equal(result.shouldRun, true); assert.equal(result.merchantContacted, false);
      assert.equal(f.calls.filter(x => x.options?.method === 'POST').length, 1);
      await assert.rejects(verifyManualLiveGuard(f.env, { apiOverride: f.api }), /explicit_original_manual_date_required/);
      f.env.RUNNER_DATE = result.dateKey;
      assert.equal((await verifyManualLiveGuard(f.env, { apiOverride: f.api })).dateKey, '2026-12-16');
      f.env.GITHUB_RUN_ATTEMPT = '2'; f.run.run_attempt = 2;
      assert.equal((await verifyManualLiveGuard(f.env, { apiOverride: f.api })).dateKey, '2026-12-16');
      await assert.rejects(prepareManualLive(f.env, { apiOverride: f.api }), /full_manual_rerun/);
      assert.throws(() => assertRecoveryContext(f.env, f.run), /authenticated_existing_engine_checkpoint_required/);
    } finally { f.close(); }
  });
  test(`${profile}: same-date and newer accepted records skip admission without writing refs`, async () => {
    const f = setup(profile);
    try { for (const observed of ['2026-12-16T08:00:00.000Z', '2026-12-17T08:00:00.000Z']) {
      f.prior.observed_at = observed;
      assert.equal(manualLiveCurrentDecision(f.prior, f.identity).shouldRun, false);
      fs.rmSync(f.env.MANUAL_LIVE_RECEIPT, { force: true });
      assert.equal((await prepareManualLive(f.env, { apiOverride: f.api, clock, executionConfig: f.readiness })).shouldRun, false);
    } assert.equal(f.calls.filter(x => x.options).length, 0); } finally { f.close(); }
  });
  test(`${profile}: no approval/ready host fails before admission, no browser or merchant request`, async () => {
    const f = setup(profile);
    try {
      await assert.rejects(prepareManualLive(f.env, { apiOverride: f.api, clock, executionConfig: { profile, accessReady: 'true' } }), /merchant_approval_and_declared_ready_host_required/);
      assert.equal(f.calls.length, 1); assert.equal(fs.existsSync(f.env.MANUAL_LIVE_RECEIPT), false);
      assert.equal(merchantAccess(f.env, profile, 'https://growthguys.com').authorized, false);
    } finally { f.close(); }
  });
  test(`${profile}: duplicate dispatch cannot reuse original reservation`, async () => {
    const f = setup(profile); f.reserve();
    try { await assert.rejects(prepareManualLive(f.env, { apiOverride: f.api, clock, executionConfig: f.readiness }), /manual_date_already_reserved/); assert.equal(f.calls.filter(x => x.options).length, 0); } finally { f.close(); }
  });
  test(`${profile}: original exact-true merchant host policy permits only matching test host, no browser/network`, () => {
    const f = setup(profile);
    try {
      const approval = { schemaVersion: 1, authorizationState: 'merchant_authorized', profileId: profile, merchantOrigin: 'https://growthguys.com', transport: 'anonymous_playwright', approvalReference: 'OFFLINE-TEST-ONLY-not-merchant-approval', approvedAt: '2026-12-16T22:00:00Z', expiresAt: '2026-12-17T22:00:00Z', scope: 'anonymous_cart_coupon_checkout_read_only_no_personal_data_no_order_no_payment', securityStopResolution: { priorRunId: RETAINED_MERCHANT_STOP.runId, change: 'merchant_allowlisted_execution_host', confirmedAt: '2026-12-16T21:00:00Z', merchantConfirmationReference: 'OFFLINE-TEST-ONLY-not-confirmation' }, executionHost: { kind: 'github_self_hosted', runnerName: 'offline-test-host', repository: f.env.GITHUB_REPOSITORY, workflowRef: f.env.GITHUB_WORKFLOW_REF } };
      const env = { ...f.env, MERCHANT_APPROVAL_PATH: json(path.join(f.tmp, 'OFFLINE-TEST-ONLY-approval.json'), approval), RUNNER_ENVIRONMENT: 'self-hosted', RUNNER_NAME: 'offline-test-host' };
      const at = new Date('2026-12-16T23:00:00Z');
      assert.equal(assertManualLiveHost(env, profile, at).authorized, true);
      assert.throws(() => assertManualLiveHost({ ...env, RUNNER_NAME: 'unauthorized-host' }, profile, at), /actual_host_not_authorized/);
      assert.throws(() => assertManualLiveHost({ ...env, GITHUB_ACTIONS: 'TRUE' }, profile, at), /actual_host_not_authorized/);
      assert.equal(f.calls.length, 0);
    } finally { f.close(); }
  });
  test(`${profile}: exact no-order postcapture handoff and unchanged actual validator/acceptance, source-event binding and no overwrite`, async () => {
    const f = captured(setup(profile)); f.reserve();
    try {
      const initial = fs.readFileSync(path.join(f.site, 'public/api/current-record.json'));
      const h = await stage(f, 'handoff'); assert.equal(h.exitCode, 0); assert.equal(h.fields.candidate, true);
      assert.equal(f.raw.scope.order_submitted, false); assert.equal(f.raw.scope.payment_submitted, false);
      const aenv = { EVIDENCE_PACKAGE: h.fields.evidence_package, VALIDATION_RECEIPT: h.fields.validation_receipt, PRIVATE_CAPTURE_ROOT: h.fields.private_capture_root };
      const accepted = await stage(f, 'acceptance', aenv); assert.equal(accepted.exitCode, 0); assert.equal(accepted.fixtureOnly, true);
      const receiptPath = path.join(f.site, 'operations/accepted-checkout.json'), bytes = fs.readFileSync(receiptPath), receipt = readJson(receiptPath);
      assert.equal(receipt.acceptance_event_name, 'workflow_dispatch'); assert.equal(receipt.acceptance_run_created_at, created); assert.equal(receipt.observed_at, f.raw.observedAt); assert.equal(receipt.publication_authorized, false);
      const source = apiFixture(profile);
      assert.equal(checkAutomatedSourceMetadata({ ...source, run: { ...f.run, status: 'completed', conclusion: 'success' }, receipt, profile, repository: f.env.GITHUB_REPOSITORY, currentRevision: REVISION }).id, source.artifacts.artifacts[0].id);
      assert.throws(() => checkAutomatedSourceMetadata({ ...source, receipt, profile, repository: f.env.GITHUB_REPOSITORY, currentRevision: REVISION }), /source_event_provenance_mismatch/);
      assert.equal((await stage(f, 'acceptance', aenv)).acceptancePerformed, false);
      assert.deepEqual(fs.readFileSync(receiptPath), bytes);
      fs.appendFileSync(receiptPath, ' '); const changed = fs.readFileSync(receiptPath);
      await assert.rejects(stage(f, 'acceptance', aenv), /staging_integrity_mismatch/);
      assert.deepEqual(fs.readFileSync(receiptPath), changed);
      assert.deepEqual(fs.readFileSync(path.join(f.site, 'public/api/current-record.json')), initial);
      for (const item of f.originals) { assert.equal(fileHash(item.file), item.hash); assert.equal(fs.statSync(item.file).mtimeMs, item.mtime); }
      assert.equal(f.calls.some(x => x.options), false);
    } finally { f.close(); }
  });
  test(`${profile}: manual duplicate runner outcome remains no-candidate/no reacceptance`, async () => {
    const f = captured(setup(profile)); f.reserve();
    try {
      const ledgerPath = path.join(f.directory, 'attempt-ledger.json'); const ledger = readJson(ledgerPath); ledger.stage = 'accepted'; ledger.terminal = true; json(ledgerPath, ledger);
      json(path.join(f.output, 'runner-receipt.json'), { status: 'already_accepted', profileId: profile, code: f.raw.code, dateKey: f.identity.dateKey });
      const result = await stage(f, 'handoff'); assert.equal(result.fields.candidate, false); assert.equal(result.acceptancePerformed, false); assert.equal(fs.existsSync(path.join(f.directory, 'post-capture')), false);
    } finally { f.close(); }
  });
  test(`${profile}: first manual restore authenticates without importing any other run state`, async () => {
    const f = setup(profile); f.reserve(); f.env.RUNNER_STATE_DIR = path.join(f.tmp, 'empty-state');
    try { const result = await restoreExactSiteRunnerState(f.env, { apiOverride: f.api }); assert.equal(result.handoffOnly, false); assert.equal(result.merchantContacted, false); assert.deepEqual(fs.readdirSync(f.env.RUNNER_STATE_DIR), []); } finally { f.close(); }
  });
  test(`${profile}: prior manual attempt binds/restores exact original handoff, terminal/security rules retained`, async () => {
    const f = captured(setup(profile)); f.reserve();
    try {
      const source = { sourceAuthenticated: true, profile, repository: f.env.GITHUB_REPOSITORY, runId: f.env.GITHUB_RUN_ID, sourceSha: REVISION };
      const artifact = { id: 99, name: `checkout-state-${profile}-${f.env.GITHUB_RUN_ID}`, expired: false, workflow_run: { id: Number(f.env.GITHUB_RUN_ID), head_sha: REVISION, head_branch: 'main' } };
      const names = fs.readdirSync(f.evidence).map(name => `${profile}/${f.identity.dateKey}/evidence/${name}`); names.push(`${profile}/${f.identity.dateKey}/attempt-ledger.json`);
      const root = path.dirname(path.dirname(f.directory));
      const archive = buildArtifact(root, path.join(f.tmp, 'fixture-state.zip'), names);
      // bindRecoveryState's production schema rejects test-only captures as live.
      const files = Object.fromEntries(names.map(name => [name, fs.readFileSync(path.join(root, name))]));
      assert.throws(() => bindRecoveryState({ profile, dateKey: f.identity.dateKey, source, run: { ...f.run, sourceAuthenticated: true }, artifact, files, manualIdentity: f.identity }), /exact_original_handoff_identity_required/);
      // Pure schema-binding fixtures only. These bytes are NEVER given to an
      // acceptance workflow, capture engine, merchant or publisher as live evidence.
      const rawKey = `${profile}/${f.identity.dateKey}/evidence/checkout-package.json`, ledgerKey = `${profile}/${f.identity.dateKey}/attempt-ledger.json`;
      const schemaRaw = { ...readJson(path.join(f.evidence, 'checkout-package.json')), fixture: false, provenance: { ...f.raw.provenance, fixture: false } };
      const schemaBytes = Buffer.from(JSON.stringify(schemaRaw));
      const digest = (await import('node:crypto')).createHash;
      const schemaLedger = { ...readJson(path.join(f.directory, 'attempt-ledger.json')), packageSha256: digest('sha256').update(schemaBytes).digest('hex') };
      const schemaFiles = { ...files, [rawKey]: schemaBytes, [ledgerKey]: Buffer.from(JSON.stringify(schemaLedger)) };
      const bind = values => bindRecoveryState({ profile, dateKey: f.identity.dateKey, source, run: { ...f.run, sourceAuthenticated: true }, artifact, files: values, manualIdentity: f.identity });
      assert.equal(bind(schemaFiles).handoffBound, true);
      assert.equal(bind({ ...schemaFiles, [ledgerKey]: Buffer.from(JSON.stringify({ ...schemaLedger, lastFailure: 'HTTP403_security_stop', terminal: true })) }).securityStop, true);
      const wrongAttempt = { ...schemaRaw, provenance: { ...schemaRaw.provenance, runAttempt: '2' } };
      const wrongBytes = Buffer.from(JSON.stringify(wrongAttempt));
      assert.throws(() => bind({ ...schemaFiles, [rawKey]: wrongBytes, [ledgerKey]: Buffer.from(JSON.stringify({ ...schemaLedger, packageSha256: digest('sha256').update(wrongBytes).digest('hex') })) }), /exact_manual_handoff_event_attempt_safety_required/);
      // Restore a retryable no-capture ledger, not fake live screenshot provenance.
      const ledger = readJson(path.join(f.directory, 'attempt-ledger.json')); ledger.stage = 'retryable'; delete ledger.packageSha256;
      json(path.join(f.directory, 'attempt-ledger.json'), ledger);
      buildArtifact(root, archive, [`${profile}/${f.identity.dateKey}/attempt-ledger.json`]);
      f.run.run_attempt = 2; f.env.GITHUB_RUN_ATTEMPT = '2'; f.env.RUNNER_STATE_DIR = path.join(f.tmp, 'next-attempt');
      const baseApi = f.api;
      const api = async (e, o) => e.includes('/artifacts?') ? { total_count: 1, artifacts: [artifact] } : e.endsWith('/artifacts/99/zip') ? fs.readFileSync(archive) : baseApi(e, o);
      const result = await restoreExactSiteRunnerState(f.env, { apiOverride: api });
      assert.equal(result.status, 'exact_original_ended_attempt_restored'); assert.equal(result.sourceAttempt, 1); assert.equal(result.handoffOnly, false);
      assert.deepEqual(fs.readFileSync(path.join(f.env.RUNNER_STATE_DIR, profile, f.identity.dateKey, 'attempt-ledger.json')), fs.readFileSync(path.join(f.directory, 'attempt-ledger.json')));
    } finally { f.close(); }
  });
}
for (const [label, change] of [
  ['wrong repository', f => { f.run.repository.full_name = 'other/repo'; }],
  ['wrong code lane', f => { f.env.SITE_PROFILE = 'vip10'; }],
  ['wrong event', f => { f.run.event = 'schedule'; }],
  ['wrong actor', f => { f.run.triggering_actor.login = 'other'; }],
  ['wrong revision', f => { f.run.head_sha = 'a'.repeat(40); }],
  ['non-live mode', f => { json(f.env.GITHUB_EVENT_PATH, { inputs: { mode: 'preflight' } }); }],
  ['fake scheduled timestamp', f => { f.env.SCHEDULED_AT = '2026-12-17T04:01:00.000Z'; }],
  ['wrong business date', f => { f.env.RUNNER_DATE = '2026-12-15'; }]
]) test(`manual authenticated context rejects ${label}`, () => { const f = setup(); try { change(f); assert.throws(() => assertManualLiveContext(f.env, f.run), /manual_live_invalid/); } finally { f.close(); } });
test('same-date scheduled reservation blocks manual admission, no mutation', async () => {
  const f = setup(); try { const baseApi = f.api; const api = (e, o) => e.includes('/automation-recovery/') ? Promise.resolve({ ref: 'scheduled' }) : baseApi(e, o); await assert.rejects(prepareManualLive(f.env, { apiOverride: api, clock, executionConfig: f.readiness }), /scheduled_date_already_reserved/); assert.equal(f.calls.some(x => x.options), false); } finally { f.close(); }
});
test('forged manual receipt or mismatched durable ref cannot authorize any stage', async () => {
  const f = setup(); f.reserve(); try { json(f.env.MANUAL_LIVE_RECEIPT, { ...f.receipt, runId: '999' }); await assert.rejects(verifyManualLiveGuard(f.env, { apiOverride: f.api }), /receipt_identity_mismatch_runId/); json(f.env.MANUAL_LIVE_RECEIPT, f.receipt); await assert.rejects(verifyManualLiveGuard(f.env, { apiOverride: async e => e.includes('/git/ref/') ? { ref: f.identity.reservationRef, object: { sha: 'a'.repeat(40) } } : f.api(e) }), /durable_original_manual_reservation_required/); } finally { f.close(); }
});
for (const [label, change, pattern] of [
  ['wrong repository', f => { f.env.GITHUB_REPOSITORY = 'other/repo'; }, /authenticated_owner_same_site_main_required/],
  ['wrong code', f => { const raw = readJson(path.join(f.evidence, 'checkout-package.json')); raw.code = 'VIP10'; json(path.join(f.evidence, 'checkout-package.json'), raw); }, /identity_integrity_mismatch/],
  ['wrong source event', f => { f.run.event = 'schedule'; }, /fresh_exact_manual_run_required/],
  ['no authentic reservation', f => { fs.rmSync(f.env.MANUAL_LIVE_RECEIPT); }, /ENOENT/]
]) test(`postcapture rejects ${label} before conversion/acceptance`, async () => {
  const f = captured(setup()); f.reserve(); try { change(f); await assert.rejects(stage(f, 'handoff'), pattern); assert.equal(fs.existsSync(path.join(f.directory, 'post-capture')), false); } finally { f.close(); }
});
