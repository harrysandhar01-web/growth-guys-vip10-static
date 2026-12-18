import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { checkoutExecutionConfig } from '../lib/checkout-execution-config.mjs';
import { SOURCE_ROOTS } from './checkout-rehearsal-fixtures.mjs';
import { PRIMARY_SCHEDULES, SEASONAL_CHECKPOINTS } from '../lib/supervisor-window.mjs';
const source = path.resolve(new URL('..', import.meta.url).pathname);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function* files(directory) {
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    if (item.name === 'node_modules') continue; // Installed dependencies are pinned separately, not copied source.
    const file = path.join(directory, item.name);
    if (item.isDirectory()) yield* files(file); else if (item.isFile()) yield file;
  }
}
for (const profile of ['growth10', 'vip10']) {
  const root = process.env.SITE_SOURCE_ROOT && process.env.RUNNER_PROFILE === profile ? process.env.SITE_SOURCE_ROOT : SOURCE_ROOTS[profile];
  const file = path.join(root, '.github/workflows/automated-checkout-accept.yml');
  const options = { skip: !fs.existsSync(file) ? 'actual source not available' : false };
  test(`${profile}: dual seasonal primary and all paired checkpoints never queue behind capture`, options, () => {
    const workflow = fs.readFileSync(file, 'utf8');
    const schedules = [...workflow.matchAll(/^    - cron: '([^']+)'$/gm)].map(match => match[1]);
    assert.deepEqual(new Set(schedules), new Set([...PRIMARY_SCHEDULES, ...Object.keys(SEASONAL_CHECKPOINTS)])); assert.equal(schedules.length, 16);
    assert.doesNotMatch(workflow, /^concurrency:/m, 'timing must not queue behind stalled capture');
    const timing = workflow.split('  timing:\n')[1].split('  capture-and-accept:\n')[0], capture = workflow.split('  capture-and-accept:\n')[1];
    assert.doesNotMatch(timing, /^    concurrency:/m);
    assert.ok(capture.includes(`    concurrency:\n      group: automated-checkout-${profile}-\${{ needs.timing.outputs.date_key }}\n      cancel-in-progress: false`));
    assert.match(timing, /timeout-minutes: 5/); assert.match(capture, /timeout-minutes: 25/);
    assert.match(timing, /if test "\$GITHUB_RUN_ATTEMPT" != 1; then[\s\S]*?exit 2[\s\S]*?github-site-recovery\.mjs/);
    assert.doesNotMatch(workflow, /continue-on-error|github\.run_started_at/);
  });
  test(`${profile}: exact initial timing artifact and guard precede exact previous-attempt restore and capture`, options, () => {
    const workflow = fs.readFileSync(file, 'utf8');
    assert.match(workflow, /recovery_ref: \$\{\{ steps\.timing\.outputs\.recovery_ref \}\}/);
    assert.match(workflow, /RECOVERY_REF: \$\{\{ needs\.timing\.outputs\.recovery_ref \}\}/);
    assert.match(workflow, /RECOVERY_RECEIPT: private-results\/site-recovery\.json/);
    const capture = workflow.split('  capture-and-accept:\n')[1];
    const download = capture.indexOf('uses: actions/download-artifact@v4'), guard = capture.indexOf('run: node tools/independent-runner/scripts/assert-site-recovery-guard.mjs');
    const restore = capture.indexOf('run: node tools/independent-runner/scripts/restore-exact-site-runner-state.mjs'), browser = capture.indexOf('      - name: Install independently hosted anonymous browser'), engine = capture.indexOf('run: node tools/independent-runner/scripts/execute-checkout-with-recovery.mjs');
    assert.ok(download >= 0 && download < guard && guard < restore && restore < browser && browser < engine);
    assert.match(capture.slice(0, download), /if: github\.event_name == 'schedule' && github\.run_attempt == 1\n        $/);
    assert.match(capture.slice(download, guard), /name: automated-run-timing-\$\{\{ github\.run_id \}\}\$\{\{ github\.run_attempt > 1 && format\('-attempt-\{0\}', github\.run_attempt\) \|\| '' \}\}\n          path: private-results/);
    assert.match(capture.slice(download, guard), /if: github\.event_name == 'schedule' && github\.run_attempt == 1/);
    assert.match(capture.slice(download, guard), /GH_TOKEN: \$\{\{ github\.token \}\}/);
    assert.doesNotMatch(workflow, /restore-runner-state\.mjs|recover-original-capture-source\.mjs|recover-original-only:/);
    assert.match(capture, /id: exact_state/); assert.match(capture, /steps\.exact_state\.outputs\.handoff_only != 'true'/);
    assert.match(capture, /SCREENSHOT_RETRIES: '5'/); assert.match(capture, /SITE_ATTEMPT_LIMIT: '6'/);
    assert.ok(capture.includes(`name: checkout-state-${profile}-\${{ github.run_id }}\${{ github.run_attempt > 1`));
  });
  test(`${profile}: real readiness, acceptance and publisher gates remain substantive; permission requires a valid declaration`, options, () => {
    const workflow = fs.readFileSync(file, 'utf8');
    for (const helper of ['resolve-execution-config.mjs','controlled-checkout-capture.mjs','execute-checkout-stage-with-recovery.mjs']) assert.ok(workflow.includes(helper));
    assert.match(workflow, /execute-checkout-stage-with-recovery\.mjs handoff/);
    assert.match(workflow, /execute-checkout-stage-with-recovery\.mjs acceptance/);
    const adapter = fs.readFileSync(path.join(source, 'lib/checkout-actual-stage-adapter.mjs'), 'utf8');
    assert.match(adapter, /shell\('accept-checkout-evidence\.mjs', \[\], context\.root, env\)/);
    assert.match(adapter, /acceptance_reserved_no_repeat/);
    assert.match(adapter, /original_acceptance_restored_without_reacceptance/);
    assert.match(workflow, /runs-on: \$\{\{ fromJSON\(needs\.timing\.outputs\.runs_on\) \}\}/);
    assert.match(workflow, /MERCHANT_APPROVAL_PATH: \$\{\{ needs\.timing\.outputs\.approval_path \}\}/);
    assert.match(workflow, /private-results\/execution-readiness\.json/);
    assert.match(workflow, /REHEARSAL_OUTPUT: \$\{\{ runner\.temp \}\}/, 'fixtures cannot write inside actual site root');
    assert.ok(workflow.indexOf('      - name: Fail closed before browser or merchant network') < workflow.indexOf('assert-site-recovery-guard.mjs'));
    assert.match(workflow, /github\.actor == 'harrysandhar01-web' && github\.ref == 'refs\/heads\/main'/);
    assert.match(workflow, /OWNER_CONFIRMED: 'true'/); assert.match(workflow, /ACCEPTANCE_SOURCE_REVISION: \$\{\{ github\.sha \}\}/);
    assert.match(workflow, /if: steps\.handoff\.outputs\.candidate == 'true'/); assert.match(workflow, /Publisher remains independent/);
    const manualGuard = workflow.indexOf('Block unfinished manual-live exact reservation adapter');
    assert.ok(manualGuard >= 0 && manualGuard < workflow.indexOf('Restore only immediate previous attempt'));
    const publisher = fs.readFileSync(path.join(root, '.github/workflows/automated-checkout-publish.yml'), 'utf8');
    for (const gate of ['retrieve-automated-acceptance.mjs','verify-checkout-acceptance.mjs','owner-checkout-publish.mjs','validate-current-record-projection.mjs','validate-canonical-snapshot.mjs','sanitize-automated-checkout-tree.mjs','confirm-live-publication.mjs']) assert.ok(publisher.includes(gate), gate);
    assert.match(publisher, /github\.event\.workflow_run\.conclusion == 'success'/); assert.match(publisher, /steps\.accepted\.outputs\.candidate == 'true'/);
    assert.doesNotMatch(publisher, /checkout-stage-recovery|continue-on-error/);
    const config = JSON.parse(fs.readFileSync(path.join(root, `tools/independent-runner/config/merchant-access.${profile}.json`)));
    assert.equal(config.profileId, profile); if(config.enabled) {
      const declaration=checkoutExecutionConfig({root,profile,at:config.approvedAt});
      assert.equal(declaration.accessReady,true);
      assert.equal(declaration.actualHostPermissionEstablished,false);
      return;
    }
    assert.equal(config.enabled, false); assert.equal(config.authorizationState, 'not_provisioned'); assert.deepEqual(config.runnerLabels, []);
  });
  test(`${profile}: every actual source helper and rehearsal dependency is byte-identical; site package/lock remains pinned`, options, () => {
    const target = path.join(root, 'tools/independent-runner'), manifest = JSON.parse(fs.readFileSync(path.join(target, 'source-manifest.json')));
    for (const sourceFile of files(source)) {
      const relative = path.relative(source, sourceFile); if (['package.json','package-lock.json'].includes(relative)) continue;
      assert.deepEqual(fs.readFileSync(path.join(target, relative)), fs.readFileSync(sourceFile), relative);
      assert.equal(manifest.files[relative], hash(fs.readFileSync(sourceFile)), relative + ' manifest');
    }
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/node (tools\/independent-runner\/scripts\/[^\s]+\.mjs)/g)) assert.ok(fs.existsSync(path.join(root, match[1])), match[1]);
    const pkg = JSON.parse(fs.readFileSync(path.join(target, 'package.json'))), lock = JSON.parse(fs.readFileSync(path.join(target, 'package-lock.json')));
    assert.equal(pkg.devDependencies.playwright, '1.56.1'); assert.equal(lock.packages[''].devDependencies.playwright, '1.56.1'); assert.equal(lock.packages['node_modules/playwright'].version, '1.56.1');
  });
}
