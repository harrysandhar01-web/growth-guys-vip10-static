import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkoutExecutionConfig } from '../lib/checkout-execution-config.mjs';
const at = new Date('2026-12-17T00:00:00Z');
function setup(profile = 'vip10') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'execution-config-'));
  const filename = path.join(root, `tools/independent-runner/config/merchant-access.${profile}.json`);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const repository = `harrysandhar01-web/growth-guys-${profile}-static`;
  const config = { schemaVersion: 1, enabled: true, runnerLabels: ['self-hosted', 'test-only-approved-host'], profileId: profile, authorizationState: 'merchant_authorized', merchantOrigin: 'https://growthguys.com', transport: 'anonymous_playwright', approvalReference: 'TEST-ONLY-not-permission', approvedAt: '2026-12-16T22:00:00Z', expiresAt: '2026-12-18T22:00:00Z', scope: 'anonymous_cart_coupon_checkout_read_only_no_personal_data_no_order_no_payment', securityStopResolution: { priorRunId: '49898646532', change: 'merchant_allowlisted_execution_host', confirmedAt: '2026-12-16T21:00:00Z', merchantConfirmationReference: 'TEST-ONLY-not-confirmation' }, executionHost: { kind: 'github_self_hosted', runnerName: 'test-only-approved-host', repository, workflowRef: `${repository}/.github/workflows/automated-checkout-accept.yml@refs/heads/main` } };
  const save = () => fs.writeFileSync(filename, JSON.stringify(config)); save();
  return { root, filename, config, save, close: () => fs.rmSync(root, { recursive: true, force: true }) };
}
for (const profile of ['vip10', 'growth10']) test(`${profile}: declared test-only approved host routing is not merchant connectivity or real runtime authorization`, () => {
  const f = setup(profile);
  try { const x = checkoutExecutionConfig({ root: f.root, profile, at }); assert.equal(x.accessReady, true); assert.deepEqual(x.runsOn, f.config.runnerLabels); assert.equal(x.actualHostPermissionEstablished, false); assert.equal(x.merchantContacted, false); assert.match(x.approvalPath, new RegExp(profile + '\\.json$')); assert.match(x.approvalSha256, /^[a-f0-9]{64}$/); } finally { f.close(); }
});
for (const [label, mutate] of [
  ['disabled', f => f.config.enabled = false],
  ['wrong lane', f => f.config.profileId = 'growth10'],
  ['hosted target', f => f.config.runnerLabels = ['ubuntu-24.04']],
  ['expression label', f => f.config.runnerLabels.push('${{ secrets.BAD }}')],
  ['duplicate label', f => f.config.runnerLabels.push('self-hosted')],
  ['other workflow', f => f.config.executionHost.workflowRef = f.config.executionHost.repository + '/.github/workflows/other.yml@refs/heads/main'],
  ['other repo', f => f.config.executionHost.repository = 'unrelated/repo'],
  ['expiry', f => f.config.expiresAt = '2026-12-16T23:00:00Z'],
  ['unresolved403', f => delete f.config.securityStopResolution],
  ['wider scope', f => f.config.scope = 'orders'],
]) test('approved execution config fails closed: ' + label, () => {
  const f = setup(); try { mutate(f); f.save(); const x = checkoutExecutionConfig({ root: f.root, profile: 'vip10', at }); assert.equal(x.accessReady, false); assert.deepEqual(x.runsOn, ['ubuntu-24.04']); assert.equal(x.approvalPath, ''); assert.equal(x.merchantContacted, false); } finally { f.close(); }
});
for (const kind of ['missing', 'symlink', 'directory', 'invalid-json', 'oversized']) test('execution config file integrity: ' + kind, () => {
  const f = setup(); try {
    if (kind === 'missing') fs.unlinkSync(f.filename);
    if (kind === 'symlink') { fs.renameSync(f.filename, f.filename + '.original'); fs.symlinkSync(f.filename + '.original', f.filename); }
    if (kind === 'directory') { fs.unlinkSync(f.filename); fs.mkdirSync(f.filename); }
    if (kind === 'invalid-json') fs.writeFileSync(f.filename, '{');
    if (kind === 'oversized') fs.writeFileSync(f.filename, ' '.repeat(32769));
    assert.equal(checkoutExecutionConfig({ root: f.root, profile: 'vip10', at }).accessReady, false);
  } finally { f.close(); }
});
test('unknown execution lane cannot derive a config path', () => assert.throws(() => checkoutExecutionConfig({ profile: '../vip10' }), /execution_profile_required/));
