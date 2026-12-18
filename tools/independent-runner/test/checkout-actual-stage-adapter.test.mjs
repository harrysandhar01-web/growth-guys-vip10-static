import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { executeActualCheckoutStage, classifyValidationExecution } from '../lib/checkout-actual-stage-adapter.mjs';
import { recoverCheckoutStage } from '../lib/checkout-stage-recovery.mjs';
import { atomicJson, readJson, fileHash } from '../lib/checkout-runner-state.mjs';
import { localDate } from '../lib/checkout-runner-integrity.mjs';
import { captureFixture, json, REVISION } from './checkout-rehearsal-fixtures.mjs';

const repo = path.resolve(new URL('../../..', import.meta.url).pathname);
const cli = path.join(repo, 'tools/independent-runner/scripts/execute-checkout-stage-with-recovery.mjs');
const sourceRoots = { vip10: process.env.VIP10_SOURCE_ROOT || repo, growth10: process.env.GROWTH10_SOURCE_ROOT || repo };
const owner = 'harrysandhar01-web';
function setup(profile = 'growth10') {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'actual-stage-offline-'));
  const site = path.join(tmp, 'isolated-site'); fs.mkdirSync(site);
  fs.cpSync(path.join(sourceRoots[profile], 'scripts'), path.join(site, 'scripts'), { recursive: true });
  const prior = readJson(path.join(sourceRoots[profile], 'public/api/current-record.json')); prior.observed_at = '2026-12-01T00:00:00.000Z';
  json(path.join(site, 'public/api/current-record.json'), prior);
  json(path.join(site, 'ISOLATED_CHECKOUT_REHEARSAL.json'), { fixtureOnly: true, merchantVerification: false, ownerAcceptance: false, publicDeployment: false });
  const fixture = captureFixture(tmp, profile);
  const raw = fixture.raw, observed = Date.parse(raw.observedAt);
  raw.dateKey = localDate(raw.observedAt); raw.handoffEligible = true;
  const product = raw.visibleFacts.visibleText.product.replace(/\s*×.*$/, '');
  const productPath = 'fixture-product.html';
  fs.writeFileSync(path.join(fixture.dir, productPath), `<html><link rel="canonical" href="${raw.productUrl}"><h1 class="product_title">${product}</h1></html>`);
  raw.productSourceHtml = { path: productPath, sha256: fileHash(path.join(fixture.dir, productPath)), url: raw.productUrl, productName: product, capturedAt: new Date(observed - 2900).toISOString(), addStartedAt: new Date(observed - 2500).toISOString() };
  json(fixture.packagePath, raw);
  const stateRoot = path.join(site, 'private-state', profile), directory = path.join(stateRoot, profile, raw.dateKey), evidence = path.join(directory, 'evidence');
  fs.cpSync(fixture.dir, evidence, { recursive: true });
  const rawPath = path.join(evidence, 'checkout-package.json');
  json(path.join(directory, 'attempt-ledger.json'), { schemaVersion: 2, profile, dateKey: raw.dateKey, stage: 'handoff_ready', terminal: false, attempts: [{ attempt: 1 }], captureAttempts: 1, packageSha256: fileHash(rawPath), observedAt: raw.observedAt });
  const output = path.join(site, 'private-results', profile, raw.provenance.runId); fs.cpSync(evidence, output, { recursive: true });
  const repository = `${owner}/growth-guys-${profile}-static`;
  const env = { ...process.env, CHECKOUT_REHEARSAL: 'isolated-fixture-only', SITE_PROFILE: profile, RUNNER_PROFILE: profile, RUNNER_DATE: raw.dateKey, RUNNER_STATE_DIR: stateRoot, RUNNER_OUTPUT: output, SITE_SOURCE_ROOT: site, HANDOFF_OUTPUT: path.join(site, 'private-handoff'), GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'schedule', GITHUB_ACTOR: owner, GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: repository, GITHUB_WORKFLOW_REF: `${repository}/.github/workflows/automated-checkout-accept.yml@refs/heads/main`, GITHUB_RUN_ID: raw.provenance.runId, GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: REVISION, OWNER_CONFIRMED: 'true', OWNER_REASON: 'ISOLATED OFFLINE FIXTURE ONLY - not merchant verification or production acceptance', ACCEPTANCE_RECEIPT: 'operations/accepted-checkout.json', ACCEPTANCE_RUN_ID: raw.provenance.runId, ACCEPTANCE_WORKFLOW_NAME: 'Automated checkout acceptance (nonpublishing)', ACCEPTANCE_ARTIFACT_NAME: 'automated-checkout-acceptance', ACCEPTANCE_SOURCE_REVISION: REVISION };
  const originals = fs.readdirSync(evidence).map(name => { const file = path.join(evidence, name); return { file, hash: fileHash(file), mtime: fs.statSync(file).mtimeMs }; });
  return { tmp, site, profile, raw, rawPath, evidence, stateRoot, directory, output, env, originals, close: () => fs.rmSync(tmp, { recursive: true, force: true }) };
}
async function inSite(f, fn) {
  const cwd = process.cwd(), old = process.env.CHECKOUT_REHEARSAL;
  process.chdir(f.site); process.env.CHECKOUT_REHEARSAL = 'isolated-fixture-only';
  try { return await fn(); } finally { process.chdir(cwd); if (old === undefined) delete process.env.CHECKOUT_REHEARSAL; else process.env.CHECKOUT_REHEARSAL = old; }
}
function assertOriginals(f) { for (const item of f.originals) { assert.equal(fileHash(item.file), item.hash); assert.equal(fs.statSync(item.file).mtimeMs, item.mtime); } }
function shellStage(f, stage, env = f.env) {
  return spawnSync(process.execPath, [cli, stage], { cwd: f.site, env, encoding: 'utf8', timeout: 150000 });
}
function parseResult(processResult) { assert.equal(processResult.status, 0, processResult.stderr); return JSON.parse(processResult.stdout.trim().split('\n').at(-1)); }
function acceptedEnv(f, fields) { return { ...f.env, EVIDENCE_PACKAGE: fields.evidence_package, VALIDATION_RECEIPT: fields.validation_receipt, PRIVATE_CAPTURE_ROOT: fields.private_capture_root }; }
function paths(f) { return { conversion: path.join(f.directory, 'post-capture/conversion.json'), budget: path.join(f.directory, 'post-capture/validation-budget.json'), official: path.join(f.directory, 'post-capture/official-validator-receipt.json'), staging: path.join(f.directory, 'post-capture/staging.json'), acceptance: path.join(f.directory, 'post-capture/acceptance.json') }; }

for (const profile of ['vip10', 'growth10']) test(`${profile}: actual CLI handoff -> real site validator -> one real isolated acceptance; repeated stage preserves originals and accepted_at`, () => {
  const f = setup(profile);
  try {
    const githubOutput = path.join(f.tmp, 'github-output');
    const initialCurrent = fs.readFileSync(path.join(f.site, 'public/api/current-record.json'));
    const handoff = parseResult(shellStage(f, 'handoff', { ...f.env, GITHUB_OUTPUT: githubOutput }));
    assert.equal(handoff.status, 'validated_private_handoff'); assert.equal(handoff.fields.candidate, true);
    assert.match(fs.readFileSync(githubOutput, 'utf8'), /candidate=true\n/);
    const budget = readJson(paths(f).budget); assert.equal(budget.callsReserved, 1); assert.equal(budget.result.status, 'validated_checkout_candidate');
    const first = parseResult(shellStage(f, 'acceptance', acceptedEnv(f, handoff.fields))); assert.equal(first.status, 'site_owned_acceptance_completed_once'); assert.equal(first.fixtureOnly, true);
    const acceptedPath = path.join(f.site, 'operations/accepted-checkout.json'), bytes = fs.readFileSync(acceptedPath), mtime = fs.statSync(acceptedPath).mtimeMs;
    const stageBytes = fs.readFileSync(paths(f).staging), officialBytes = fs.readFileSync(paths(f).official);
    const again = parseResult(shellStage(f, 'handoff')); assert.equal(again.fields.candidate, true);
    assert.deepEqual(fs.readFileSync(paths(f).staging), stageBytes); assert.deepEqual(fs.readFileSync(paths(f).official), officialBytes);
    const restored = parseResult(shellStage(f, 'acceptance', acceptedEnv(f, again.fields))); assert.equal(restored.status, 'original_acceptance_restored_without_reacceptance'); assert.equal(restored.acceptancePerformed, false);
    assert.deepEqual(fs.readFileSync(acceptedPath), bytes); assert.equal(fs.statSync(acceptedPath).mtimeMs, mtime);
    assert.deepEqual(fs.readFileSync(path.join(f.site, 'public/api/current-record.json')), initialCurrent);
    assert.equal(readJson(paths(f).acceptance).callsReserved, 1); assertOriginals(f);
  } finally { f.close(); }
});

test('actual adapter retries one injected process timeout, then calls unchanged full actual validator', async () => {
  const f = setup(); let calls = 0;
  try {
    const result = await inSite(f, () => executeActualCheckoutStage('handoff', f.env, { wait: async () => {}, validate: ({ root, packagePath, official, privateRoot, env }) => {
      if (++calls === 1) return { status: null, error: { code: 'ETIMEDOUT' }, stderr: '' };
      return spawnSync(process.execPath, [path.join(root, 'scripts/validate-checkout-evidence.mjs'), packagePath, official], { cwd: root, env: { ...env, PRIVATE_CAPTURE_ROOT: privateRoot }, encoding: 'utf8' });
    } }));
    assert.equal(result.exitCode, 0); assert.equal(calls, 2); assert.equal(readJson(paths(f).budget).callsReserved, 2); assertOriginals(f);
  } finally { f.close(); }
});

for (const code of ['EIO', 'EBUSY', 'EMFILE', 'ENFILE', 'ENOSPC']) test(`process-level ${code} is infrastructure-only; semantic stderr remains terminal even with that code`, () => {
  assert.equal(classifyValidationExecution({ status: null, error: { code }, stderr: '' }).retryable, true);
  assert.equal(classifyValidationExecution({ status: null, error: { code }, stderr: 'checkout_evidence_invalid:original_integrity_mismatch' }).exitCode, 2);
});
for (const execution of [ { status: 1, stderr: 'timeout ECONNRESET http_503' }, { status: 1, stderr: 'checkout_evidence_invalid:missing_visible_shipping' }, { status: null, error: { code: 'ENOENT' } }, { status: 1, stderr: 'ERR_MODULE_NOT_FOUND' } ]) test('unstructured failure cannot become transient: ' + JSON.stringify(execution), () => {
  assert.equal(classifyValidationExecution(execution).retryable, false);
});

test('two infrastructure failures exhaust persisted budget and a later invocation cannot reset it', async () => {
  const f = setup(); let calls = 0;
  try {
    const injection = { wait: async () => {}, validate: () => { calls++; return { status: null, error: { code: 'ETIMEDOUT' } }; } };
    const first = await inSite(f, () => executeActualCheckoutStage('handoff', f.env, injection)); assert.equal(first.exitCode, 1); assert.equal(calls, 2);
    const next = await inSite(f, () => executeActualCheckoutStage('handoff', { ...f.env, GITHUB_RUN_ATTEMPT: '2' }, injection)); assert.equal(next.exitCode, 1); assert.equal(calls, 2); assert.equal(readJson(paths(f).budget).callsReserved, 2);
    assert.equal(fs.existsSync(path.join(f.site, 'operations/accepted-checkout.json')), false); assertOriginals(f);
  } finally { f.close(); }
});

test('actual substantive validator rejection is terminal; rerun keeps rejection and does not revalidate', async () => {
  const f = setup(); let calls = 0;
  try {
    const injection = { validate: () => { calls++; return { status: 1, stderr: 'checkout_evidence_invalid:shipping_mismatch timeout' }; } };
    assert.equal((await inSite(f, () => executeActualCheckoutStage('handoff', f.env, injection))).exitCode, 2);
    assert.equal((await inSite(f, () => executeActualCheckoutStage('handoff', f.env, injection))).exitCode, 2);
    assert.equal(calls, 1); assert.equal(readJson(paths(f).budget).callsReserved, 1); assertOriginals(f);
  } finally { f.close(); }
});

test('same-run prior-attempt state restored into a new workspace restages exact originals without another validation or acceptance', () => {
  const f = setup();
  try {
    const h = parseResult(shellStage(f, 'handoff')); parseResult(shellStage(f, 'acceptance', acceptedEnv(f, h.fields)));
    const originalReceipt = fs.readFileSync(path.join(f.site, 'operations/accepted-checkout.json'));
    const nextSite = path.join(f.tmp, 'next-attempt-site'); fs.mkdirSync(nextSite);
    fs.cpSync(path.join(f.site, 'scripts'), path.join(nextSite, 'scripts'), { recursive: true });
    fs.cpSync(path.join(f.site, 'public/api'), path.join(nextSite, 'public/api'), { recursive: true });
    fs.copyFileSync(path.join(f.site, 'ISOLATED_CHECKOUT_REHEARSAL.json'), path.join(nextSite, 'ISOLATED_CHECKOUT_REHEARSAL.json'));
    const stateRoot = path.join(nextSite, 'private-state', f.profile); fs.cpSync(f.stateRoot, stateRoot, { recursive: true });
    const directory = path.join(stateRoot, f.profile, f.raw.dateKey), output = path.join(nextSite, 'private-results', f.profile, f.raw.provenance.runId);
    fs.cpSync(path.join(directory, 'evidence'), output, { recursive: true });
    const env = { ...f.env, RUNNER_STATE_DIR: stateRoot, RUNNER_OUTPUT: output, SITE_SOURCE_ROOT: nextSite, HANDOFF_OUTPUT: path.join(nextSite, 'private-handoff'), GITHUB_RUN_ATTEMPT: '2' };
    const next = { ...f, site: nextSite, env };
    const handoff = parseResult(shellStage(next, 'handoff')); parseResult(shellStage(next, 'acceptance', { ...env, EVIDENCE_PACKAGE: handoff.fields.evidence_package, VALIDATION_RECEIPT: handoff.fields.validation_receipt, PRIVATE_CAPTURE_ROOT: handoff.fields.private_capture_root }));
    assert.deepEqual(fs.readFileSync(path.join(nextSite, 'operations/accepted-checkout.json')), originalReceipt);
    assert.equal(readJson(path.join(directory, 'post-capture/validation-budget.json')).callsReserved, 1);
    assert.equal(readJson(path.join(directory, 'post-capture/staging.json')).callsReserved, 2);
    assert.equal(readJson(path.join(directory, 'post-capture/acceptance.json')).callsReserved, 1); assertOriginals(f);
  } finally { f.close(); }
});

for (const [label, changes, error] of [
  ['different run', { GITHUB_RUN_ID: '999999' }, 'identity_integrity_mismatch'],
  ['different source SHA', { GITHUB_SHA: 'a'.repeat(40) }, 'identity_integrity_mismatch'],
  ['cross-site repository', { GITHUB_REPOSITORY: `${owner}/growth-guys-vip10-static` }, 'authenticated_same_site_original_required'],
  ['noncanonical workflow', { GITHUB_WORKFLOW_REF: `${owner}/growth-guys-growth10-static/.github/workflows/wrong.yml@refs/heads/main` }, 'authenticated_same_site_original_required'],
  ['unauthenticated manual live', { GITHUB_EVENT_NAME: 'workflow_dispatch', DIAGNOSTIC_MODE: 'live', GH_TOKEN: '', GITHUB_TOKEN: '' }, 'github_token_missing']
]) test(label + ' blocks without weakening scheduled original identity', () => {
  const f = setup(); try { const result = shellStage(f, 'handoff', { ...f.env, ...changes }); assert.equal(result.status, 2); assert.match(result.stderr, new RegExp(error)); assert.equal(fs.existsSync(paths(f).conversion), false); assertOriginals(f); } finally { f.close(); }
});

test('fixture production entrypoint is rejected without the isolated rehearsal marker', () => {
  const f = setup(); try { fs.rmSync(path.join(f.site, 'ISOLATED_CHECKOUT_REHEARSAL.json')); const result = shellStage(f, 'handoff'); assert.equal(result.status, 2); assert.match(result.stderr, /fixture_not_allowed/); assertOriginals(f); } finally { f.close(); }
});
test('changed original file cannot be repaired or recaptured', () => {
  const f = setup(); try { fs.appendFileSync(path.join(f.evidence, f.raw.evidence.path), 'tampered'); const result = shellStage(f, 'handoff'); assert.equal(result.status, 2); assert.match(result.stderr, /original_source_integrity_mismatch/); assert.equal(fs.existsSync(paths(f).conversion), false); } finally { f.close(); }
});
test('changed accepted receipt blocks rather than overwriting accepted_at or accepting again', () => {
  const f = setup(); try { const h = parseResult(shellStage(f, 'handoff')); const env = acceptedEnv(f, h.fields); parseResult(shellStage(f, 'acceptance', env)); const file = path.join(f.site, 'operations/accepted-checkout.json'); fs.appendFileSync(file, ' '); const changed = fs.readFileSync(file); const result = shellStage(f, 'acceptance', env); assert.equal(result.status, 2); assert.match(result.stderr, /staging_integrity_mismatch/); assert.deepEqual(fs.readFileSync(file), changed); assert.equal(readJson(paths(f).acceptance).callsReserved, 1); } finally { f.close(); }
});
test('uncertain acceptance reservation cannot invoke acceptance script again', () => {
  const f = setup(); try { const h = parseResult(shellStage(f, 'handoff')); const stage = readJson(paths(f).staging); atomicJson(paths(f).acceptance, { identity: stage.identity, status: 'acceptance_reserved_no_repeat', callsReserved: 1 }); const result = shellStage(f, 'acceptance', acceptedEnv(f, h.fields)); assert.equal(result.status, 2); assert.match(result.stderr, /acceptance_uncertain_no_repeat/); assert.equal(fs.existsSync(path.join(f.site, 'operations/accepted-checkout.json')), false); assertOriginals(f); } finally { f.close(); }
});
test('existing owner acceptance gate still rejects false OWNER_CONFIRMED before reserving acceptance', () => {
  const f = setup(); try { const h = parseResult(shellStage(f, 'handoff')); const result = shellStage(f, 'acceptance', { ...acceptedEnv(f, h.fields), OWNER_CONFIRMED: 'false' }); assert.equal(result.status, 2); assert.match(result.stderr, /existing_acceptance_gate_inputs_required/); assert.equal(fs.existsSync(paths(f).acceptance), false); assertOriginals(f); } finally { f.close(); }
});
test('unmarked existing public event directory cannot become an adapter repair target', async () => {
  const f = setup();
  try { await inSite(f, () => executeActualCheckoutStage('handoff', f.env)); fs.rmSync(paths(f).staging); const result = shellStage(f, 'handoff'); assert.equal(result.status, 2); assert.match(result.stderr, /original_event_directory_already_exists/); assertOriginals(f); } finally { f.close(); }
});
test('changed derived package is terminal even if the validator previously succeeded', () => {
  const f = setup(); try { parseResult(shellStage(f, 'handoff')); const prepared = readJson(paths(f).conversion); fs.appendFileSync(path.join(f.directory, prepared.packageRelative), ' '); const result = shellStage(f, 'handoff'); assert.equal(result.status, 2); assert.match(result.stderr, /derived_integrity_mismatch/); assert.equal(readJson(paths(f).budget).callsReserved, 1); assertOriginals(f); } finally { f.close(); }
});
test('authenticated runner same-date duplicate stays no-candidate and does not start stage recovery', () => {
  const f = setup(); try { const ledgerFile = path.join(f.directory, 'attempt-ledger.json'); const ledger = readJson(ledgerFile); ledger.stage = 'accepted'; ledger.terminal = true; json(ledgerFile, ledger); json(path.join(f.output, 'runner-receipt.json'), { profileId: f.profile, code: f.raw.code, dateKey: f.raw.dateKey, status: 'already_accepted' }); const result = parseResult(shellStage(f, 'handoff')); assert.equal(result.fields.candidate, false); assert.equal(fs.existsSync(paths(f).conversion), false); assertOriginals(f); } finally { f.close(); }
});
test('stage helper persisted reservations survive a simulated crash before completion', async () => {
  const f = setup(); try { const state = path.join(f.tmp, 'crash-budget.json'), identity = { profile: f.profile, runId: f.env.GITHUB_RUN_ID }; const immutableFiles = [f.rawPath]; let calls = 0;
    await assert.rejects(recoverCheckoutStage({ stage: 'validation', stageStatePath: state, identity, immutableFiles, execute: async () => { calls++; return null; } }), /stage_result_invalid/);
    assert.equal(readJson(state).callsReserved, 1);
    const next = await recoverCheckoutStage({ stage: 'validation', stageStatePath: state, identity, immutableFiles, execute: async () => { calls++; return { exitCode: 1, failureKind: 'infrastructure', retryable: true, reason: 'validation_processing_timeout' }; }, wait: async () => {} });
    assert.equal(next.exitCode, 1); assert.equal(calls, 2); assert.equal(readJson(state).callsReserved, 2);
  } finally { f.close(); }
});

test('actual staging retries a filesystem-only EIO once using the same immutable originals', async () => {
  const f = setup(); let calls = 0;
  try {
    const result = await inSite(f, () => executeActualCheckoutStage('handoff', f.env, { wait: async () => {}, beforeStageCopy: () => { if (++calls === 1) throw Object.assign(Error('filesystem write unavailable'), { code: 'EIO' }); } }));
    assert.equal(result.exitCode, 0); assert.equal(calls, 2); assert.equal(readJson(paths(f).staging).callsReserved, 2); assert.equal(readJson(paths(f).budget).callsReserved, 1); assertOriginals(f);
  } finally { f.close(); }
});
test('actual staging persists exhausted filesystem budget across same-run reentry', async () => {
  const f = setup(); let calls = 0;
  try {
    const injection = { wait: async () => {}, beforeStageCopy: () => { calls++; throw Object.assign(Error('filesystem write unavailable'), { code: 'EIO' }); } };
    const result = await inSite(f, () => executeActualCheckoutStage('handoff', f.env, injection)); assert.equal(result.exitCode, 1); assert.equal(calls, 2);
    await assert.rejects(inSite(f, () => executeActualCheckoutStage('handoff', f.env, injection)), /staging_budget_exhausted/); assert.equal(calls, 2); assertOriginals(f);
  } finally { f.close(); }
});
test('integrity exception with an EIO code never triggers staging retry', async () => {
  const f = setup(); let calls = 0;
  try {
    const injection = { wait: async () => {}, beforeStageCopy: () => { calls++; throw Object.assign(Error('original evidence integrity mismatch'), { code: 'EIO' }); } };
    await assert.rejects(inSite(f, () => executeActualCheckoutStage('handoff', f.env, injection)), /integrity mismatch/);
    await assert.rejects(inSite(f, () => executeActualCheckoutStage('handoff', f.env, injection)), /staging_integrity_failure_terminal/); assert.equal(calls, 1); assert.equal(readJson(paths(f).staging).callsReserved, 1); assertOriginals(f);
  } finally { f.close(); }
});

test('actual site acceptance workflows invoke the adapter and preserve timing, same-lane concurrency, exact restore and permission gates', () => {
  for (const profile of ['vip10', 'growth10']) {
    const workflow = fs.readFileSync(path.join(sourceRoots[profile], '.github/workflows/automated-checkout-accept.yml'), 'utf8');
    assert.match(workflow, /execute-checkout-stage-with-recovery\.mjs handoff/); assert.match(workflow, /execute-checkout-stage-with-recovery\.mjs acceptance/);
    assert.match(workflow, /assert-site-recovery-guard\.mjs/); assert.match(workflow, /restore-exact-site-runner-state\.mjs/); assert.match(workflow, /execute-checkout-with-recovery\.mjs/);
    assert.match(workflow, /if test "\$GITHUB_RUN_ATTEMPT" != 1/); assert.match(workflow, new RegExp(`group: automated-checkout-${profile}-`)); assert.match(workflow, /cancel-in-progress: false/);
    assert.match(workflow, /access_ready != 'true'/); assert.match(workflow, /handoff_only != 'true'/); assert.match(workflow, /OWNER_CONFIRMED: 'true'/);
    assert.doesNotMatch(workflow, /run: node scripts\/accept-checkout-evidence\.mjs/);
    const manualBoundary = workflow.includes('manual-live-identity.mjs verify') ? workflow.indexOf('manual-live-identity.mjs verify') : workflow.indexOf('Block unfinished manual-live exact reservation adapter');
    assert.ok(manualBoundary >= 0 && manualBoundary < workflow.indexOf('      - name: Restore only immediate previous attempt'));
    const publisher = fs.readFileSync(path.join(sourceRoots[profile], '.github/workflows/automated-checkout-publish.yml'), 'utf8');
    assert.doesNotMatch(publisher, /execute-checkout-stage-with-recovery/); assert.match(publisher, /retrieve-automated-acceptance\.mjs/); assert.match(publisher, /check-existing-record\.mjs/);
  }
});
