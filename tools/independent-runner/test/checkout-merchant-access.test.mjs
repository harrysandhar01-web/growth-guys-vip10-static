import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { merchantAccess, RETAINED_MERCHANT_STOP } from '../lib/checkout-merchant-access.mjs';

const diagnosticScript = fileURLToPath(new URL('../scripts/check-merchant-access.mjs', import.meta.url));
const at = new Date('2026-12-16T23:00:00Z');
function setup(profile = 'vip10') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'merchant-approval-test-'));
  const repository = `harrysandhar01-web/growth-guys-${profile}-static`;
  const workflowRef = repository + '/.github/workflows/automated-checkout-accept.yml@refs/heads/main';
  const file = path.join(root, 'TEST-ONLY-NOT-MERCHANT-PERMISSION.json');
  const approval = { schemaVersion: 1, authorizationState: 'merchant_authorized', profileId: profile, merchantOrigin: 'https://growthguys.com', transport: 'anonymous_playwright', approvalReference: 'TEST-ONLY-not-real-merchant-permission', approvedAt: '2026-12-16T22:00:00Z', expiresAt: '2026-12-17T22:00:00Z', scope: 'anonymous_cart_coupon_checkout_read_only_no_personal_data_no_order_no_payment', securityStopResolution: { priorRunId: RETAINED_MERCHANT_STOP.runId, change: 'merchant_allowlisted_execution_host', confirmedAt: '2026-12-16T21:00:00Z', merchantConfirmationReference: 'TEST-ONLY-not-real-confirmation' }, executionHost: { kind: 'github_self_hosted', runnerName: 'test-allowlisted-host', repository, workflowRef } };
  const env = { MERCHANT_APPROVAL_PATH: file, GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'self-hosted', RUNNER_NAME: 'test-allowlisted-host', GITHUB_REPOSITORY: repository, GITHUB_WORKFLOW_REF: workflowRef };
  const save = () => fs.writeFileSync(file, JSON.stringify(approval)); save();
  return { root, file, approval, env, save, close: () => fs.rmSync(root, { recursive: true, force: true }) };
}
for (const profile of ['vip10', 'growth10']) test('IND-016 policy accepts matching test-only approval and retains original stop: ' + profile, () => {
  const { env, close } = setup(profile);
  try { const result = merchantAccess(env, profile, 'https://growthguys.com', at); assert.equal(result.authorized, true); assert.match(result.approvalSha256, /^[a-f0-9]{64}$/); assert.equal(result.retainedMerchantStop.runId, '49898646532'); assert.equal(result.transport, 'anonymous_playwright'); } finally { close(); }
});
for (const [label, change, expected] of [
  ['other lane', a => a.profileId = 'growth10', 'merchant_approval_scope_or_identity_mismatch'],
  ['other merchant', a => a.merchantOrigin = 'https://other.example', 'merchant_approval_scope_or_identity_mismatch'],
  ['unapproved API transport', a => a.transport = 'store_api', 'merchant_approval_scope_or_identity_mismatch'],
  ['scope widened to orders', a => a.scope = 'order_and_payment', 'merchant_approval_scope_or_identity_mismatch'],
  ['secret-looking reference', a => a.approvalReference = 'Bearer-private-token', 'merchant_approval_scope_or_identity_mismatch'],
  ['expired', a => a.expiresAt = '2026-12-16T22:30:00Z', 'merchant_approval_not_current'],
  ['future approval', a => a.approvedAt = '2026-12-17T22:00:00Z', 'merchant_approval_not_current'],
  ['old denial not resolved', a => delete a.securityStopResolution, 'merchant_security_stop_not_resolved'],
  ['same denied transport', a => a.securityStopResolution.change = 'retry_github_hosted', 'merchant_security_stop_not_resolved'],
  ['wrong original run', a => a.securityStopResolution.priorRunId = '123456789', 'merchant_security_stop_not_resolved'],
  ['confirmation predates stop', a => a.securityStopResolution.confirmedAt = '2026-12-16T20:00:00Z', 'merchant_security_stop_not_resolved'],
  ['wrong runner', a => a.executionHost.runnerName = 'different-host', 'merchant_approved_execution_host_mismatch'],
  ['other lane repository', a => a.executionHost.repository = 'harrysandhar01-web/growth-guys-growth10-static', 'merchant_approved_execution_host_mismatch'],
  ['other workflow', a => a.executionHost.workflowRef += '-wrong', 'merchant_approved_execution_host_mismatch'],
]) test('IND-016 fails closed: ' + label, () => {
  const { env, approval, save, close } = setup();
  try { change(approval); save(); const result = merchantAccess(env, 'vip10', 'https://growthguys.com', at); assert.equal(result.authorized, false); assert.equal(result.reason, expected); assert.equal(result.merchantNetworkEnabled, false); } finally { close(); }
});
for (const [label, change] of [ ['sandbox spoof', e => delete e.GITHUB_ACTIONS], ['unchanged github-hosted route', e => e.RUNNER_ENVIRONMENT = 'github-hosted'], ['missing host name', e => delete e.RUNNER_NAME], ['different repository', e => e.GITHUB_REPOSITORY = 'unrelated/repo'], ['different workflow', e => e.GITHUB_WORKFLOW_REF = 'unrelated'] ]) test('IND-016 execution context denied: ' + label, () => {
  const { env, close } = setup();
  try { change(env); assert.equal(merchantAccess(env, 'vip10', 'https://growthguys.com', at).reason, 'merchant_approved_execution_host_mismatch'); } finally { close(); }
});
for (const kind of ['malformed', 'directory', 'symlink', 'oversized']) test('IND-016 approval file fails closed: ' + kind, () => {
  const { root, file, env, close } = setup();
  try {
    if (kind === 'malformed') fs.writeFileSync(file, 'bad JSON');
    if (kind === 'directory') { fs.unlinkSync(file); fs.mkdirSync(file); }
    if (kind === 'symlink') { fs.renameSync(file, file + '.original'); fs.symlinkSync(file + '.original', file); }
    if (kind === 'oversized') fs.writeFileSync(file, ' '.repeat(16385));
    assert.equal(merchantAccess(env, 'vip10', 'https://growthguys.com', at).reason, 'merchant_approval_file_invalid');
  } finally { close(); }
});
test('IND-016 profile-specific approval file overrides generic file without crossing lanes', () => {
  const { env, close } = setup();
  try { env.VIP10_MERCHANT_APPROVAL_PATH = '/missing-test-only'; assert.equal(merchantAccess(env, 'vip10', 'https://growthguys.com', at).reason, 'merchant_approval_file_invalid'); } finally { close(); }
});
for (const profile of ['vip10', 'growth10']) test('IND-016 catalog diagnostic default-denies before browser import: ' + profile, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-denied-'));
  try {
    const env = { PATH: process.env.PATH, RUNNER_PROFILE: profile, RUNNER_OUTPUT: root };
    const result = spawnSync(process.execPath, [diagnosticScript], { env, encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 2, result.stderr);
    const file = path.join(root, 'catalog-access-receipt.json'); const bytes = fs.readFileSync(file), timestamp = fs.statSync(file).mtimeMs;
    const receipt = JSON.parse(bytes); assert.equal(receipt.merchantContact, false); assert.equal(receipt.attempts.length, 0); assert.equal(receipt.retainedMerchantStop.runId, '49898646532');
    const repeated = spawnSync(process.execPath, [diagnosticScript], { env, encoding: 'utf8', timeout: 5000 });
    assert.equal(repeated.status, 1); assert.match(repeated.stderr, /catalog_original_output_already_used/); assert.deepEqual(fs.readFileSync(file), bytes); assert.equal(fs.statSync(file).mtimeMs, timestamp);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('IND-016 fixture override cannot enable a production or non-HTTP localhost transport', async () => {
  const { runnerConfig } = await import('../lib/checkout-runner-config.mjs');
  for (const url of ['https://growthguys.com/shop/item/', 'https://localhost/shop/item/', 'ftp://localhost/shop/item/']) {
    assert.throws(() => runnerConfig({ RUNNER_FIXTURE: 'true', MERCHANT_PRODUCTS_JSON: JSON.stringify([{ url }]) }, 'vip10'), /fixture_must_be_localhost/);
  }
});

import { EventEmitter } from 'node:events';
import { installRunnerSafety } from '../lib/checkout-runner-safety.mjs';
import { runnerConfig } from '../lib/checkout-runner-config.mjs';

for (const profile of ['growth10', 'vip10']) {
  for (const change of ['expiry', 'host', 'replacement', 'missing']) {
    test(profile + ' blocks later browser requests after grant ' + change, async () => {
      const f = setup(profile);
      try {
        const config = runnerConfig({}, profile);
        config.merchantAccess = merchantAccess(f.env, profile, config.merchantOrigin, at);
        let instant = at, handle;
        const context = new EventEmitter();
        context.route = async (_, callback) => { handle = callback; };
        const safety = await installRunnerSafety(context, config, profile.toUpperCase(), undefined, f.env, () => instant);
        const route = {
          request: () => ({ url: () => config.cartUrl, method: () => 'GET', postData: () => null,
            headers: () => ({}), isNavigationRequest: () => true, resourceType: () => 'document' }),
          continue: () => 'allowed', abort: reason => reason
        };
        assert.equal(await handle(route), 'allowed');
        const original = fs.readFileSync(f.file);
        if (change === 'expiry') instant = new Date(f.approval.expiresAt);
        if (change === 'host') f.env.RUNNER_NAME = 'other-test-host';
        if (change === 'replacement') { f.approval.approvalReference += '-replacement'; f.save(); }
        if (change === 'missing') fs.unlinkSync(f.file);
        assert.equal(await handle(route), 'blockedbyclient');
        fs.writeFileSync(f.file, original);
        f.env.RUNNER_NAME = f.approval.executionHost.runnerName;
        instant = at;
        assert.equal(await handle(route), 'blockedbyclient');
        assert.throws(() => safety.assert(), e => e.code === 'merchant_authorization_lost' && e.retryable === false);
        safety.cleanup();
      } finally { f.close(); }
    });
  }
}

import { bindRecoveryState } from '../lib/github-stage-recovery.mjs';
import { retainedStageFailure, privateDiagnosticArtifactName } from '../lib/github-watchdog-collector.mjs';
import { openState, atomicJson } from '../lib/checkout-runner-state.mjs';
import { runCheckout } from '../scripts/independent-checkout-runner.mjs';

for (const profile of ['growth10', 'vip10']) {
  test(profile + ' restores authorization loss without another attempt', async () => {
    const f = setup(profile);
    try {
      const dateKey = '2026-12-16', code = profile.toUpperCase();
      const run = { id: 123, dateKey, sourceAuthenticated: true, head_sha: 'a'.repeat(40), head_branch: 'main' };
      const source = { profile, sourceAuthenticated: true, repository: f.env.GITHUB_REPOSITORY, runId: '123', sourceSha: run.head_sha };
      const artifact = { id: 22, expired: false, workflow_run: run, name: 'checkout-state-' + profile + '-123' };
      const stateRoot = path.join(f.root, 'state');
      const state = openState(stateRoot, profile, dateKey);
      Object.assign(state.ledger, { stage: 'retryable', lastFailure: 'merchant_authorization_lost', attempts: [{ attempt: 1 }] });
      state.save(); state.close();
      const files = { [profile + '/' + dateKey + '/attempt-ledger.json']: fs.readFileSync(state.ledgerPath) };
      assert.equal(bindRecoveryState({ profile, dateKey, source, run, artifact, files }).securityStop, true);
      const current = path.join(f.root, 'current.json');
      atomicJson(current, { code, status: 'accepted', observedAt: '2026-12-15T20:00:00Z' });
      const result = await runCheckout({ RUNNER_PROFILE: profile, RUNNER_DATE: dateKey, RUNNER_LIVE: 'true',
        RUNNER_OUTPUT: path.join(f.root, 'out'), RUNNER_STATE_DIR: stateRoot, CURRENT_RECORD_PATH: current });
      assert.equal(result.status, 'terminal_stop');
      assert.equal(result.reason, 'merchant_authorization_lost');
      assert.equal(result.attemptsUsed, 1);
      assert.equal(JSON.parse(fs.readFileSync(state.ledgerPath)).terminal, true);
      artifact.name = privateDiagnosticArtifactName(profile, run);
      for (const receipt of [result, {profileId: profile, code, dateKey, status: 'merchant_access_not_authorized'}]) {
        const diagnostic = { ['private-results/' + profile + '/123/runner-receipt.json']: Buffer.from(JSON.stringify(receipt)) };
        assert.equal(retainedStageFailure(profile, run, artifact, diagnostic).stage, 'merchant-authorization');
      }
    } finally { f.close(); }
  });
}
