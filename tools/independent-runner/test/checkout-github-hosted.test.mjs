import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { merchantAccess, RETAINED_MERCHANT_STOP } from '../lib/checkout-merchant-access.mjs';
import { checkoutExecutionConfig } from '../lib/checkout-execution-config.mjs';

const at = new Date('2026-12-17T15:00:00Z');
function fixture(profile) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'github-hosted-policy-'));
  const repository = `harrysandhar01-web/growth-guys-${profile}-static`;
  const workflowRef = `${repository}/.github/workflows/automated-checkout-accept.yml@refs/heads/main`;
  const file = path.join(root, `tools/independent-runner/config/merchant-access.${profile}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const config = {
    schemaVersion: 1, profileId: profile, enabled: true, runnerLabels: ['ubuntu-24.04'],
    authorizationState: 'merchant_authorized', merchantOrigin: 'https://growthguys.com',
    transport: 'anonymous_playwright', approvalReference: 'TEST-ONLY-not-real-merchant-permission',
    approvedAt: '2026-12-17T10:00:00Z', expiresAt: '2026-12-18T10:00:00Z',
    scope: 'anonymous_cart_coupon_checkout_read_only_no_personal_data_no_order_no_payment',
    securityStopResolution: { priorRunId: RETAINED_MERCHANT_STOP.runId,
      change: 'merchant_authorized_github_hosted', confirmedAt: '2026-12-17T09:00:00Z',
      merchantConfirmationReference: 'TEST-ONLY-not-real-stop-resolution' },
    executionHost: { kind: 'github_hosted', runnerImage: 'ubuntu-24.04', repository, workflowRef },
  };
  const env = { MERCHANT_APPROVAL_PATH: file, GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted',
    RUNNER_NAME: 'GitHub Actions 7', RUNNER_OS: 'Linux', RUNNER_ARCH: 'X64', APPROVED_RUNNER_IMAGE: 'ubuntu-24.04',
    GITHUB_REPOSITORY: repository, GITHUB_WORKFLOW_REF: workflowRef };
  const save = () => fs.writeFileSync(file, JSON.stringify(config)); save();
  return { root, config, env, save, close: () => fs.rmSync(root, { recursive: true, force: true }) };
}
for (const profile of ['growth10', 'vip10']) {
  test(`${profile}: approved hosted policy has no laptop or registered self-hosted prerequisite`, () => {
    const f = fixture(profile);
    try {
      const result = merchantAccess(f.env, profile, 'https://growthguys.com', at);
      assert.equal(result.authorized, true); assert.equal(result.executionHost.kind, 'github_hosted');
      assert.equal(result.retainedMerchantStop.runId, '49898646532');
      const config = checkoutExecutionConfig({ root: f.root, profile, at });
      assert.equal(config.accessReady, true); assert.deepEqual(config.runsOn, ['ubuntu-24.04']);
      assert.equal(config.actualHostPermissionEstablished, false); assert.equal(config.merchantContacted, false);
      f.env.RUNNER_NAME = 'GitHub Actions 99';
      assert.equal(merchantAccess(f.env, profile, 'https://growthguys.com', at).authorized, true);
    } finally { f.close(); }
  });
}
for (const [label, mutate, expected] of [
  ['no permission', f => f.config.authorizationState = 'not_provisioned', 'merchant_approval_scope_or_identity_mismatch'],
  ['retained stop unresolved', f => delete f.config.securityStopResolution, 'merchant_security_stop_not_resolved'],
  ['old denied hosted retry', f => f.config.securityStopResolution.change = 'retry_github_hosted', 'merchant_security_stop_not_resolved'],
  ['expired permission', f => f.config.expiresAt = '2026-12-17T14:00:00Z', 'merchant_approval_not_current'],
  ['wrong runner image', f => f.config.executionHost.runnerImage = 'ubuntu-latest', 'merchant_approved_execution_host_mismatch'],
  ['local process', f => f.env.GITHUB_ACTIONS = 'false', 'merchant_approved_execution_host_mismatch'],
  ['personal self-hosted machine', f => f.env.RUNNER_ENVIRONMENT = 'self-hosted', 'merchant_approved_execution_host_mismatch'],
  ['wrong OS', f => f.env.RUNNER_OS = 'Windows', 'merchant_approved_execution_host_mismatch'],
  ['wrong architecture', f => f.env.RUNNER_ARCH = 'ARM64', 'merchant_approved_execution_host_mismatch'],
  ['wrong declared image', f => f.env.APPROVED_RUNNER_IMAGE = 'ubuntu-latest', 'merchant_approved_execution_host_mismatch'],
  ['missing actual runner', f => delete f.env.RUNNER_NAME, 'merchant_approved_execution_host_mismatch'],
  ['lane crossing', f => f.env.GITHUB_REPOSITORY = 'harrysandhar01-web/growth-guys-growth10-static', 'merchant_approved_execution_host_mismatch'],
  ['wrong workflow', f => f.env.GITHUB_WORKFLOW_REF = 'unrelated', 'merchant_approved_execution_host_mismatch'],
  ['order scope', f => f.config.scope = 'orders', 'merchant_approval_scope_or_identity_mismatch'],
]) test(`hosted gate denies ${label} before any network`, () => {
  const f = fixture('vip10');
  try { mutate(f); f.save(); const r = merchantAccess(f.env, 'vip10', 'https://growthguys.com', at);
    assert.equal(r.authorized, false); assert.equal(r.reason, expected); assert.equal(r.merchantNetworkEnabled, false);
  } finally { f.close(); }
});
for (const mutate of [f => f.config.runnerLabels = ['ubuntu-latest'], f => f.config.runnerLabels = ['ubuntu-24.04', 'self-hosted'],
  f => f.config.enabled = false, f => f.config.executionHost.workflowRef += '-wrong']) {
  test('hosted routing rejects ambiguous labels, disabled access or different workflow', () => {
    const f = fixture('growth10');
    try { mutate(f); f.save(); const r = checkoutExecutionConfig({ root: f.root, profile: 'growth10', at });
      assert.equal(r.accessReady, false); assert.deepEqual(r.runsOn, ['ubuntu-24.04']); assert.equal(r.merchantContacted, false);
    } finally { f.close(); }
  });
}

for (const profile of ['growth10','vip10']) test(profile+' cloud approval binds controller and remote, distinct from GitHub approval',async()=>{
  const f=fixture(profile);
  try {
    const {digest}=await import('../lib/cloud-browser.mjs');
    const endpoint='wss://cloud.example.invalid/'+profile;
    Object.assign(f.config.executionHost,{kind:'cloud_playwright',endpointSha256:digest(endpoint)});
    const check=()=>merchantAccess(f.env,profile,'https://growthguys.com',at);
    f.save();assert.equal(check().reason,'merchant_security_stop_not_resolved');
    f.config.securityStopResolution.change='merchant_allowlisted_execution_host';f.save();
    assert.equal(checkoutExecutionConfig({root:f.root,profile,at}).browserRoute,'cloud_playwright');
    Object.assign(f.env,{GITHUB_EVENT_NAME:'schedule',GITHUB_REF:'refs/heads/main'});
    assert.equal(check().reason,'cloud_browser_binding_invalid');
    Object.assign(f.env,{CHECKOUT_BROWSER_ENDPOINT:endpoint,CHECKOUT_BROWSER_TOKEN:'7'.repeat(64)});
    assert.equal(check().authorized,true);
    assert.ok(!JSON.stringify(check()).includes(f.env.CHECKOUT_BROWSER_TOKEN));
    f.env.CHECKOUT_BROWSER_ENDPOINT=endpoint.replace('cloud','other');assert.equal(check().authorized,false);
    f.env.CHECKOUT_BROWSER_ENDPOINT=endpoint; f.env.GITHUB_EVENT_NAME='pull_request';assert.equal(check().authorized,false);
  } finally { f.close(); }
});
