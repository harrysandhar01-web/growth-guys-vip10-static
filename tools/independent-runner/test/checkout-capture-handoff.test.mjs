import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { prepareCheckoutHandoff, sha256, SITE_DESTINATIONS } from '../lib/checkout-capture-package.mjs';
import { checkCheckoutAcceptanceHandoff } from '../lib/checkout-acceptance-handoff.mjs';
import { isolatedSite, captureFixture, runSite, json, apiFixture, mockGh, buildArtifact, localhostReadback, REVISION, SOURCE_ROOTS } from './checkout-rehearsal-fixtures.mjs';

const supervisorRoot = path.resolve(new URL('../../..', import.meta.url).pathname);
const receipts = [];
const profiles = process.env.RUNNER_PROFILE ? [process.env.RUNNER_PROFILE] : ['vip10', 'growth10'].filter(p => fs.existsSync(path.join(SOURCE_ROOTS[p], 'scripts/validate-checkout-evidence-v2.mjs')));
assert.ok(profiles.every(p => ['vip10', 'growth10'].includes(p)), 'unknown rehearsal profile');
function fixtureEnv(site, profile) { return { SITE_PROFILE: profile, CHECKOUT_REHEARSAL: 'isolated-fixture-only', GITHUB_ACTIONS: 'true', GITHUB_ACTOR: 'harrysandhar01-web', GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: SITE_DESTINATIONS[profile].repository, GITHUB_RUN_ID: '555555555', GITHUB_SHA: REVISION, OWNER_CONFIRMED: 'true', OWNER_REASON: 'ISOLATED FIXTURE ONLY - not real owner acceptance or merchant verification', ACCEPTANCE_RUN_ID: '123456789', ACCEPTANCE_SOURCE_REVISION: REVISION, ACCEPTANCE_WORKFLOW_NAME: 'Owner accepted checkout evidence (nonpublishing)', ACCEPTANCE_ARTIFACT_NAME: 'checkout-acceptance-receipt' }; }
async function preparedFixture(tmp, profile, options) {
  const site = isolatedSite(tmp, profile), captured = captureFixture(tmp, profile, options), output = path.join(tmp, profile, 'handoff');
  const old = process.env.CHECKOUT_REHEARSAL, cwd = process.cwd(); process.env.CHECKOUT_REHEARSAL = 'isolated-fixture-only'; process.chdir(site);
  let handoff; try { handoff = await prepareCheckoutHandoff({ capturePackage: captured.packagePath, profile, siteSourceRoot: site, output }); } finally { process.chdir(cwd); if (old === undefined) delete process.env.CHECKOUT_REHEARSAL; else process.env.CHECKOUT_REHEARSAL = old; }
  assert.equal(handoff.captureValidated, true, handoff.reason);
  assert.equal(handoff.status, 'owner_pending'); assert.equal(handoff.ownerAccepted, false); assert.equal(handoff.publicationAuthorized, false);
  const pkg = JSON.parse(fs.readFileSync(handoff.packagePath)), evidenceDir = 'public/evidence/' + pkg.event_key;
  fs.cpSync(path.dirname(handoff.packagePath), path.join(site, evidenceDir), { recursive: true });
  const packagePath = evidenceDir + '/checkout-package.json', officialPath = evidenceDir + '/official-validator-receipt.json';
  const env = { ...fixtureEnv(site, profile), EVIDENCE_PACKAGE: packagePath, VALIDATION_RECEIPT: officialPath, PRIVATE_CAPTURE_ROOT: handoff.privateCaptureRoot, ACCEPTANCE_RECEIPT: 'operations/accepted-checkout.json' };
  runSite(site, 'validate-checkout-evidence.mjs', env, [packagePath, officialPath]);
  return { site, captured, output, handoff, pkg, packagePath, officialPath, env };
}

test('uncaptured and unapproved evidence stays owner_pending; fixture cannot enter production validator', { skip: profiles.length === 0 ? 'Actual site source roots unavailable; run controlled-pipeline-rehearsal with RUNNER_PROFILE and SITE_SOURCE_ROOT' : false }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-handoff-negative-'));
  try {
    const profile = profiles[0];
    const site = isolatedSite(tmp, profile);
    const result = await prepareCheckoutHandoff({ profile, siteSourceRoot: site, output: path.join(tmp, 'private'), capturePackage: path.join(tmp, 'missing.json') });
    assert.equal(result.status, 'owner_pending'); assert.equal(result.reason, 'capture_package_missing'); assert.equal(result.publicationAuthorized, false);
    const fixture = captureFixture(tmp, profile);
    const result2 = await prepareCheckoutHandoff({ profile, siteSourceRoot: site, output: path.join(tmp, 'private2'), capturePackage: fixture.packagePath });
    assert.match(result2.reason, /fixture_not_allowed_in_production/);
    await assert.rejects(prepareCheckoutHandoff({ profile, siteSourceRoot: site, output: path.join(site, 'public', 'bad') }), /private_output_required/);
    assert.equal(checkCheckoutAcceptanceHandoff({ profile, siteSourceRoot: site }).reason, 'exact_acceptance_and_artifact_required');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

for (const profile of profiles) {
  test(profile + ': 9:01 PM Vancouver publication keeps the previous UTC calendar date and approved wording', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'checkout-vancouver-' + profile + '-'));
    try {
      const f = await preparedFixture(tmp, profile, { observedAt: '2026-12-16T04:01:00.000Z' });
      runSite(f.site, 'accept-checkout-evidence.mjs', f.env);
      runSite(f.site, 'owner-checkout-publish.mjs', f.env);
      const record = JSON.parse(fs.readFileSync(path.join(f.site, 'public/api/current-record.json')));
      assert.equal(record.observed_at, '2026-12-16T04:01:00.000Z');
      assert.equal(record.observed_timezone, 'America/Vancouver');
      assert.equal(record.method, 'Verified at checkout'); assert.equal(record.run_type, 'automated');
      const html = fs.readFileSync(path.join(f.site, 'public', record.record_url, 'index.html'), 'utf8');
      assert.match(html, /December 15, 2026/); assert.match(html, /9:01:00 PM Vancouver \(UTC−07:00\)/);
      assert.doesNotMatch(html, /December 16, 2026|\bEST\b|\bEDT\b|Toronto/);
      assert.equal(sha256(fs.readFileSync(path.join(f.site, 'public', record.evidence_url))), f.captured.raw.evidence.sha256);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  test(profile + ': actual schema2 validator rejects unsafe, ambiguous, missing, forged and cross-site sources', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'schema2-validator-' + profile + '-'));
    try {
      const f = await preparedFixture(tmp, profile), packageAbsolute = path.join(f.site, f.packagePath), validBytes = fs.readFileSync(packageAbsolute), original = JSON.parse(validBytes);
      assert.equal(original.original_screenshot.transformed, false); assert.ok(original.original_screenshot.path.endsWith('.png'));
      assert.equal(sha256(fs.readFileSync(path.join(path.dirname(packageAbsolute), original.original_screenshot.path))), f.captured.raw.evidence.sha256);
      const cases = [
        ['wrong code', p => { p.code = profile === 'vip10' ? 'GROWTH10' : 'VIP10'; }],
        ['invented total', p => { p.total = '99.99'; }],
        ['fake safety', p => { p.scope.personal_details_entered = true; }],
        ['fake source hash', p => { p.original_screenshot.sha256 = '0'.repeat(64); }],
        ['fake provenance', p => { p.browser_route = 'Harry’s connected laptop / My Browser'; }],
        ['empty blank audit', p => { p.form_value_audit = {}; }],
        ['shared prior coupon', p => { p.code_application.clean_cart_confirmed = false; }],
        ['wrong event', p => { p.event_key += '-borrowed'; }],
        ['future time', p => { p.observed_at = '2099-12-15T20:10:00.000Z'; }],
        ['wrong source HTML hash', p => { p.source_excerpt.original_html_sha256 = '0'.repeat(64); }],
        ['missing private capture', p => { delete p.private_capture_receipt; }]
      ];
      for (const [label, change] of cases) {
        const p = structuredClone(original); change(p); json(packageAbsolute, p);
        assert.notEqual(runSite(f.site, 'validate-checkout-evidence.mjs', f.env, [f.packagePath], false).status, 0, label);
      }
      fs.writeFileSync(packageAbsolute, validBytes);
      assert.notEqual(runSite(f.site, 'validate-checkout-evidence.mjs', { ...f.env, SITE_PROFILE: profile === 'vip10' ? 'growth10' : 'vip10' }, [f.packagePath], false).status, 0);
      const raw = f.captured.raw;
      for (const [label, change] of [
        ['missing fee cannot be computed', x => { x.visibleFacts.visibleText.paymentAdjustment = null; }],
        ['missing shipping cannot be computed', x => { x.visibleFacts.visibleText.shipping = null; }],
        ['nonempty form cannot be blanked', x => { x.form_value_audit.billing_email = 'fixture-not-personal'; }],
        ['wrong screenshot timestamp', x => { x.evidence.capturedAt = '2026-12-15T20:09:59.000Z'; }],
        ['non checkout', x => { x.checkoutVerified = false; }],
        ['wrong run provenance', x => { delete x.provenance.githubActions; }]
      ]) {
        const changed = structuredClone(raw); change(changed); json(f.captured.packagePath, changed);
        const old = process.env.CHECKOUT_REHEARSAL, cwd = process.cwd(); process.env.CHECKOUT_REHEARSAL = 'isolated-fixture-only'; process.chdir(f.site);
        let rejection; try { rejection = await prepareCheckoutHandoff({ profile, siteSourceRoot: f.site, output: path.join(tmp, 'rejected-' + label.replace(/\s/g, '-')), capturePackage: f.captured.packagePath }); } finally { process.chdir(cwd); if (old === undefined) delete process.env.CHECKOUT_REHEARSAL; else process.env.CHECKOUT_REHEARSAL = old; }
        assert.equal(rejection.status, 'owner_pending', label); assert.equal(rejection.captureValidated, undefined, label); assert.equal(rejection.publicationAuthorized, false);
      }
      json(f.captured.packagePath, raw);
      const png = path.join(path.dirname(packageAbsolute), original.original_screenshot.path); fs.appendFileSync(png, 'tamper');
      assert.notEqual(runSite(f.site, 'validate-checkout-evidence.mjs', f.env, [f.packagePath], false).status, 0, 'tampered original');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  test(profile + ': isolated exact validator -> owner acceptance -> artifact -> publisher -> sanitizer -> HTTP readback', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'checkout-e2e-' + profile + '-'));
    try {
      const f = await preparedFixture(tmp, profile);
      assert.notEqual(runSite(f.site, 'accept-checkout-evidence.mjs', { ...f.env, OWNER_CONFIRMED: 'false' }, [], false).status, 0, 'owner gate must reject');
      assert.notEqual(runSite(f.site, 'accept-checkout-evidence.mjs', { ...f.env, GITHUB_ACTOR: 'unapproved-fixture-actor' }, [], false).status, 0, 'actor gate must reject');
      runSite(f.site, 'accept-checkout-evidence.mjs', f.env);
      runSite(f.site, 'verify-checkout-acceptance.mjs', f.env);
      const artifactReceipt = 'operations/fixture-downloaded-acceptance.json'; fs.copyFileSync(path.join(f.site, f.env.ACCEPTANCE_RECEIPT), path.join(f.site, artifactReceipt));
      runSite(f.site, 'verify-acceptance-artifact.mjs', f.env, [f.env.ACCEPTANCE_RECEIPT, artifactReceipt, profile, f.packagePath]);
      const old = process.env.CHECKOUT_REHEARSAL; process.env.CHECKOUT_REHEARSAL = 'isolated-fixture-only';
      const bound = checkCheckoutAcceptanceHandoff({ profile, siteSourceRoot: f.site, packagePath: f.packagePath, acceptanceReceipt: f.env.ACCEPTANCE_RECEIPT, artifactReceipt, privateCaptureRoot: f.handoff.privateCaptureRoot });
      if (old === undefined) delete process.env.CHECKOUT_REHEARSAL; else process.env.CHECKOUT_REHEARSAL = old;
      assert.equal(bound.localAcceptanceBindingPassed, true, bound.reason); assert.equal(bound.publicationAuthorized, false);
      const altered = JSON.parse(fs.readFileSync(path.join(f.site, artifactReceipt))); altered.event_key += '-borrowed'; json(path.join(f.site, artifactReceipt), altered);
      assert.notEqual(runSite(f.site, 'verify-acceptance-artifact.mjs', f.env, [f.env.ACCEPTANCE_RECEIPT, artifactReceipt, profile, f.packagePath], false).status, 0, 'borrowed artifact rejection');
      runSite(f.site, 'owner-checkout-publish.mjs', f.env);
      const expected = JSON.parse(fs.readFileSync(path.join(f.site, 'public/api/current-record.json')));
      assert.equal(expected.method, 'Verified at checkout'); assert.equal(expected.run_type, 'automated'); assert.equal(expected.observed_timezone, 'America/Vancouver');
      assert.equal(expected.browser_route, 'GitHub Actions isolated anonymous Playwright context'); assert.equal(expected.quantity, f.pkg.quantity);
      const summary = fs.readFileSync(path.join(f.site, 'public', expected.record_url, 'index.html'), 'utf8');
      assert.match(summary, /Vancouver \(UTC−07:00\)/); assert.doesNotMatch(summary, /\bEST\b|\bEDT\b|Toronto/);
      runSite(f.site, 'sanitize-automated-checkout-tree.mjs', f.env, ['public', '.pages-deploy']);
      const deployment = path.join(f.site, '.pages-deploy');
      assert.equal(fs.existsSync(path.join(deployment, f.packagePath.replace(/^public\//, ''))), false, 'new capture receipt must not be public');
      assert.equal(fs.existsSync(path.join(deployment, f.officialPath.replace(/^public\//, ''))), false, 'new validator operational receipt must not be public');
      assert.equal(fs.existsSync(path.join(deployment, expected.record_url.slice(1), 'audit.json')), false, 'schema2 audit must not be public');
      assert.ok(!fs.readFileSync(path.join(deployment, expected.source_excerpt_url), 'utf8').includes('PRIVATE_FIXTURE_TOKEN'));
      assert.equal(sha256(fs.readFileSync(path.join(deployment, expected.evidence_url))), f.captured.raw.evidence.sha256, 'original PNG untransformed');
      const readback = await localhostReadback(deployment, expected);
      receipts.push({ profile, fixtureOnly: true, merchantVerification: false, actualSiteValidator: true, actualAcceptanceScript: true, actualArtifactGate: true, actualOwnerPublisher: true, actualProjectionAndSanitizer: true, originalPngPreserved: true, ownerGatesRejectedNegativeCases: true, ...readback });
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });

  test(profile + ': automated source independently rechecks exact API run and artifact; untrusted gates fail', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'automated-source-' + profile + '-'));
    try {
      const f = await preparedFixture(tmp, profile);
      const env = { ...f.env, GITHUB_EVENT_NAME: 'schedule', ACCEPTANCE_WORKFLOW_NAME: 'Automated checkout acceptance (nonpublishing)', ACCEPTANCE_ARTIFACT_NAME: 'automated-checkout-acceptance' };
      runSite(f.site, 'accept-checkout-evidence.mjs', env);
      const zip = buildArtifact(f.site, path.join(tmp, 'exact-artifact.zip'), [env.ACCEPTANCE_RECEIPT, f.packagePath, f.officialPath, path.dirname(f.packagePath) + '/' + f.pkg.original_screenshot.path, path.dirname(f.packagePath) + '/' + f.pkg.source_excerpt.path]);
      const api = apiFixture(profile), mockBin = mockGh(tmp, { ...api, artifactZip: zip });
      const automatedEnv = { ...env, AUTOMATED_CHECKOUT_SOURCE: 'true', AUTOMATED_SOURCE_RUN_ID: '123456789', GITHUB_ACTOR: 'github-actions[bot]', OWNER_CONFIRMED: 'false', GH_TOKEN: 'ISOLATED_FIXTURE_TOKEN_NO_NETWORK', PATH: mockBin + path.delimiter + process.env.PATH };
      const verified = runSite(f.site, 'verify-automated-source.mjs', automatedEnv);
      assert.equal(JSON.parse(verified.stdout).status, 'authenticated_automated_source_verified');
      const calls = fs.readFileSync(path.join(mockBin, 'api-calls.txt'), 'utf8'); assert.ok(calls.includes('/actions/runs/123456789') && calls.includes('/actions/artifacts/987654321/zip'));
      for (const [label, mutate] of [
        ['failed source', x => { x.conclusion = 'failure'; }], ['wrong path', x => { x.path = '.github/workflows/not-acceptance.yml'; }], ['wrong owner', x => { x.actor.login = 'fixture-unapproved'; }], ['wrong triggering actor', x => { x.triggering_actor.login = 'fixture-unapproved'; }], ['wrong repo', x => { x.repository.full_name = SITE_DESTINATIONS[profile === 'vip10' ? 'growth10' : 'vip10'].repository; }], ['wrong branch', x => { x.head_branch = 'fixture-branch'; }], ['wrong revision', x => { x.head_sha = 'a'.repeat(40); }]
      ]) {
        const bad = structuredClone(api.run); mutate(bad); json(path.join(mockBin, 'run.json'), bad);
        assert.notEqual(runSite(f.site, 'verify-automated-source.mjs', automatedEnv, [], false).status, 0, label);
      }
      json(path.join(mockBin, 'run.json'), api.run);
      assert.notEqual(runSite(f.site, 'verify-automated-source.mjs', { ...automatedEnv, AUTOMATED_SOURCE_RUN_ID: '999999999' }, [], false).status, 0, 'unrelated triggering run');
      assert.notEqual(runSite(f.site, 'verify-automated-source.mjs', { ...automatedEnv, GITHUB_SHA: 'a'.repeat(40), FIXTURE_UNRELATED_SHA: 'true' }, [], false).status, 0, 'unrelated current SHA');
      assert.equal(runSite(f.site, 'verify-automated-source.mjs', { ...automatedEnv, GITHUB_SHA: 'b'.repeat(40) }).status, 0, 'benign newer main ancestor accepted');
      const expired = structuredClone(api.artifacts); expired.artifacts[0].expired = true; json(path.join(mockBin, 'artifacts.json'), expired);
      assert.notEqual(runSite(f.site, 'verify-automated-source.mjs', automatedEnv, [], false).status, 0, 'expired artifact');
      json(path.join(mockBin, 'artifacts.json'), api.artifacts);
      const originalPackage = fs.readFileSync(path.join(f.site, f.packagePath)); fs.appendFileSync(path.join(f.site, f.packagePath), ' ');
      assert.notEqual(runSite(f.site, 'verify-automated-source.mjs', automatedEnv, [], false).status, 0, 'exact package hash rejection'); fs.writeFileSync(path.join(f.site, f.packagePath), originalPackage);
      assert.notEqual(runSite(f.site, 'verify-automated-source.mjs', { ...automatedEnv, GH_TOKEN: '', GITHUB_TOKEN: '' }, [], false).status, 0, 'missing authenticated token');
      runSite(f.site, 'owner-checkout-publish.mjs', automatedEnv);
      const expected = JSON.parse(fs.readFileSync(path.join(f.site, 'public/api/current-record.json')));
      const audit = JSON.parse(fs.readFileSync(path.join(f.site, 'public', expected.record_url, 'audit.json')));
      assert.equal(audit.owner, 'harrysandhar01-web'); assert.equal(audit.automatedSource.sourceRunId, '123456789');
      const recordBytes = fs.readFileSync(path.join(f.site, 'public/api/current-record.json'));
      const evidencePath = path.join(f.site, 'public', expected.evidence_url);
      const evidenceBytes = fs.readFileSync(evidencePath), evidenceMtime = fs.statSync(evidencePath).mtimeMs;
      // Run the actual source verifier and publisher again against the committed event.
      // Fixtures remain tests; no genuine merchant, GitHub or production acceptance is claimed.
      runSite(f.site, 'verify-automated-source.mjs', automatedEnv);
      const reused = runSite(f.site, 'owner-checkout-publish.mjs', automatedEnv);
      assert.match(reused.stdout, /existing_accepted_record_reused/);
      assert.deepEqual(fs.readFileSync(path.join(f.site, 'public/api/current-record.json')), recordBytes);
      assert.deepEqual(fs.readFileSync(evidencePath), evidenceBytes);
      assert.equal(fs.statSync(evidencePath).mtimeMs, evidenceMtime);
      runSite(f.site, 'sanitize-automated-checkout-tree.mjs', automatedEnv, ['public', '.pages-deploy']);
      receipts.push({ profile, fixtureOnly: true, merchantVerification: false, sourceAPI: 'isolated mock gh, no GitHub operations', independentlyRecheckedRunAndArtifact: true, exactSourceActorRequired: true, exactArtifactBytesRequired: true, actualPublisherWithAutomatedGate: true, productionPublicationConfirmed: false });
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
}

test.after(() => {
  if (process.env.CHECKOUT_REHEARSAL_RECEIPT) json(path.resolve(process.env.CHECKOUT_REHEARSAL_RECEIPT), { schemaVersion: 2, status: profiles.length ? 'isolated_fixture_rehearsal_only' : 'site_source_rehearsal_not_run', fullSiteRehearsalPerformed: profiles.length > 0, generatedAt: new Date().toISOString(), sourceRoots: SOURCE_ROOTS, fixturesInPublicAcceptedRecords: false, merchantContacts: false, orders: false, payments: false, personalInformation: false, githubOperations: false, commits: false, pushes: false, productionPublicationConfirmed: false, results: receipts });
});
