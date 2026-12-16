import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { recoverOriginalCaptureSource } from '../scripts/recover-original-capture-source.mjs';

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); };
const read = file => JSON.parse(fs.readFileSync(file));
const sourceSha = 'a'.repeat(40), currentSha = 'b'.repeat(40);
const workflow = '.github/workflows/automated-checkout-accept.yml';
const name = 'Automated checkout acceptance (nonpublishing)';
const script = fileURLToPath(new URL('../scripts/recover-original-capture-source.mjs', import.meta.url));

function fixture(t, profile = 'growth10') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'original-source-recovery-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dateKey = '2026-12-16', observedAt = '2026-12-16T19:00:00.000Z';
  const repository = `harrysandhar01-web/growth-guys-${profile}-static`;
  const directory = path.join(root, 'state', profile, dateKey), evidenceRoot = path.join(directory, 'evidence');
  const packagePath = path.join(evidenceRoot, 'checkout-package.json'), ledgerPath = path.join(directory, 'attempt-ledger.json');
  const currentPath = path.join(root, 'site/public/api/current-record.json');
  const env = { RUNNER_PROFILE: profile, SITE_PROFILE: profile, RUNNER_STATE_DIR: path.join(root, 'state'),
    RUNNER_DATE: dateKey, RUNNER_OUTPUT: path.join(root, 'private-output'), SITE_SOURCE_ROOT: path.join(root, 'site'),
    GITHUB_OUTPUT: path.join(root, 'github-output'), GITHUB_REPOSITORY: repository, GITHUB_RUN_ID: '222',
    GITHUB_SHA: currentSha, GH_TOKEN: 'offline-test-token' };
  const facts = { scope: 'checkout', complete: true, requiredMissing: [], visibleText: { product: 'Original item × 1', codeDiscount: `Coupon: ${profile.toUpperCase()} -$6.00`, subtotal: '$60.00', total: '$54.00' } };
  const image = Buffer.alloc(1200); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(image);
  image.write('IHDR', 12); image.writeUInt32BE(40, 16); image.writeUInt32BE(30, 20);
  const html = Buffer.from('<html><body>Original visible checkout: coupon applied; no challenge.</body></html>');
  const observation = { profileId: profile, code: profile.toUpperCase(), observedAt, observationType: 'checkout', checkoutVerified: true,
    finalUrl: 'https://growthguys.com/checkout/', visibleFacts: facts };
  fs.mkdirSync(evidenceRoot, { recursive: true });
  fs.writeFileSync(path.join(evidenceRoot, 'checkout-1.png'), image);
  fs.writeFileSync(path.join(evidenceRoot, 'checkout.html'), html);
  write(path.join(evidenceRoot, 'observation.json'), observation);
  const pkg = { schemaVersion: 2, profileId: profile, code: profile.toUpperCase(), dateKey, observedAt,
    observationType: 'checkout', checkoutVerified: true, handoffEligible: true, fixture: false,
    checkoutUrl: 'https://growthguys.com/checkout/', finalUrl: 'https://growthguys.com/checkout/', visibleFacts: facts,
    evidence: { kind: 'original-screenshot', path: 'checkout-1.png', sha256: hash(image), capturedAt: observedAt, transformed: false },
    sourceHtml: { path: 'checkout.html', sha256: hash(html), capturedAt: '2026-12-16T19:00:00.500Z' },
    structuredObservation: { path: 'observation.json', sha256: hash(fs.readFileSync(path.join(evidenceRoot, 'observation.json'))) },
    scope: { reached_checkout_payment_screen: true, personal_details_entered: false, contact_details_entered: false,
      identity_entered: false, address_entered: false, payment_details_entered: false, order_submitted: false, payment_submitted: false },
    provenance: { source: 'browser-runner', observationContext: 'GitHub Actions isolated anonymous Playwright context', fixture: false,
      anonymous: true, isolatedContext: true, githubActions: true, repository, workflow, runId: '111', runAttempt: '1', sourceRevision: sourceSha },
    publication: { state: 'handoff_required', accepted: false, publicationEligible: false } };
  const ledger = { schemaVersion: 2, profile, dateKey, stage: 'handoff_ready', terminal: false, attempts: [{ attempt: 1, stage: 'handoff_ready' }],
    observedAt, packageSha256: '', captureAttempts: 1 };
  const run = { id: 111, repository: { full_name: repository }, head_repository: { full_name: repository }, path: workflow, name,
    actor: { login: 'harrysandhar01-web' }, triggering_actor: { login: 'harrysandhar01-web' }, head_branch: 'main',
    head_sha: sourceSha, status: 'completed', conclusion: 'failure', event: 'schedule' };
  const artifact = (name, id = 11, expired = false) => ({ id, name, expired, size_in_bytes: 1234,
    workflow_run: { id: 111, head_sha: sourceSha, head_branch: 'main' } });
  let artifacts = [artifact(`checkout-state-${profile}-111`)];
  const calls = [];
  const endpoint = `repos/${repository}/actions/runs/111`;
  const publicationEndpoint = `repos/${repository}/actions/workflows/automated-checkout-publish.yml/dispatches`;
  const api = async (request, options) => {
    calls.push({ endpoint: request, ...options });
    if (request === endpoint && options.method === 'GET') return structuredClone(run);
    if (request.startsWith(endpoint + '/artifacts?') && options.method === 'GET') {
      const page = Number(new URL('https://unused.invalid/' + request).searchParams.get('page'));
      return { total_count: artifacts.length, artifacts: structuredClone(artifacts.slice((page - 1) * 100, page * 100)) };
    }
    if (request === endpoint + '/rerun' && options.method === 'POST') return null;
    if (request === publicationEndpoint && options.method === 'POST') {
      assert.deepEqual(options.body, { ref: 'main', inputs: { source_run_id: '111' } });
      return null;
    }
    throw Error('unexpected_offline_API_call');
  };
  const save = () => { write(packagePath, pkg); ledger.packageSha256 = hash(fs.readFileSync(packagePath)); write(ledgerPath, ledger); };
  save();
  write(currentPath, { code: profile.toUpperCase(), status: 'Verified at checkout', record_reference: 'original-previous', observed_at: '2026-12-16T18:00:00.000Z' });
  const originals = () => Object.fromEntries(fs.readdirSync(evidenceRoot).map(file => [file, fs.readFileSync(path.join(evidenceRoot, file)).toString('base64')]));
  return { root, env, pkg, ledger, run, calls, endpoint, publicationEndpoint, api, artifact, save, originals, evidenceRoot, packagePath, ledgerPath,
    currentPath, setArtifacts: rows => { artifacts = rows; }, receipt: () => read(path.join(env.RUNNER_OUTPUT, 'original-source-recovery-receipt.json')) };
}

for (const profile of ['vip10', 'growth10']) test(`${profile}: POST reruns only the authenticated original ID/SHA and preserves every original byte`, async t => {
  const f = fixture(t, profile), before = f.originals(), originalLedger = read(f.ledgerPath);
  const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  assert.equal(result.status, 'original_source_rerun_dispatched');
  assert.equal(result.recovery_dispatched, true); assert.equal(result.recovery_skip_capture, true);
  assert.equal(result.original_source_run_id, '111'); assert.equal(result.original_source_revision, sourceSha);
  assert.deepEqual(f.calls, [{ endpoint: f.endpoint, method: 'GET' },
    { endpoint: f.endpoint + '/artifacts?per_page=100&page=1', method: 'GET' }, { endpoint: f.endpoint + '/rerun', method: 'POST' }]);
  assert.deepEqual(f.originals(), before);
  assert.deepEqual(read(f.ledgerPath).attempts, originalLedger.attempts);
  assert.equal(read(f.ledgerPath).stage, 'handoff_ready');
  const recovery = read(f.ledgerPath).originalSourceRecovery;
  assert.equal(recovery.dispatchCount, 1); assert.equal(recovery.sourceRunId, '111'); assert.equal(recovery.dispatchStatus, 'dispatched');
  assert.equal(recovery.packageSha256, originalLedger.packageSha256); assert.equal(recovery.observedAt, originalLedger.observedAt);
  assert.ok(Number.isFinite(Date.parse(recovery.dispatchRequestedAt)));
  assert.equal(f.receipt().provenanceRewritten, false); assert.equal(f.receipt().publicationPerformed, false);
  assert.match(fs.readFileSync(f.env.GITHUB_OUTPUT, 'utf8'), /recovery_dispatched=true\noriginal_source_run_id=111\n/);
  assert.equal(fs.existsSync(path.join(f.env.RUNNER_OUTPUT, 'checkout-package.json')), false);
});

test('no ledger, no handoff, and accepted terminal ledger emit false without API', async t => {
  const f = fixture(t);
  fs.rmSync(f.ledgerPath);
  assert.equal((await recoverOriginalCaptureSource(f.env, { api: f.api })).status, 'no_handoff_ready');
  for (const stage of ['ready', 'terminal', 'accepted']) {
    f.ledger.stage = stage; f.save();
    const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
    assert.equal(result.recovery_dispatched, false); assert.equal(result.exitCode, 0);
  }
  assert.equal(f.calls.length, 0);
});

test('original run natural context bypasses recovery even after prior dispatch; no token/API/record needed', async t => {
  const f = fixture(t);
  await recoverOriginalCaptureSource(f.env, { api: f.api });
  f.calls.length = 0; fs.rmSync(f.currentPath);
  const before = fs.readFileSync(f.ledgerPath);
  const result = await recoverOriginalCaptureSource({ ...f.env, GITHUB_RUN_ID: '111', GITHUB_SHA: sourceSha, GH_TOKEN: '' }, { api: f.api });
  assert.equal(result.status, 'original_run_context_proceed'); assert.equal(result.recovery_dispatched, false);
  assert.equal(result.recovery_skip_capture, false); assert.equal(f.calls.length, 0);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});

test('same source ID cannot bypass with a different natural SHA', async t => {
  const f = fixture(t);
  const result = await recoverOriginalCaptureSource({ ...f.env, GITHUB_RUN_ID: '111' }, { api: f.api });
  assert.equal(result.exitCode, 1); assert.equal(result.reason, 'same_run_source_revision_mismatch'); assert.equal(f.calls.length, 0);
});

for (const time of ['2026-12-16T19:00:00.000Z', '2026-12-17T19:00:00.000Z']) test(`current local accepted record at ${time} supersedes without API or modifying public/state`, async t => {
  const f = fixture(t); const record = read(f.currentPath); record.observed_at = time; write(f.currentPath, record);
  const currentBefore = fs.readFileSync(f.currentPath), ledgerBefore = fs.readFileSync(f.ledgerPath);
  const result = await recoverOriginalCaptureSource({ ...f.env, GH_TOKEN: '' }, { api: f.api });
  assert.equal(result.status, 'original_capture_superseded_nonpublishing'); assert.equal(result.recovery_dispatched, false);
  assert.equal(result.recovery_skip_capture, true); assert.equal(f.calls.length, 0);
  assert.deepEqual(fs.readFileSync(f.currentPath), currentBefore); assert.deepEqual(fs.readFileSync(f.ledgerPath), ledgerBefore);
});

for (const profile of ['vip10', 'growth10']) test(`${profile}: successful original acceptance dispatches only own publisher on main, never recaptures or claims publication`, async t => {
  const f = fixture(t, profile); f.run.conclusion = 'success';
  f.setArtifacts([f.artifact('automated-checkout-acceptance'), f.artifact(`checkout-state-${profile}-111`, 12)]);
  const before = f.originals(), ledgerBefore = read(f.ledgerPath), currentBefore = fs.readFileSync(f.currentPath);
  const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  assert.equal(result.status, 'original_publication_recovery_dispatched');
  assert.equal(result.original_source_acceptance_available, true); assert.equal(result.original_source_run_id, '111');
  assert.equal(result.original_source_revision, sourceSha); assert.equal(result.publication_recovery_dispatched, true);
  assert.equal(result.recovery_dispatched, false); assert.equal(result.recovery_skip_capture, true);
  assert.equal(result.originalAcceptanceArtifactId, 11); assert.equal(result.originalStateArtifactId, 12);
  assert.equal(result.publicationRequested, true); assert.equal(result.publicationPerformed, false);
  assert.equal(result.acceptancePerformed, false); assert.equal(result.merchantContacted, false); assert.equal(result.provenanceRewritten, false);
  assert.deepEqual(f.calls, [{ endpoint: f.endpoint, method: 'GET' },
    { endpoint: f.endpoint + '/artifacts?per_page=100&page=1', method: 'GET' },
    { endpoint: f.publicationEndpoint, method: 'POST', body: { ref: 'main', inputs: { source_run_id: '111' } } }]);
  const ledger = read(f.ledgerPath), recovery = ledger.originalPublicationRecovery;
  assert.deepEqual({ ...ledger, originalPublicationRecovery: undefined }, { ...ledgerBefore, originalPublicationRecovery: undefined });
  assert.equal(recovery.sourceRunId, '111'); assert.equal(recovery.sourceRevision, sourceSha);
  assert.equal(recovery.packageSha256, ledgerBefore.packageSha256); assert.equal(recovery.observedAt, ledgerBefore.observedAt);
  assert.equal(recovery.repository, f.env.GITHUB_REPOSITORY); assert.equal(recovery.workflow, 'automated-checkout-publish.yml');
  assert.equal(recovery.ref, 'main'); assert.equal(recovery.dispatchCount, 1); assert.equal(recovery.dispatchStatus, 'dispatched');
  assert.equal(recovery.originalAcceptanceArtifactId, 11); assert.equal(recovery.requestingRunId, '222');
  assert.ok(Number.isFinite(Date.parse(recovery.dispatchRequestedAt))); assert.ok(Number.isFinite(Date.parse(recovery.dispatchedAt)));
  assert.deepEqual(f.originals(), before); assert.deepEqual(fs.readFileSync(f.currentPath), currentBefore);
  assert.equal(fs.existsSync(path.join(f.env.RUNNER_OUTPUT, 'checkout-package.json')), false);
  assert.match(fs.readFileSync(f.env.GITHUB_OUTPUT, 'utf8'), /publication_recovery_dispatched=true\nrecovery_skip_capture=true\n/);
  assert.match(result.note, /independently reverify the full original acceptance artifact and receipt/);
});

test('missing original state artifact after retention/failure does not fabricate it or block authenticated source rerun', async t => {
  const f = fixture(t); f.setArtifacts([]);
  const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
  assert.equal(result.recovery_dispatched, true); assert.equal(result.originalStateArtifactId, null);
});

test('complete paginated inventory finds acceptance on page two and dispatches publisher instead of rerunning', async t => {
  const f = fixture(t); f.run.conclusion = 'success';
  f.setArtifacts([...Array.from({ length: 100 }, (_, i) => f.artifact('unrelated-' + i, i + 1)), f.artifact('automated-checkout-acceptance', 101)]);
  const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
  assert.equal(result.original_source_acceptance_available, true); assert.equal(result.publication_recovery_dispatched, true);
  assert.equal(result.originalStateArtifactId, null); assert.equal(f.calls.length, 4);
  assert.match(f.calls[2].endpoint, /page=2$/); assert.equal(f.calls[3].endpoint, f.publicationEndpoint);
});

test('one persisted dispatch across restored state and another output/current run, with reservation preceding POST', async t => {
  const f = fixture(t);
  const api = async (endpoint, options) => {
    if (options.method === 'POST') {
      const prior = read(f.ledgerPath).originalSourceRecovery;
      assert.equal(prior.dispatchCount, 1); assert.equal(prior.dispatchStatus, 'reserved'); assert.equal(prior.sourceRunId, '111');
    }
    return f.api(endpoint, options);
  };
  await recoverOriginalCaptureSource(f.env, { api });
  const before = fs.readFileSync(f.ledgerPath);
  const result = await recoverOriginalCaptureSource({ ...f.env, GITHUB_RUN_ID: '333', RUNNER_OUTPUT: path.join(f.root, 'new-private-output') }, { api });
  assert.equal(result.status, 'original_source_recovery_already_requested'); assert.equal(result.recovery_dispatched, false);
  assert.equal(result.recovery_skip_capture, true); assert.equal(f.calls.filter(call => call.method === 'POST').length, 1);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});

test('ambiguous POST failure consumes sole request and never leaks token/API error or retries', async t => {
  const f = fixture(t); let posts = 0;
  const api = async (endpoint, options) => { if (options.method === 'POST') { posts++; throw Error(f.env.GH_TOKEN); } return f.api(endpoint, options); };
  const first = await recoverOriginalCaptureSource(f.env, { api });
  assert.equal(first.exitCode, 1); assert.equal(first.status, 'original_source_rerun_request_failed_or_uncertain');
  assert.equal(first.recovery_dispatched, false); assert.equal(first.recovery_skip_capture, true);
  assert.equal(read(f.ledgerPath).originalSourceRecovery.dispatchStatus, 'failed_or_uncertain_no_retry');
  const second = await recoverOriginalCaptureSource(f.env, { api });
  assert.equal(second.status, 'original_source_recovery_already_requested'); assert.equal(posts, 1);
  assert.ok(!JSON.stringify(f.receipt()).includes(f.env.GH_TOKEN));
});

function publicationSource(f) {
  f.run.conclusion = 'success';
  f.setArtifacts([f.artifact('automated-checkout-acceptance')]);
}
function publicationReservation(f, dispatchStatus = 'reserved') {
  return { schemaVersion: 1, sourceRunId: '111', sourceRevision: sourceSha,
    packageSha256: f.ledger.packageSha256, observedAt: f.ledger.observedAt,
    repository: f.env.GITHUB_REPOSITORY, workflow: 'automated-checkout-publish.yml', ref: 'main',
    originalAcceptanceArtifactId: 11, dispatchCount: 1, dispatchRequestedAt: '2026-12-16T19:01:00.000Z',
    requestingRunId: '221', dispatchStatus };
}

test('publication reservation is persisted BEFORE POST and consumed across restored state and current runs', async t => {
  const f = fixture(t); publicationSource(f);
  const api = async (endpoint, options) => {
    if (options.method === 'POST') {
      const prior = read(f.ledgerPath).originalPublicationRecovery;
      assert.equal(prior.dispatchCount, 1); assert.equal(prior.dispatchStatus, 'reserved');
      assert.equal(prior.sourceRunId, '111'); assert.equal(prior.sourceRevision, sourceSha);
      assert.equal(prior.packageSha256, f.ledger.packageSha256); assert.equal(prior.observedAt, f.pkg.observedAt);
      assert.ok(fs.existsSync(path.join(path.dirname(f.ledgerPath), '.runner-lock')));
    }
    return f.api(endpoint, options);
  };
  assert.equal((await recoverOriginalCaptureSource(f.env, { api })).publication_recovery_dispatched, true);
  const before = fs.readFileSync(f.ledgerPath), originals = f.originals();
  const result = await recoverOriginalCaptureSource({ ...f.env, GITHUB_RUN_ID: '333', RUNNER_OUTPUT: path.join(f.root, 'new-output') }, { api });
  assert.equal(result.status, 'original_publication_recovery_already_requested');
  assert.equal(result.dispatchStatus, 'dispatched'); assert.equal(result.publicationRequested, true);
  assert.equal(result.publication_recovery_dispatched, false); assert.equal(result.recovery_dispatched, false);
  assert.equal(result.recovery_skip_capture, true); assert.equal(result.publicationPerformed, false);
  assert.equal(f.calls.filter(call => call.method === 'POST').length, 1);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before); assert.deepEqual(f.originals(), originals);
});

for (const acceptedByAPI of [false, true]) test(`publication POST failure (API may have accepted: ${acceptedByAPI}) never retries or claims publication`, async t => {
  const f = fixture(t); publicationSource(f); const originals = f.originals(); let posts = 0;
  const api = async (endpoint, options) => {
    if (options.method === 'POST') {
      posts++; assert.equal(read(f.ledgerPath).originalPublicationRecovery.dispatchStatus, 'reserved');
      if (acceptedByAPI) await f.api(endpoint, options);
      throw Error(f.env.GH_TOKEN);
    }
    return f.api(endpoint, options);
  };
  const first = await recoverOriginalCaptureSource(f.env, { api });
  assert.equal(first.exitCode, 1); assert.equal(first.status, 'original_publication_recovery_request_failed_or_uncertain');
  assert.equal(first.publication_recovery_dispatched, false); assert.equal(first.publicationPerformed, false);
  assert.equal(first.original_source_acceptance_available, true); assert.equal(first.recovery_skip_capture, true);
  assert.equal(read(f.ledgerPath).originalPublicationRecovery.dispatchStatus, 'failed_or_uncertain_no_retry');
  const before = fs.readFileSync(f.ledgerPath);
  const second = await recoverOriginalCaptureSource({ ...f.env, GITHUB_RUN_ID: '333' }, { api });
  assert.equal(second.status, 'original_publication_recovery_already_requested'); assert.equal(posts, 1);
  assert.equal(second.dispatchStatus, 'failed_or_uncertain_no_retry'); assert.equal(second.publicationPerformed, false);
  assert.deepEqual(fs.readFileSync(f.ledgerPath), before); assert.deepEqual(f.originals(), originals);
  assert.ok(!JSON.stringify(first).includes(f.env.GH_TOKEN)); assert.ok(!JSON.stringify(f.receipt()).includes(f.env.GH_TOKEN));
});

for (const status of ['reserved', 'dispatched', 'failed_or_uncertain_no_retry']) test(`persisted ${status} publication reservation never re-POSTs, even if acceptance is no longer inventoried`, async t => {
  const f = fixture(t); f.ledger.originalPublicationRecovery = publicationReservation(f, status); write(f.ledgerPath, f.ledger);
  const before = fs.readFileSync(f.ledgerPath);
  for (const available of [true, false]) {
    if (available) publicationSource(f); else f.setArtifacts([]);
    const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
    assert.equal(result.status, 'original_publication_recovery_already_requested'); assert.equal(result.dispatchStatus, status);
    assert.equal(result.publication_recovery_dispatched, false); assert.equal(result.recovery_dispatched, false);
    assert.equal(result.recovery_skip_capture, true); assert.equal(result.publicationPerformed, false);
  }
  assert.ok(f.calls.every(call => call.method === 'GET')); assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});

test('completed original acceptance after the sole source rerun may dispatch publication once without rewriting the rerun reservation', async t => {
  const f = fixture(t);
  assert.equal((await recoverOriginalCaptureSource(f.env, { api: f.api })).recovery_dispatched, true);
  const sourceRecovery = read(f.ledgerPath).originalSourceRecovery, originals = f.originals();
  publicationSource(f);
  const result = await recoverOriginalCaptureSource({ ...f.env, GITHUB_RUN_ID: '333' }, { api: f.api });
  assert.equal(result.publication_recovery_dispatched, true); assert.equal(result.recovery_dispatched, false);
  assert.deepEqual(read(f.ledgerPath).originalSourceRecovery, sourceRecovery); assert.deepEqual(f.originals(), originals);
  assert.deepEqual(f.calls.filter(call => call.method === 'POST').map(call => call.endpoint), [f.endpoint + '/rerun', f.publicationEndpoint]);
  const again = await recoverOriginalCaptureSource({ ...f.env, GITHUB_RUN_ID: '444' }, { api: f.api });
  assert.equal(again.status, 'original_publication_recovery_already_requested');
  assert.equal(f.calls.filter(call => call.method === 'POST').length, 2);
});

for (const duringAPI of [false, true]) test(`successful original acceptance remains superseded without publication POST (current advances during API: ${duringAPI})`, async t => {
  const f = fixture(t); publicationSource(f); const before = fs.readFileSync(f.ledgerPath), originals = f.originals();
  const advanceCurrent = () => { const current = read(f.currentPath); current.observed_at = f.pkg.observedAt; write(f.currentPath, current); };
  if (!duringAPI) advanceCurrent();
  const api = async (endpoint, options) => {
    const response = await f.api(endpoint, options);
    if (endpoint.includes('/artifacts?')) advanceCurrent();
    return response;
  };
  const result = await recoverOriginalCaptureSource(f.env, { api });
  assert.equal(result.status, 'original_capture_superseded_nonpublishing'); assert.equal(result.recovery_skip_capture, true);
  assert.equal(result.publication_recovery_dispatched, false); assert.equal(result.recovery_dispatched, false);
  assert.ok(f.calls.every(call => call.method === 'GET')); assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
  assert.deepEqual(f.originals(), originals);
});

const publicationBindingNegatives = {
  schemaVersion: 2, sourceRunId: '999', sourceRevision: currentSha, packageSha256: 'c'.repeat(64),
  observedAt: '2026-12-16T19:00:01.000Z', repository: 'attacker/foreign', workflow: 'fake.yml', ref: 'other',
  dispatchCount: 2, dispatchRequestedAt: 'not-a-time', dispatchStatus: 'retry_allowed',
};
for (const [key, value] of Object.entries(publicationBindingNegatives)) test(`publication ledger ${key} mismatch rejects without overwriting or POST`, async t => {
  const f = fixture(t); publicationSource(f);
  f.ledger.originalPublicationRecovery = { ...publicationReservation(f), [key]: value }; write(f.ledgerPath, f.ledger);
  const before = fs.readFileSync(f.ledgerPath), originals = f.originals();
  const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
  assert.equal(result.exitCode, 1); assert.equal(result.reason, 'durable_original_publication_recovery_binding_mismatch');
  assert.equal(result.publication_recovery_dispatched, false); assert.equal(result.recovery_dispatched, false);
  assert.ok(f.calls.every(call => call.method === 'GET')); assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
  assert.deepEqual(f.originals(), originals);
});

for (const reservation of [null, false, 0, '']) test(`present malformed publication reservation ${JSON.stringify(reservation)} cannot authorize dispatch`, async t => {
  const f = fixture(t); publicationSource(f); f.ledger.originalPublicationRecovery = reservation; write(f.ledgerPath, f.ledger);
  const before = fs.readFileSync(f.ledgerPath);
  const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
  assert.equal(result.exitCode, 1); assert.equal(result.reason, 'durable_original_publication_recovery_binding_mismatch');
  assert.ok(f.calls.every(call => call.method === 'GET')); assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});

const sourceNegatives = {
  'wrong source run ID': f => { f.run.id = 444; },
  'wrong source SHA': f => { f.run.head_sha = currentSha; },
  'wrong source repository': f => { f.run.repository.full_name = 'attacker/foreign'; },
  'fork head repository': f => { f.run.head_repository.full_name = 'attacker/foreign'; },
  'wrong workflow path': f => { f.run.path = '.github/workflows/independent-checkout-runner.yml'; },
  'wrong workflow name': f => { f.run.name = 'Automated checkout acceptance'; },
  'wrong actor': f => { f.run.actor.login = 'attacker'; },
  'wrong triggering actor': f => { f.run.triggering_actor.login = 'attacker'; },
  'non-main branch': f => { f.run.head_branch = 'recovery'; },
  'incomplete source': f => { f.run.status = 'in_progress'; },
  'PR source': f => { f.run.event = 'pull_request'; },
  'workflow_run source': f => { f.run.event = 'workflow_run'; },
  'wrong own repo env': f => { f.env.GITHUB_REPOSITORY = 'attacker/foreign'; },
  'wrong lane env': f => { f.env.SITE_PROFILE = 'vip10'; },
  'missing token': f => { f.env.GH_TOKEN = ''; },
  'wrong ledger lane': f => { f.ledger.profile = 'vip10'; f.save(); },
  'wrong ledger date': f => { f.ledger.dateKey = '2026-12-15'; f.save(); },
  'wrong package lane': f => { f.pkg.profileId = 'vip10'; f.save(); },
  'wrong package code': f => { f.pkg.code = 'VIP10'; f.save(); },
  'wrong package date': f => { f.pkg.dateKey = '2026-12-15'; f.save(); },
  'wrong local observed date': f => { f.pkg.observedAt = '2026-12-16T05:00:00.000Z'; f.ledger.observedAt = f.pkg.observedAt; f.save(); },
  'observedAt not exact ledger': f => { f.ledger.observedAt = '2026-12-16T19:00:01.000Z'; f.save(); },
  'noncanonical observedAt': f => { f.pkg.observedAt = '2026-12-16T19:00:00Z'; f.ledger.observedAt = f.pkg.observedAt; f.save(); },
  'future observedAt': f => { f.pkg.observedAt = '2099-12-16T19:00:00.000Z'; f.pkg.dateKey = '2099-12-16'; f.ledger.dateKey = '2099-12-16'; f.ledger.observedAt = f.pkg.observedAt; f.save(); },
  'fake fixture capture': f => { f.pkg.fixture = true; f.save(); },
  'fake fixture provenance': f => { f.pkg.provenance.fixture = true; f.save(); },
  'string false fixture': f => { f.pkg.fixture = 'false'; f.save(); },
  'localhost fixture context': f => { f.pkg.provenance.observationContext = 'LOCALHOST CONTROLLED MERCHANT FIXTURE — NOT PRODUCTION'; f.save(); },
  'non-GitHub context': f => { f.pkg.provenance.githubActions = false; f.save(); },
  'non-anonymous capture': f => { f.pkg.provenance.anonymous = false; f.save(); },
  'wrong package repository': f => { f.pkg.provenance.repository = 'attacker/foreign'; f.save(); },
  'wrong package workflow': f => { f.pkg.provenance.workflow = '.github/workflows/fake.yml'; f.save(); },
  'malformed run ID': f => { f.pkg.provenance.runId = '111\nrecovery_dispatched=true'; f.save(); },
  'malformed SHA': f => { f.pkg.provenance.sourceRevision = 'main'; f.save(); },
  'cart-only capture': f => { f.pkg.observationType = 'cart'; f.save(); },
  'unchecked capture': f => { f.pkg.checkoutVerified = false; f.save(); },
  'ineligible capture': f => { f.pkg.handoffEligible = false; f.save(); },
  'missing checkout facts': f => { f.pkg.visibleFacts.complete = false; f.save(); },
  'transformed screenshot': f => { f.pkg.evidence.transformed = true; f.save(); },
  'structured screenshot': f => { f.pkg.evidence.kind = 'structured-observation'; f.save(); },
  'evidence path escape': f => { f.pkg.evidence.path = '../outside.png'; f.save(); },
  'evidence path symlink': f => { const p = path.join(f.evidenceRoot, 'checkout-1.png'); fs.renameSync(p, p + '.original'); fs.symlinkSync(p + '.original', p); },
  'package byte changed': f => { fs.appendFileSync(f.packagePath, ' '); },
  'package SHA changed': f => { f.ledger.packageSha256 = 'c'.repeat(64); write(f.ledgerPath, f.ledger); },
  'screenshot hash changed': f => { fs.appendFileSync(path.join(f.evidenceRoot, 'checkout-1.png'), 'changed'); },
  'HTML hash changed': f => { fs.appendFileSync(path.join(f.evidenceRoot, 'checkout.html'), 'changed'); },
  'observation hash changed': f => { fs.appendFileSync(path.join(f.evidenceRoot, 'observation.json'), ' '); },
  'challenge flag': f => { f.pkg.challengeDetected = true; f.save(); },
  'ledger challenge': f => { f.ledger.lastFailure = 'merchant_security_or_access_challenge'; f.save(); },
  'challenge HTML with valid hash': f => { const p = path.join(f.evidenceRoot, 'checkout.html'); fs.writeFileSync(p, '<html>Just a moment... verify you are human cf-chl-</html>'); f.pkg.sourceHtml.sha256 = hash(fs.readFileSync(p)); f.save(); },
  'fixture HTML with valid hash': f => { const p = path.join(f.evidenceRoot, 'checkout.html'); fs.writeFileSync(p, '<html>LOCALHOST CONTROLLED MERCHANT FIXTURE — NOT PRODUCTION</html>'); f.pkg.sourceHtml.sha256 = hash(fs.readFileSync(p)); f.save(); },
  'observation mismatch valid hash': f => { const p = path.join(f.evidenceRoot, 'observation.json'); const o = read(p); o.observedAt = '2026-12-16T19:00:00.100Z'; write(p, o); f.pkg.structuredObservation.sha256 = hash(fs.readFileSync(p)); f.save(); },
  'HTML discontinuity': f => { f.pkg.sourceHtml.capturedAt = '2026-12-16T19:00:15.000Z'; f.save(); },
  'order submitted': f => { f.pkg.scope.order_submitted = true; f.save(); },
  'terminal challenge handoff': f => { f.ledger.terminal = true; f.save(); },
  'accepted capture claims': f => { f.pkg.publication.accepted = true; f.save(); },
  'wrong public current lane': f => { const current = read(f.currentPath); current.code = 'VIP10'; write(f.currentPath, current); },
  'invalid current timestamp': f => { const current = read(f.currentPath); current.observed_at = 'not-a-date'; write(f.currentPath, current); },
  'current not accepted': f => { const current = read(f.currentPath); current.status = 'pending'; write(f.currentPath, current); },
  'acceptance artifact from wrong run': f => { f.run.conclusion = 'success'; const a = f.artifact('automated-checkout-acceptance'); a.workflow_run.id = 333; f.setArtifacts([a]); },
  'acceptance artifact wrong SHA': f => { f.run.conclusion = 'success'; const a = f.artifact('automated-checkout-acceptance'); a.workflow_run.head_sha = currentSha; f.setArtifacts([a]); },
  'expired original acceptance': f => { f.run.conclusion = 'success'; f.setArtifacts([f.artifact('automated-checkout-acceptance', 11, true)]); },
  'acceptance on failed original run': f => { f.setArtifacts([f.artifact('automated-checkout-acceptance')]); },
  'duplicate acceptance artifacts': f => { f.run.conclusion = 'success'; f.setArtifacts([f.artifact('automated-checkout-acceptance'), f.artifact('automated-checkout-acceptance', 12)]); },
  'exact state artifact wrong original SHA': f => { const a = f.artifact('checkout-state-growth10-111'); a.workflow_run.head_sha = currentSha; f.setArtifacts([a]); },
  'duplicate state artifacts': f => { f.setArtifacts([f.artifact('checkout-state-growth10-111'), f.artifact('checkout-state-growth10-111', 12)]); },
  'persisted recovery wrong run': f => { f.ledger.originalSourceRecovery = { dispatchCount: 1, sourceRunId: '999', sourceRevision: sourceSha, packageSha256: f.ledger.packageSha256, observedAt: f.ledger.observedAt, dispatchRequestedAt: f.ledger.observedAt }; write(f.ledgerPath, f.ledger); },
};
for (const [label, mutate] of Object.entries(sourceNegatives)) test(`fail closed: ${label}, no POST/no byte rewrites`, async t => {
  const f = fixture(t); mutate(f); const before = f.originals();
  const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
  assert.equal(result.exitCode, 1, JSON.stringify(result)); assert.equal(result.recovery_dispatched, false);
  assert.ok(f.calls.every(call => call.method !== 'POST')); assert.deepEqual(f.originals(), before);
  assert.equal(fs.existsSync(path.join(path.dirname(f.ledgerPath), '.runner-lock')), false);
});

for (const label of ['wrong source run ID', 'wrong source SHA', 'wrong source repository', 'fork head repository',
  'wrong workflow path', 'wrong workflow name', 'wrong actor', 'wrong triggering actor', 'non-main branch',
  'PR source', 'workflow_run source', 'wrong package lane', 'package SHA changed', 'observedAt not exact ledger',
  'challenge flag', 'order submitted']) test(`publication source fail closed: ${label}`, async t => {
  const f = fixture(t); publicationSource(f); sourceNegatives[label](f);
  const before = fs.readFileSync(f.ledgerPath), originals = f.originals();
  const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
  assert.equal(result.exitCode, 1, JSON.stringify(result)); assert.equal(result.publication_recovery_dispatched, false);
  assert.ok(f.calls.every(call => call.method !== 'POST')); assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
  assert.deepEqual(f.originals(), originals);
});

test('incomplete inventory cannot imply absent acceptance or authorize POST', async t => {
  const f = fixture(t);
  const api = async (endpoint, options) => endpoint.includes('/artifacts?') ? { total_count: 101, artifacts: [] } : f.api(endpoint, options);
  const result = await recoverOriginalCaptureSource(f.env, { api });
  assert.equal(result.exitCode, 1); assert.equal(result.reason, 'complete_original_artifact_inventory_required');
  assert.equal(f.calls.filter(c => c.method === 'POST').length, 0);
});

test('state or package changed during authentication cannot cause a side effect', async t => {
  const f = fixture(t);
  const api = async (endpoint, options) => {
    const response = await f.api(endpoint, options);
    if (endpoint.includes('/artifacts?')) fs.appendFileSync(f.packagePath, ' ');
    return response;
  };
  const result = await recoverOriginalCaptureSource(f.env, { api });
  assert.equal(result.exitCode, 1); assert.equal(result.reason, 'original_state_changed_during_authentication');
  assert.ok(f.calls.every(call => call.method !== 'POST'));
});

test('newer local current record arriving during API reads supersedes the capture before rerun', async t => {
  const f = fixture(t), before = fs.readFileSync(f.ledgerPath);
  const api = async (endpoint, options) => {
    const response = await f.api(endpoint, options);
    if (endpoint.includes('/artifacts?')) {
      const current = read(f.currentPath); current.observed_at = '2026-12-16T20:00:00.000Z'; write(f.currentPath, current);
    }
    return response;
  };
  const result = await recoverOriginalCaptureSource(f.env, { api });
  assert.equal(result.status, 'original_capture_superseded_nonpublishing'); assert.equal(result.recovery_dispatched, false);
  assert.ok(f.calls.every(call => call.method !== 'POST')); assert.deepEqual(fs.readFileSync(f.ledgerPath), before);
});

test('same lane/day lock prevents overlapping recovery without removing the other lock', async t => {
  const f = fixture(t), lock = path.join(path.dirname(f.ledgerPath), '.runner-lock'); fs.mkdirSync(lock);
  const result = await recoverOriginalCaptureSource(f.env, { api: f.api });
  assert.equal(result.exitCode, 1); assert.equal(result.reason, 'site_day_runner_already_locked');
  assert.equal(fs.existsSync(lock), true); assert.equal(f.calls.length, 0);
});

test('production CLI uses gh with authenticated GET inventory and exact bodyless POST; ignores fixture switches', t => {
  const f = fixture(t), bin = path.join(f.root, 'bin'), callsFile = path.join(f.root, 'cli-calls.jsonl'); fs.mkdirSync(bin);
  const inventory = { total_count: 1, artifacts: [f.artifact('checkout-state-growth10-111')] };
  const gh = path.join(bin, 'gh');
  fs.writeFileSync(gh, `#!/usr/bin/env node\nimport fs from 'node:fs';\nconst args=process.argv.slice(2);\nfs.appendFileSync(${JSON.stringify(callsFile)},JSON.stringify({args,host:process.env.GH_HOST,actor:process.env.GITHUB_ACTOR,tokenPresent:Boolean(process.env.GH_TOKEN)})+'\\n');\nconst endpoint=args.at(-1);\nif(args[2]==='POST'){process.exit(0);}\nconsole.log(JSON.stringify(endpoint.includes('/artifacts?')?${JSON.stringify(inventory)}:${JSON.stringify(f.run)}));\n`, { mode: 0o700 });
  const originalActor = 'natural-current-owner';
  const result = spawnSync(process.execPath, [script], { cwd: f.root, encoding: 'utf8', env: { ...process.env, ...f.env,
    PATH: bin + path.delimiter + process.env.PATH, GITHUB_ACTOR: originalActor, GH_HOST: 'ignored.invalid',
    RECOVERY_FIXTURE: 'true', RECOVERY_API_URL: 'http://127.0.0.1:1', RECOVERY_RUN_JSON: '{"id":999}' } });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const calls = fs.readFileSync(callsFile, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(calls.map(c => c.args), [['api', '--method', 'GET', f.endpoint],
    ['api', '--method', 'GET', f.endpoint + '/artifacts?per_page=100&page=1'], ['api', '--method', 'POST', f.endpoint + '/rerun']]);
  assert.ok(calls.every(c => c.host === 'github.com' && c.actor === originalActor && c.tokenPresent));
  assert.equal(f.receipt().recovery_dispatched, true);
});

test('production CLI sends publisher JSON payload through authenticated gh stdin only and reserves before POST', t => {
  const f = fixture(t); publicationSource(f);
  const bin = path.join(f.root, 'bin'), callsFile = path.join(f.root, 'cli-calls.jsonl'); fs.mkdirSync(bin);
  const inventory = { total_count: 1, artifacts: [f.artifact('automated-checkout-acceptance')] };
  fs.writeFileSync(path.join(bin, 'gh'), `#!/usr/bin/env node
import fs from 'node:fs';
const args = process.argv.slice(2), isPost = args[2] === 'POST';
const body = isPost ? fs.readFileSync(0, 'utf8') : '';
const reservation = isPost ? JSON.parse(fs.readFileSync(${JSON.stringify(f.ledgerPath)})).originalPublicationRecovery : null;
fs.appendFileSync(${JSON.stringify(callsFile)}, JSON.stringify({ args, body, reservation, host: process.env.GH_HOST,
  actor: process.env.GITHUB_ACTOR, tokenPresent: Boolean(process.env.GH_TOKEN) }) + '\\n');
if (isPost) process.exit(0);
console.log(JSON.stringify(args[3].includes('/artifacts?') ? ${JSON.stringify(inventory)} : ${JSON.stringify(f.run)}));
`, { mode: 0o700 });
  const originals = f.originals();
  const result = spawnSync(process.execPath, [script], { cwd: f.root, encoding: 'utf8', env: { ...process.env, ...f.env,
    PATH: bin + path.delimiter + process.env.PATH, GITHUB_ACTOR: 'natural-current-owner', GH_HOST: 'ignored.invalid',
    RECOVERY_FIXTURE: 'true', RECOVERY_API_URL: 'http://127.0.0.1:1', RECOVERY_RUN_JSON: '{"id":999}' } });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const calls = fs.readFileSync(callsFile, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(calls.map(c => c.args), [['api', '--method', 'GET', f.endpoint],
    ['api', '--method', 'GET', f.endpoint + '/artifacts?per_page=100&page=1'],
    ['api', '--method', 'POST', f.publicationEndpoint, '--input', '-']]);
  assert.deepEqual(JSON.parse(calls[2].body), { ref: 'main', inputs: { source_run_id: '111' } });
  assert.equal(calls[2].reservation.dispatchStatus, 'reserved'); assert.equal(calls[2].reservation.dispatchCount, 1);
  assert.equal(calls[2].reservation.sourceRevision, sourceSha); assert.equal(calls[2].reservation.packageSha256, f.ledger.packageSha256);
  assert.equal(calls[2].reservation.observedAt, f.pkg.observedAt);
  assert.ok(calls.every(c => c.host === 'github.com' && c.actor === 'natural-current-owner' && c.tokenPresent));
  assert.equal(f.receipt().publication_recovery_dispatched, true); assert.equal(f.receipt().recovery_dispatched, false);
  assert.equal(f.receipt().publicationPerformed, false); assert.deepEqual(f.originals(), originals);
});

test('API injection unavailable outside node:test', t => {
  const f = fixture(t);
  const code = `import {recoverOriginalCaptureSource} from ${JSON.stringify(script)}; const r=await recoverOriginalCaptureSource(${JSON.stringify(f.env)},{api:()=>{throw Error('must_not_call')}}); console.log(JSON.stringify(r));`;
  const env = { ...process.env }; delete env.NODE_TEST_CONTEXT;
  const result = execFileSync(process.execPath, ['--input-type=module', '-e', code], { env, encoding: 'utf8' });
  const receipt = JSON.parse(result); assert.equal(receipt.exitCode, 1); assert.equal(receipt.reason, 'API_injection_test_only');
});
