import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SOURCE_ROOTS } from './checkout-rehearsal-fixtures.mjs';
for (const profile of ['growth10', 'vip10']) {
  const root = process.env.SITE_SOURCE_ROOT && process.env.RUNNER_PROFILE === profile ? process.env.SITE_SOURCE_ROOT : SOURCE_ROOTS[profile];
  const file = path.join(root, '.github/workflows/automated-checkout-accept.yml');
  test(`${profile}: actual site workflow connects readiness, approved host, screenshots and original-only recovery`, { skip: !fs.existsSync(file) ? 'actual source not available' : false }, () => {
    const workflow = fs.readFileSync(file, 'utf8');
    assert.match(workflow, /resolve-execution-config\.mjs/);
    assert.match(workflow, /runs-on: \$\{\{ fromJSON\(needs\.timing\.outputs\.runs_on\) \}\}/);
    assert.match(workflow, /MERCHANT_APPROVAL_PATH: \$\{\{ needs\.timing\.outputs\.approval_path \}\}/);
    assert.match(workflow, /private-results\/execution-readiness\.json/);
    assert.doesNotMatch(workflow, /github\.run_started_at/);
    assert.match(workflow, /controlled-checkout-capture\.mjs/);
    const recovery = workflow.split('  recover-original-only:\n')[1];
    assert.ok(recovery, 'dedicated original recovery job required');
    assert.match(recovery, /should_run != 'true'/);
    assert.match(recovery, /runs-on: ubuntu-24\.04/);
    assert.match(recovery, new RegExp(`SITE_PROFILE: ${profile}`));
    assert.match(recovery, new RegExp(`RUNNER_PROFILE: ${profile}`));
    assert.match(recovery, /restore-runner-state\.mjs/);
    assert.match(recovery, /recover-original-capture-source\.mjs/);
    assert.match(recovery, new RegExp(`checkout-state-${profile}-`));
    assert.doesNotMatch(recovery, /playwright|npm |independent-checkout-runner\.mjs|execute-checkout-with-recovery\.mjs|accept-checkout-evidence\.mjs/);
    assert.doesNotMatch(recovery, new RegExp(`RUNNER_PROFILE: ${profile === 'vip10' ? 'growth10' : 'vip10'}`));
    const config = JSON.parse(fs.readFileSync(path.join(root, `tools/independent-runner/config/merchant-access.${profile}.json`)));
    assert.equal(config.profileId, profile); assert.equal(typeof config.enabled, 'boolean');
    assert.match(workflow, /github\.run_attempt > 1/);
    if (config.enabled) assert.equal(config.authorizationState, 'merchant_authorized');
  });
}
