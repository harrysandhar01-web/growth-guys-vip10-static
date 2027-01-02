import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { runCheckout } from '../scripts/independent-checkout-runner.mjs';
import { executeWithRecovery, recoverCheckoutStage, executeIndependentRecoveryLanes } from '../scripts/execute-checkout-with-recovery.mjs';
import { fileHash, readJson, atomicJson } from '../lib/checkout-runner-state.mjs';
import { vancouverScheduledAt, supervisorWindowDecision } from '../lib/supervisor-window.mjs';
import { runSite } from './checkout-rehearsal-fixtures.mjs';
import { PROFILES, roots, playwrightModule, browserCapture, validateBrowserCapture, publisherFixture, projectReadback } from './fixtures/autonomous-recovery-fixture.mjs';

const available = playwrightModule && fs.existsSync(playwrightModule) && PROFILES.every(profile => roots[profile] && fs.existsSync(path.join(roots[profile], 'scripts/validate-checkout-evidence-v2.mjs')));
const output = process.env.AUTONOMOUS_RECOVERY_EVIDENCE_DIR;
const receipts = [];
function workspace(scenario, profile = 'paired') { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autonomous-' + scenario + '-' + profile + '-')); return dir; }
function row(scenario, profile, facts) {
  const receipt = { scenario, profile, fixtureOnly: true, productionMerchantContacted: false, productionAcceptance: false, productionPublicationConfirmed: false, githubOperationsPerformed: false, ...facts };
  receipts.push(receipt); console.log(JSON.stringify({ event: 'autonomous_recovery_scenario', ...receipt }));
}
function retain(root, scenario, profile) { if (output) fs.cpSync(root, path.join(output, scenario, profile), { recursive: true, preserveTimestamps: true }); fs.rmSync(root, { recursive: true, force: true }); }
function skip() { return available ? false : 'Pinned Playwright and both real site source roots required; no production acceptance implied'; }
function stageOptions(f, stage) { return { stage, immutableFiles: f.immutableFiles, acceptanceReceipt: f.acceptanceReceipt, wait: async () => {}, fixtureOnly: true, receiptPath: path.join(f.root, stage + '-recovery.json') }; }

for (const profile of PROFILES) {
  test(profile + ': laptop disconnected (device-free local execution, not a physical disconnect test)', { skip: skip() }, async () => {
    const root = workspace('laptop-disconnected', profile); let f;
    try {
      f = await browserCapture(root, profile); const v = await validateBrowserCapture(f);
      assert.equal(f.fixture.calls.add, 1); const packageBytes = fs.readFileSync(f.result.packagePath);
      const resumed = await executeWithRecovery({ ...f.env, RUNNER_OUTPUT: path.join(root, 'separate-job-output') }, runCheckout, async () => {});
      assert.equal(resumed.packageSha256, f.result.packageSha256); assert.deepEqual(fs.readFileSync(f.result.packagePath), packageBytes); assert.equal(f.fixture.calls.add, 1);
      row('laptop-disconnected', profile, { status: 'fixture_passed', actualBrowserScreenshot: true, actualSiteValidator: true, validatorStatus: readJson(v.handoff.validationReceipt).status, physicalLaptopDisconnectDemonstrated: false, independentBrowserLaunch: true, browserAttachOrExtensionUsed: false, ownerAcceptanceGateStillClosed: true });
    } finally { await f?.close(); retain(root, 'laptop-disconnected', profile); }
  });
  test(profile + ': missed schedule (decision plus isolated execution, not hosted dispatch)', { skip: skip() }, async () => {
    const root = workspace('missed-schedule', profile); let f;
    try {
      const nominal = vancouverScheduledAt('2026-12-16'), delayed = new Date(Date.parse(nominal) + 15 * 60000).toISOString();
      const timing = supervisorWindowDecision(nominal, { executionAt: delayed }); assert.equal(timing.shouldRun, true); assert.equal(timing.deadlineMissed, true);
      atomicJson(path.join(root, 'simulated-missed-schedule-decision.json'), { fixtureOnly: true, productionMerchantContacted: false, noRunInventorySimulated: true, timing });
      f = await browserCapture(root, profile); const v = await validateBrowserCapture(f);
      row('missed-schedule', profile, { status: 'fixture_passed', simulatedMissDetected: true, actualRecoveryExecution: true, actualBrowserScreenshot: true, actualSiteValidator: true, observedAt: v.raw.observedAt, scheduledAtNotUsedAsObservation: true, hostedAutomaticDispatchDemonstrated: false });
    } finally { await f?.close(); retain(root, 'missed-schedule', profile); }
  });
  test(profile + ': browser crash resumes the same guest cart before original capture', { skip: skip() }, async () => {
    const root = workspace('browser-crash', profile); let f;
    try {
      f = await browserCapture(root, profile, 'crash'); const v = await validateBrowserCapture(f), recovery = readJson(path.join(f.env.RUNNER_OUTPUT, 'controlled-recovery-receipt.json'));
      assert.equal(recovery.attempts.length, 2); assert.match(recovery.attempts[0].reason, /browser_disconnected/); assert.equal(f.fixture.calls.add, 1);
      assert.equal(readJson(f.result.ledgerPath).attempts.length, 1);
      row('browser-crash', profile, { status: 'fixture_recovered', actualBrowserClosed: true, actualBrowserScreenshot: true, actualSiteValidator: true, captureAttempts: readJson(f.result.ledgerPath).captureAttempts, wrapperCalls: 2, guestCartAdds: 1, screenshotSha256: v.raw.evidence.sha256 });
    } finally { await f?.close(); retain(root, 'browser-crash', profile); }
  });
  test(profile + ': screenshot succeeds on fifth same-page attempt; exhaustion fails closed', { skip: skip() }, async () => {
    const root = workspace('screenshot-failure', profile); let f, exhausted;
    try {
      f = await browserCapture(path.join(root, 'recovered'), profile, 'screenshot'); const v = await validateBrowserCapture(f);
      assert.equal(readJson(f.result.ledgerPath).captureAttempts, 5); assert.equal(f.fixture.calls.add, 1);
      assert.equal(readJson(path.join(f.env.RUNNER_OUTPUT, 'controlled-recovery-receipt.json')).attempts.length, 1);
      exhausted = await browserCapture(path.join(root, 'exhausted'), profile, 'screenshot-exhausted');
      assert.equal(exhausted.result.exitCode, 2); assert.equal(exhausted.result.reason, 'original_screenshot_unavailable'); assert.equal(readJson(exhausted.result.ledgerPath).captureAttempts, 7);
      assert.equal(fs.existsSync(path.join(exhausted.env.RUNNER_OUTPUT, 'checkout-package.json')), false);
      row('screenshot-failure', profile, { status: 'fixture_recovered_and_exhaustion_stopped', actualBrowserScreenshot: true, actualSiteValidator: true, attempts: 5, exhaustionAttempts: 7, samePageOnly: true, screenshotSha256: v.raw.evidence.sha256, exhaustionNoAcceptanceOrPublication: true });
    } finally { await f?.close(); await exhausted?.close(); retain(root, 'screenshot-failure', profile); }
  });
  test(profile + ': validator missing derived artifact is repaired from unchanged original; substantive rejection never recovers', { skip: skip() }, async () => {
    const root = workspace('validator-failure', profile); let f;
    try {
      f = await browserCapture(root, profile); const v = await validateBrowserCapture(f);
      const candidateRoot = path.dirname(v.handoff.packagePath), derived = path.join(candidateRoot, v.raw.evidence.path), original = path.join(f.env.RUNNER_OUTPUT, v.raw.evidence.path);
      const originalBytes = fs.readFileSync(original), originalTimestamp = fs.statSync(original).mtimeMs; fs.unlinkSync(derived);
      const immutableFiles = fs.readdirSync(f.env.RUNNER_OUTPUT).filter(name => /checkout-package\.json|checkout\.html|observation\.json|\.png$|product-\d+\.html/.test(name)).map(name => path.join(f.env.RUNNER_OUTPUT, name));
      let calls = 0, repairs = 0;
      const validationEnv = { SITE_PROFILE: profile, PRIVATE_CAPTURE_ROOT: v.handoff.privateCaptureRoot };
      const result = await recoverCheckoutStage({ stage: 'validation', fixtureOnly: true, immutableFiles, receiptPath: path.join(root, 'validator-recovery.json'), execute: async () => {
        calls++; const run = runSite(v.site, 'validate-checkout-evidence.mjs', validationEnv, [v.handoff.packagePath], false);
        if (calls === 1) { assert.notEqual(run.status, 0); assert.match(run.stderr, /original_file_required|ENOENT|hash_mismatch/); return { exitCode: 1, reason: 'validation_derived_artifact_missing' }; }
        assert.equal(run.status, 0, run.stderr); return { exitCode: 0, status: 'validated_isolated_fixture_candidate' };
      }, repairMissingArtifact: async () => { repairs++; fs.copyFileSync(original, derived, fs.constants.COPYFILE_EXCL); const stat = fs.statSync(original); fs.utimesSync(derived, stat.atime, stat.mtime); } });
      assert.equal(result.exitCode, 0); assert.equal(calls, 2); assert.equal(repairs, 1); assert.deepEqual(fs.readFileSync(original), originalBytes); assert.equal(fs.statSync(original).mtimeMs, originalTimestamp);
      const invalidPath = path.join(candidateRoot, 'TEST-ONLY-substantive-rejection.json'), invalid = readJson(v.handoff.packagePath); invalid.total = '999.00'; atomicJson(invalidPath, invalid);
      let badCalls = 0;
      const rejected = await recoverCheckoutStage({ stage: 'validation', fixtureOnly: true, immutableFiles: [...immutableFiles, invalidPath], execute: async () => { badCalls++; const run = runSite(v.site, 'validate-checkout-evidence.mjs', validationEnv, [invalidPath], false); assert.notEqual(run.status, 0); return { exitCode: 1, reason: 'validator_rejected_total', retryable: true }; }, repairMissingArtifact: async () => assert.fail('acceptance must never be bypassed') });
      assert.equal(rejected.exitCode, 1); assert.equal(badCalls, 1); assert.equal(v.handoff.ownerAccepted, false); assert.equal(v.handoff.publicationAuthorized, false);
      row('validator-failure', profile, { status: 'fixture_recovered_missing_copy_substantive_rejection_stopped', actualBrowserScreenshot: true, actualSiteValidator: true, exactOriginalPreserved: true, validationCalls: 2, substantiveRejectionCalls: 1, productionAcceptance: false });
    } finally { await f?.close(); retain(root, 'validator-failure', profile); }
  });
  test(profile + ': publication failure reruns actual site publisher against exact compatibility acceptance', { skip: skip() }, async () => {
    const root = workspace('publish-failure', profile);
    try {
      const f = await publisherFixture(root, profile), hook = path.join(root, 'TEST-ONLY-local-write-failure.mjs'), marker = path.join(root, 'write-failure-once');
      fs.writeFileSync(hook, `import fs from 'node:fs';const write=fs.writeFileSync.bind(fs);fs.writeFileSync=(file,...args)=>{if(String(file).endsWith('/public/api/current-record.json')&&!fs.existsSync(${JSON.stringify(marker)})){write(${JSON.stringify(marker)},'actual publisher write failed once');throw Error('TEST_ONLY_EIO_publication_transport');}return write(file,...args);};\n`);
      let calls = 0;
      const result = await recoverCheckoutStage({ ...stageOptions(f, 'publication'), execute: async () => {
        calls++; const run = runSite(f.site, 'owner-checkout-publish.mjs', { ...f.env, NODE_OPTIONS: '--import=' + pathToFileURL(hook).href }, [], false);
        if (calls === 1) { assert.notEqual(run.status, 0); assert.match(run.stderr, /TEST_ONLY_EIO_publication_transport/); return { exitCode: 1, status: 'publish_failed', reason: 'publication_transport_unavailable' }; }
        assert.equal(run.status, 0, run.stderr); return { exitCode: 0, status: 'fixture_publication_staged' };
      } });
      assert.equal(result.exitCode, 0); assert.equal(calls, 2); const readback = await projectReadback(f);
      row('publish-failure', profile, { status: 'compatibility_fixture_recovered', actualBrowserScreenshot: true, screenshotSource: 'separate localhost compatibility fixture, not honest checkout-runner package', actualSiteValidator: true, actualSitePublisher: true, simulatedWorkflowIdentityAndAcceptance: true, exactAcceptedRecordRetried: true, publicationCalls: calls, readbackChecks: readback.checks.length, honestFixtureAcceptanceStillProhibited: true });
    } finally { retain(root, 'publish-failure', profile); }
  });
  test(profile + ': stale localhost public cache retries exact accepted compatibility record without recapture', { skip: skip() }, async () => {
    const root = workspace('stale-cache', profile); let server;
    try {
      const f = await publisherFixture(root, profile), stale = fs.readFileSync(path.join(f.site, 'public/api/current-record.json'));
      runSite(f.site, 'owner-checkout-publish.mjs', f.env); const current = fs.readFileSync(path.join(f.site, 'public/api/current-record.json')), expected = JSON.parse(current);
      let cacheStale = true, reads = 0;
      server = http.createServer((req, res) => { assert.match(req.headers['cache-control'] || '', /no-cache/); reads++; res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store'); res.end(cacheStale ? stale : current); });
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); const origin = 'http://127.0.0.1:' + server.address().port;
      const result = await recoverCheckoutStage({ ...stageOptions(f, 'readback'), wait: async () => { cacheStale = false; }, execute: async ({ attempt }) => {
        const response = await fetch(origin + '/api/current-record.json?fixture-recovery=' + attempt, { cache: 'no-store', redirect: 'error', headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(5000) }); assert.equal(response.status, 200);
        const actual = await response.json(); return actual.record_reference === expected.record_reference && actual.observed_at === expected.observed_at ? { exitCode: 0, status: 'exact_readback_matched' } : { exitCode: 1, reason: 'stale_cache' };
      } });
      assert.equal(result.exitCode, 0); assert.equal(reads, 2); const readback = await projectReadback(f);
      row('stale-cache', profile, { status: 'compatibility_fixture_recovered', localhostStaleCacheInjected: true, actualSitePublisher: true, simulatedWorkflowIdentityAndAcceptance: true, noCacheReads: reads, fullProjectionReadbackChecks: readback.checks.length, exactAcceptedRecordUnchanged: true, recapturePerformed: false, productionCachePurgeDemonstrated: false });
    } finally { if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); } retain(root, 'stale-cache', profile); }
  });
  test(profile + ': concurrent and repeated capture attempts do not create duplicate observation', { skip: skip() }, async () => {
    const root = workspace('duplicate', profile); let f;
    try {
      f = await browserCapture(root, profile); await validateBrowserCapture(f);
      const before = JSON.stringify(f.fixture.calls), hash = fileHash(f.result.packagePath), timestamp = fs.statSync(f.result.packagePath).mtimeMs;
      await assert.rejects(executeWithRecovery(f.env), /recovery_output_already_used/);
      const duplicateOutput = path.join(root, 'new-job-output'), env = { ...f.env, RUNNER_OUTPUT: duplicateOutput };
      const results = await Promise.allSettled([executeWithRecovery(env, runCheckout, async () => {}), executeWithRecovery(env, runCheckout, async () => {})]);
      assert.equal(results.filter(result => result.status === 'fulfilled').length, 1); assert.match(results.find(result => result.status === 'rejected').reason.message, /already_used/);
      assert.equal(JSON.stringify(f.fixture.calls), before); assert.equal(fileHash(f.result.packagePath), hash); assert.equal(fs.statSync(f.result.packagePath).mtimeMs, timestamp);
      const p = await publisherFixture(path.join(root, 'publisher-compatibility'), profile); runSite(p.site, 'owner-checkout-publish.mjs', p.env);
      const recordFile = path.join(p.site, 'public/api/current-record.json'), recordBytes = fs.readFileSync(recordFile), record = JSON.parse(recordBytes), evidence = path.join(p.site, 'public', record.evidence_url), evidenceTime = fs.statSync(evidence).mtimeMs;
      const reused = runSite(p.site, 'owner-checkout-publish.mjs', p.env); assert.match(reused.stdout, /existing_accepted_record_reused/); assert.deepEqual(fs.readFileSync(recordFile), recordBytes); assert.equal(fs.statSync(evidence).mtimeMs, evidenceTime);
      row('duplicate', profile, { status: 'fixture_duplicate_prevented', actualBrowserScreenshot: true, actualSiteValidator: true, simultaneousClaimRejected: true, durableHandoffReusedWithoutMerchantRequests: true, actualCompatibilityPublisherIdempotent: true, simulatedPublisherAcceptance: true, originalHashAndTimestampPreserved: true });
    } finally { await f?.close(); retain(root, 'duplicate', profile); }
  });
}
test('mixed lanes: healthy VIP10 validates while failed GROWTH10 remains stopped', { skip: skip() }, async () => {
  const root = workspace('mixed-lanes'); const captures = [];
  try {
    const rows = await executeIndependentRecoveryLanes(PROFILES.map(profile => ({ profile, execute: async () => { const f = await browserCapture(path.join(root, profile), profile, null, profile === 'growth10' ? { missingTotal: true } : {}); captures.push(f); return f.result; } })));
    assert.equal(rows.find(row => row.profile === 'growth10').result.exitCode, 2); assert.equal(rows.find(row => row.profile === 'vip10').result.exitCode, 0);
    const good = captures.find(f => f.profile === 'vip10'); await validateBrowserCapture(good);
    const compat = await publisherFixture(path.join(root, 'healthy-publisher-compatibility'), 'vip10'); runSite(compat.site, 'owner-checkout-publish.mjs', compat.env); const readback = await projectReadback(compat);
    row('mixed-lanes', 'paired', { status: 'fixture_independence_passed', growth10: 'terminal_missing_total_no_acceptance', vip10: 'honest_localhost_capture_validated', actualHealthyCompatibilityPublisher: true, simulatedHealthyPublisherAcceptance: true, readbackChecks: readback.checks.length, peerNotCancelled: true });
  } finally { await Promise.all(captures.map(f => f.close())); retain(root, 'mixed-lanes', 'paired'); }
});
test.after(() => {
  const receipt = { schemaVersion: 1, status: available ? 'fixture_rehearsal_results' : 'not_run_dependencies_missing', fixtureOnly: true, productionMerchantContacted: false, productionAcceptance: false, productionPublicationConfirmed: false,
    generatedAt: new Date().toISOString(), scenarios: receipts, scenarioCount: new Set(receipts.map(row => row.scenario)).size,
    limitations: ['Laptop scenario proves isolated launch without device/browser attachment, not physical laptop disconnection or 24/7 hosting.', 'Missed schedule uses timing decision and simulated absence, not authenticated GitHub automatic dispatch.', 'Honest runCheckout localhost captures remain isolated_fixture_only and never owner-accepted/published.', 'Publisher/cache/idempotence exercises use separate explicitly marked compatibility fixtures with simulated workflow identity/acceptance; no production merchant/GitHub/cache evidence.', 'No production files, merchant configuration, workflow wiring, deploy, commits, orders, payments, or personal data submissions.'] };
  if (process.env.AUTONOMOUS_RECOVERY_RECEIPT) atomicJson(process.env.AUTONOMOUS_RECOVERY_RECEIPT, receipt);
});
