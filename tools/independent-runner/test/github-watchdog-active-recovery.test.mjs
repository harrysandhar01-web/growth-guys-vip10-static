import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { SITES, OWNER, SUPERVISOR, incidentTransition } from '../lib/github-watchdog.mjs';
import { bindRecoveryState, stageRecoveryPlan, recoveryOutcome, collectRecoveryOutcomes } from '../lib/github-stage-recovery.mjs';
import { siteRecoveryMain } from '../scripts/github-site-recovery.mjs';
import { watchdogMain } from '../scripts/github-watchdog.mjs';
import { assertSiteRecoveryGuard } from '../scripts/assert-site-recovery-guard.mjs';
import { restoreExactSiteRunnerState } from '../scripts/restore-exact-site-runner-state.mjs';
import { SafeApiError } from '../lib/github-watchdog-storage.mjs';
const originalWorkflow = { encoding: 'base64', size: 500, content: Buffer.from('restore-exact-site-runner-state.mjs assert-site-recovery-guard.mjs execute-checkout-with-recovery.mjs github.run_attempt').toString('base64') };
const sha = 'a'.repeat(40), dateKey = '2026-12-16', now = '2026-12-17T05:15:00.000Z';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const zip = files => execFileSync('python3', ['-c', 'import zipfile,io,sys,json; b=io.BytesIO(); z=zipfile.ZipFile(b,"w"); [z.writestr(k,v) for k,v in json.load(sys.stdin).items()]; z.close(); sys.stdout.buffer.write(b.getvalue())'], { input: JSON.stringify(Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, String(bytes)]))) });
function fixture(profile = 'vip10') {
  const repository = SITES[profile].repository;
  const source = { profile, repository, sourceAuthenticated: true, runId: '123', sourceSha: sha };
  const run = { id: 123, run_attempt: 1, repository: { full_name: repository, owner: { login: OWNER } }, head_repository: { full_name: repository }, head_branch: 'main', head_sha: sha, actor: { login: OWNER }, triggering_actor: { login: OWNER }, path: '.github/workflows/automated-checkout-accept.yml', event: 'schedule', created_at: '2026-12-17T05:01:00.000Z', status: 'completed', conclusion: 'failure', sourceAuthenticated: true };
  const artifact = { id: 77, name: `checkout-state-${profile}-123`, expired: false, workflow_run: { id: 123, head_sha: sha, head_branch: 'main' } };
  const ledger = { schemaVersion: 2, profile, dateKey, stage: 'retryable', attempts: [{ attempt: 1 }], captureAttempts: 0, terminal: false, lastFailure: 'browser_crash' };
  const files = () => ({ [`${profile}/${dateKey}/attempt-ledger.json`]: Buffer.from(JSON.stringify(ledger)) });
  const observation = { profile, dateKey, source, run, jobs: [{ name: 'capture-and-accept', conclusion: 'failure', steps: [{ name: 'Install browser startup', conclusion: 'failure' }] }], jobsComplete: true, artifacts: [artifact], artifactsComplete: true, captureRuns: [run], captureInventoryComplete: true, publisherInventoryComplete: true, publisherActive: false, publicRecord: { record_reference:'prior', published_at:'2026-12-16T05:28:00Z', evidence_url:'/prior.png', code: SITES[profile].code, status: 'Verified at checkout', observed_at: '2026-12-16T05:26:00.000Z' } };
  const result = { stage: 'browser-startup', condition: 'failed', reason: 'workflow_failed', healthy: false };
  return { profile, repository, source, run, artifact, ledger, files, observation, result, bind: () => bindRecoveryState({ profile, dateKey, source, run, artifact, files: files() }) };
}
function context(profile = 'vip10') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'active-site-'));
  const env = { RUNNER_PROFILE: profile, SITE_PROFILE: profile, RUNNER_DATE: dateKey, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: SITES[profile].repository, GITHUB_REF: 'refs/heads/main', GITHUB_ACTOR: OWNER, GITHUB_RUN_ID: '999', GITHUB_RUN_ATTEMPT: '1', GITHUB_SHA: sha, GITHUB_WORKFLOW_REF: `${SITES[profile].repository}/.github/workflows/automated-checkout-accept.yml@refs/heads/main`, GITHUB_EVENT_PATH: path.join(dir, 'event.json'), GITHUB_OUTPUT: path.join(dir, 'output'), RECOVERY_RECEIPT: path.join(dir, 'site-recovery.json'), RUNNER_STATE_DIR: path.join(dir, 'state') };
  fs.writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ schedule: '15 4 * * *' }));
  const self = { ...fixture(profile).run, id: 999, run_attempt: 1, created_at: now, status: 'in_progress' };
  return { dir, env, self };
}
for (const profile of Object.keys(SITES)) {
  test(`${profile}: bound original browser failure reserves before failed-job resume and never claims success`, async () => {
    const f = fixture(profile), c = context(profile), refs = new Map(), writes = [];
    const api = async (endpoint, options) => {
      const read = ownerInventory(endpoint, f); if (read) return read;
      if (endpoint.includes('/contents/.github/workflows/')) return originalWorkflow;
      if (endpoint.endsWith('/runs/999')) return c.self;
      if (endpoint.endsWith('/runs/123')) return f.run;
      if (endpoint.endsWith('/artifacts/77/zip')) return zip(f.files());
      if (endpoint.includes('/git/ref/')) { if (refs.has(endpoint)) return refs.get(endpoint); throw new SafeApiError(404, 'GET'); }
      if (options?.body?.ref) { writes.push('reserve'); refs.set(`repos/${f.repository}/git/ref/${options.body.ref.slice(5)}`, {}); return { ref: options.body.ref, object: { sha: options.body.sha } }; }
      if (options) { assert.deepEqual(writes, ['reserve']); writes.push('resume'); assert.match(endpoint, /runs\/123\/rerun-failed-jobs$/); return null; }
      throw Error('unexpected_test_endpoint');
    };
    try {
      const args = { apiOverride: api, collect: async () => f.observation, configuration: () => ({ accessReady: true }), clock: () => now };
      const receipt = await siteRecoveryMain(c.env, args);
      assert.deepEqual(writes, ['reserve', 'resume']); assert.equal(receipt.shouldRun, false); assert.equal(receipt.recoveryOutcome.executionConfirmed, false); assert.equal(receipt.recoveryOutcome.recoveryVerified, false);
      await siteRecoveryMain(c.env, args); assert.deepEqual(writes, ['reserve', 'resume']);
    } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
  });
  test(`${profile}: missed run repairs only its local guarded engine once`, async () => {
    const f = fixture(profile), c = context(profile); let reservations = 0;
    const api = async (endpoint, options) => {
      const read = ownerInventory(endpoint, f); if (read) return read;
      if (endpoint.includes('/contents/.github/workflows/')) return originalWorkflow;
      if (endpoint.endsWith('/runs/999')) return c.self;
      if (!options) { if (reservations) return {}; throw new SafeApiError(404, 'GET'); }
      assert.ok(options.body.ref.endsWith('/missed-run-0')); reservations++; return { ref: options.body.ref, object: { sha: options.body.sha } };
    };
    try {
      const args = { apiOverride: api, collect: async () => ({ ...f.observation, run: null, source: null, captureRuns: [] }), configuration: () => ({ accessReady: true }), clock: () => now };
      const first = await siteRecoveryMain(c.env, args); assert.equal(first.shouldRun, true); assert.equal(first.localExecution.guard.profile, profile); assert.equal(first.recoveryOutcome.recoveryVerified, false);
      const second = await siteRecoveryMain(c.env, args); assert.equal(second.shouldRun, false); assert.equal(reservations, 1);
    } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
  });
}
for (const [name, mutate] of [
  ['mixed lane ledger', f => f.ledger.profile = 'growth10'],
  ['wrong date', f => f.ledger.dateKey = '2026-12-15'],
  ['wrong SHA', f => f.artifact.workflow_run.head_sha = 'b'.repeat(40)],
  ['old attempt artifact', f => f.run.run_attempt = 2],
  ['invalid attempt order', f => f.ledger.attempts[0].attempt = 2],
  ['oversized capture budget', f => f.ledger.captureAttempts = 8],
  ['invalid recovery count', f => f.ledger.browserRecoveries = -1],
]) test(`retained state rejects ${name}`, () => { const f = fixture(); mutate(f); assert.throws(f.bind); });
for (const [name, mutate] of [
  ['another active capture', f => f.observation.captureRuns.push({ id: 456, status: 'in_progress' })],
  ['publisher overlap', f => f.observation.publisherActive = true],
  ['partial status', f => f.observation.jobsComplete = false],
  ['security stop', f => f.ledger.lastFailure = 'merchant_route_HTTP403'],
  ['terminal original', f => f.ledger.terminal = true],
  ['interrupted capture', f => f.ledger.stage = 'capture_in_progress'],
  ['attempt limit', f => f.ledger.attempts = Array.from({ length: 6 }, (_, i) => ({ attempt: i + 1 }))],
  ['same-day accepted', f => f.observation.publicRecord.observed_at = '2026-12-17T05:02:00Z'],
  ['validation without handoff', f => f.result.stage = 'validation'],
  ['capture without screenshot', f => f.result.stage = 'evidence'],
  ['substantive invalid facts', f => f.result.reason = 'facts_incomplete'],
]) test(`active stage safely refuses ${name}`, () => { const f = fixture(); mutate(f); const plan = stageRecoveryPlan({ profile: f.profile, dateKey, result: f.result, observation: f.observation, state: f.bind(), accessReady: true }); assert.equal(plan.allowed, false); });
test('stalled original cancellation never resumes before terminal confirmation', () => {
  const f = fixture(); f.run.status = 'in_progress'; f.result.condition = 'stalled';
  const plan = stageRecoveryPlan({ profile: f.profile, dateKey, result: f.result, observation: f.observation, accessReady: true });
  assert.equal(plan.action, 'cancel_stalled_original'); assert.equal(plan.kind, 'cancel'); assert.equal(plan.merchantContact, false);
  f.result.condition = 'in-progress'; assert.equal(stageRecoveryPlan({ profile: f.profile, dateKey, result: f.result, observation: f.observation, accessReady: true }).allowed, false);
});
test('ambiguous resume response consumes one-shot and next checkpoint does not resend', async () => {
  const f = fixture(), c = context(); let reserved = false, posts = 0;
  const api = async (e, o) => { const read = ownerInventory(e, f); if (read) return read; if (e.includes('/contents/.github/workflows/')) return originalWorkflow; if (e.endsWith('/runs/999')) return c.self; if (e.endsWith('/runs/123')) return f.run; if (e.endsWith('/zip')) return zip(f.files()); if (!o) { if (reserved) return {}; throw new SafeApiError(404, 'GET'); } if (o.body?.ref) { reserved = true; return { ref: o.body.ref, object: { sha: o.body.sha } }; } posts++; throw new SafeApiError(503, 'POST'); };
  try { const args = { apiOverride: api, collect: async () => f.observation, configuration: () => ({ accessReady: true }), clock: () => now }; const x = await siteRecoveryMain(c.env, args); assert.equal(x.stageRequest.status, 'failed_or_uncertain_no_retry'); await siteRecoveryMain(c.env, args); assert.equal(posts, 1); assert.equal(x.recoveryOutcome.allAuthorizedMethodsExhausted, false); }
  finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});
test('valid retained handoff resumes acceptance without merchant permission or budget reset', () => {
  const f = fixture(), prefix = `vip10/${dateKey}/evidence/`, original = Buffer.from('original-retained-bytes');
  const item = name => ({ path: name, sha256: hash(original) });
  const pkg = { schemaVersion: 2, profileId: 'vip10', code: 'VIP10', dateKey, observedAt: '2026-12-17T05:03:00.000Z', fixture: false, provenance: { fixture: false, repository: f.repository, runId: '123', sourceRevision: sha, workflow: f.run.path }, checkoutVerified: true, handoffEligible: true, evidence: { ...item('original.png'), kind: 'original-screenshot', transformed: false }, sourceHtml: item('checkout.html'), structuredObservation: item('observation.json'), productSourceHtml: item('product.html') };
  const bytes = Buffer.from(JSON.stringify(pkg)); Object.assign(f.ledger, { stage: 'handoff_ready', observedAt: pkg.observedAt, packageSha256: hash(bytes), captureAttempts: 5 });
  const files = { ...f.files(), [`${prefix}checkout-package.json`]: bytes, ...Object.fromEntries(['original.png', 'checkout.html', 'observation.json', 'product.html'].map(name => [prefix + name, original])) };
  const state = bindRecoveryState({ profile: f.profile, dateKey, source: f.source, run: f.run, artifact: f.artifact, files });
  const plan = stageRecoveryPlan({ profile: f.profile, dateKey, result: { ...f.result, stage: 'validation' }, observation: f.observation, state, accessReady: false });
  assert.equal(plan.allowed, true); assert.equal(plan.handoffOnly, true); assert.equal(plan.merchantContact, false);
  files[prefix + 'original.png'] = Buffer.from('changed'); assert.throws(() => bindRecoveryState({ profile: f.profile, dateKey, source: f.source, run: f.run, artifact: f.artifact, files }), /bytes/);
});
const externalOutcome = (source = null) => ({ dateKey, artifactId: 88, checkpointRunId: '999', sourceRunId: source?.runId || null, sourceSha: source?.sourceSha || null, sourceAuthenticated: true, outcomeAuthenticated: true, outcome: { status: 'blocked_external_authorization_required', allAuthorizedMethodsExhausted: true, recoveryVerified: false, ownerAction: { code: 'merchant_authorization', action: 'Obtain merchant confirmation resolving the security stop and provision current approved GitHub-hosted access.', evidence: 'retained_HTTP403_security_stop_no_retry' } } });
const incidentInput = f => ({ profile: f.profile, dateKey, source: f.source, now, checkpoint: 'material-failure', result: f.result });
test('retryable or internally exhausted failures are internal; specific exhausted external action alone alerts', () => {
  const f = fixture(), input = incidentInput(f), external = externalOutcome(f.source);
  assert.equal(incidentTransition(null, input).notify, false);
  const internal = { ...external, outcome: { status: 'authorized_recovery_exhausted_internal', allAuthorizedMethodsExhausted: true, recoveryVerified: false, ownerAction: null } };
  assert.equal(incidentTransition(null, { ...input, recoveryOutcomes: [internal] }).notify, false);
  assert.equal(incidentTransition(null, { ...input, recoveryOutcomes: [external] }).notify, true);
  for (const patch of [{ allAuthorizedMethodsExhausted: false }, { recoveryVerified: true }, { status: 'API_accepted_execution_unconfirmed' }, { ownerAction: null }]) assert.equal(incidentTransition(null, { ...input, recoveryOutcomes: [{ ...external, outcome: { ...external.outcome, ...patch } }] }).notify, false);
  assert.equal(incidentTransition(null, { ...input, recoveryOutcomes: [{ ...external, sourceSha: 'b'.repeat(40) }] }).notify, false);
});
test('one owner-action fingerprint consolidates checkpoint, source and date repeats; recovered incident sends nothing', () => {
  const f = fixture(), input = { ...incidentInput(f), recoveryOutcomes: [externalOutcome(f.source)] };
  const first = incidentTransition(null, input); first.state.notifications.push({ fingerprint: first.fingerprint, status: 'API_accepted_owner_receipt_unconfirmed' });
  const repeat = incidentTransition(first.state, { ...input, checkpoint: 'persistent-failure' }); assert.equal(repeat.notify, false); assert.equal(repeat.fingerprint, first.fingerprint);
  const nextDate = '2026-12-17'; const next = incidentTransition(repeat.state, { ...input, dateKey: nextDate, source: { ...f.source, runId: '456' }, recoveryOutcomes: [{ ...externalOutcome(f.source), dateKey: nextDate, sourceRunId: '456' }] }); assert.equal(next.notify, false);
  const recovered = incidentTransition(first.state, { ...input, result: { healthy: true, stage: 'readback', condition: 'verified', recordReference: 'exact-real-event' } }); assert.equal(recovered.notify, false); assert.equal(recovered.state.incidents[first.key].recoveryConfirmation.recoveryVerified, true);
});
test('latest retryable site decision suppresses an older exhausted decision', () => { const f = fixture(), old = externalOutcome(f.source); const latest = { ...old, artifactId: 99, outcome: { status: 'internal_recovery_pending', allAuthorizedMethodsExhausted: false } }; assert.equal(incidentTransition(null, { ...incidentInput(f), recoveryOutcomes: [old, latest] }).notify, false); });
test('routine old 429 alert is not retried; old ambiguous acknowledgement remains read-only reconciliation', async () => {
  const c = context(), states = new Map(); let posts = 0, reads = 0;
  for (const profile of Object.keys(SITES)) states.set(profile, { schemaVersion: 1, profile, incidents: {}, notifications: [{ fingerprint: 'old-routine', status: 'temporary_refusal_not_delivered', error: 'github_API_429_POST', title: 'old', body: 'old', nextAttemptAt: now }, { fingerprint: 'old-ambiguous', status: 'reserved' }] });
  try {
    const x = await watchdogMain({ ...c.env, GITHUB_REPOSITORY: SUPERVISOR, WATCHDOG_MODE: 'monitor', WATCHDOG_ENABLED: 'true', WATCHDOG_NOTIFICATIONS_ENABLED: 'true', WATCHDOG_DATE: dateKey, WATCHDOG_OUTPUT: path.join(c.dir, 'central.json') }, { clock: () => now, collect: async ({ profile }) => ({ profile, dateKey, run: null }), apiOverride: async (_e, opts) => { if (opts) posts++; else reads++; return []; }, storeOverride: { read: async profile => structuredClone(states.get(profile)), write: async (profile, state) => { states.set(profile, structuredClone(state)); return {}; } } });
    assert.equal(posts, 0); assert.equal(reads, 2); assert.equal(x.exitCode, 0); assert.equal(x.receipt.sites.vip10.notification.status, 'routine_recovered_or_duplicate_internal_only');
  } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});
test('mixed lanes preserve verified VIP10 while GROWTH10 remains retryable without issues', async () => {
  const c = context(); const sha2 = 'b'.repeat(40); let posts = 0;
  const acceptedRun = { ...fixture().run, head_sha: sha2, conclusion: 'success' }, record = { code: 'VIP10', status: 'Verified at checkout', record_reference: 'vip10-real', observed_at: '2026-12-17T05:03:00.000Z' };
  try {
    const x = await watchdogMain({ ...c.env, GITHUB_REPOSITORY: SUPERVISOR, WATCHDOG_MODE: 'monitor', WATCHDOG_ENABLED: 'true', WATCHDOG_NOTIFICATIONS_ENABLED: 'true', WATCHDOG_DATE: dateKey, WATCHDOG_OUTPUT: path.join(c.dir, 'central.json') }, { clock: () => now, collect: async ({ profile }) => profile === 'vip10' ? { profile, dateKey, source: { ...fixture().source, sourceSha: sha2 }, run: acceptedRun, jobs: [{ name: 'capture-and-accept', conclusion: 'success' }], artifacts: [{ name: 'automated-checkout-acceptance', expired: false }], publicRecord: record, receipts: [{ sourceRunId: '123', sourceSha: sha2, recordReference: record.record_reference, deploymentId: 1 }], readback: { verified: true, recordReference: record.record_reference, code: 'VIP10', sourceRunId: '123', verifiedAt: now } } : fixture('growth10').observation, apiOverride: async () => { posts++; }, storeOverride: { read: async () => null, write: async () => ({}) } });
    assert.equal(x.receipt.sites.vip10.result.healthy, true); assert.equal(x.receipt.sites.growth10.result.healthy, false); assert.equal(posts, 0);
  } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});
test('checkpoint reservation guard rejects other date, SHA and missing durable ref', async () => {
  const c = context(); const ref = `refs/heads/automation-recovery/vip10/${dateKey}/missed-run-0`;
  const receipt = { schemaVersion: 1, profile: 'vip10', checkpointRunId: '999', checkpointSourceSha: sha, timing: { dateKey }, shouldRun: true, reservation: { allowed: true, ref }, localExecution: { guard: { profile: 'vip10', dateKey, sourceSha: sha, reservationRef: ref } } };
  const api = async e => e.endsWith('/runs/999') ? c.self : { ref, object: { sha } };
  try {
    fs.writeFileSync(c.env.RECOVERY_RECEIPT, JSON.stringify(receipt)); assert.match((await assertSiteRecoveryGuard(c.env, { apiOverride: api })).status, /verified_not_execution/);
    await assert.rejects(assertSiteRecoveryGuard({ ...c.env, RUNNER_DATE: '2026-12-15' }, { apiOverride: api }), /mismatch/);
    await assert.rejects(assertSiteRecoveryGuard(c.env, { apiOverride: async e => e.endsWith('/runs/999') ? c.self : { ref, object: { sha: 'b'.repeat(40) } } }), /reservation_required/);
  } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});
test('exact original state rerun cannot import a newer other-run ledger or reset counters', async () => {
  const c = context(), f = fixture(); const env = { ...c.env, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2' }, self = { ...f.run, status: 'in_progress', run_attempt: 2 };
  const other = { ...f.artifact, id: 9999, name: 'checkout-state-vip10-456', workflow_run: { ...f.artifact.workflow_run, id: 456 } };
  const api = async e => e.endsWith('/runs/123') ? self : e.includes('/artifacts?') ? { total_count: 2, artifacts: [other, f.artifact] } : zip(f.files());
  try {
    const x = await restoreExactSiteRunnerState(env, { apiOverride: api }); assert.equal(x.artifactId, 77); assert.equal(x.sourceAttempt, 1); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(env.RUNNER_STATE_DIR, 'vip10', dateKey, 'attempt-ledger.json'))), f.ledger);
    fs.rmSync(env.RUNNER_STATE_DIR, { recursive: true }); await assert.rejects(restoreExactSiteRunnerState(env, { apiOverride: async e => e.endsWith('/runs/123') ? self : { total_count: 1, artifacts: [other] } }), /unique_immediately_prior/);
  } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});
test('site outcomes do not classify routine internal exhaustion as required owner action', () => {
  const f = fixture(); const internal = recoveryOutcome({ result: f.result, state: { terminal: true }, plan: { reason: 'durable_runtime_attempts_exhausted' } }); assert.equal(internal.allAuthorizedMethodsExhausted, true); assert.equal(internal.ownerAction, null);
  const active = recoveryOutcome({ result: { ...f.result, condition: 'in-progress' }, missing: { reason: 'known_HTTP403_security_stop_no_retry' }, execution: { accessReady: false } }); assert.equal(active.allAuthorizedMethodsExhausted, false);
});

function outcomeCollectorFixture() {
  const c = context(), repository = SITES.vip10.repository;
  const run = { ...c.self, status: 'completed', conclusion: 'success' };
  const artifact = { id: 88, name: 'automated-run-timing-999', expired: false, workflow_run: { id: 999, head_sha: sha, head_branch: 'main' } };
  const receipt = { schemaVersion: 1, profile: 'vip10', timing: { dateKey, checkpoint: 'window-outcome' }, credential: 'built_in_own_repository_GITHUB_TOKEN', merchantContacted: false, productionRecordsModified: false, shouldRun: false, source: null, result: { stage: 'schedule', condition: 'missing', reason: 'no_authenticated_due_scheduled_run' }, missedRunDecision: { reason: 'known_HTTP403_security_stop_no_retry' }, checkpointRunId: '999', checkpointSourceSha: sha, checkedAt: now, recoveryOutcome: { schemaVersion: 1, executionConfirmed: false, ...externalOutcome().outcome } };
  const observation = { recoveryExecutions: [{ checkpointRunId: '999', checkpointSourceSha: sha, artifactId: 88 }] };
  let reads = 0;
  const api = async (e, opts) => { assert.notEqual(opts?.method, 'POST'); reads++; if (e.endsWith('/runs/999')) return run; if (e.includes('/artifacts?')) return { total_count: 1, artifacts: [artifact] }; if (e.endsWith('/artifacts/88/zip')) return zip({ 'site-recovery.json': Buffer.from(JSON.stringify(receipt)) }); throw Error('unexpected_test_endpoint'); };
  return { c, repository, run, artifact, receipt, observation, args: { api, profile: 'vip10', dateKey, observation }, reads: () => reads };
}
test('central rereads exact checkpoint source artifact to collect exhaustion, never trusts dispatch/execution flags', async () => {
  const f = outcomeCollectorFixture();
  try {
    const x = await collectRecoveryOutcomes(f.args); assert.equal(x.length, 1); assert.equal(x[0].outcomeAuthenticated, true); assert.equal(x[0].outcome.executionConfirmed, false); assert.equal(x[0].outcome.recoveryVerified, false); assert.equal(f.reads(), 3);
    f.receipt.recoveryOutcome.executionConfirmed = true; f.receipt.recoveryOutcome.recoveryVerified = false;
    assert.equal((await collectRecoveryOutcomes(f.args))[0].outcome.executionConfirmed, false);
    delete f.receipt.recoveryOutcome; assert.deepEqual(await collectRecoveryOutcomes(f.args), []);
  } finally { fs.rmSync(f.c.dir, { recursive: true, force: true }); }
});
for (const [name, mutate] of [
  ['wrong checkpoint actor', f => f.run.actor = { login: 'attacker' }],
  ['wrong checkpoint SHA', f => f.run.head_sha = 'b'.repeat(40)],
  ['wrong checkpoint repository', f => f.run.repository = { full_name: 'attacker/repo' }],
  ['wrong artifact SHA', f => f.artifact.workflow_run.head_sha = 'b'.repeat(40)],
  ['requested execution', f => f.receipt.stageRequest = { status: 'API_accepted_execution_unconfirmed' }],
  ['local engine scheduled', f => f.receipt.shouldRun = true],
  ['routine failure pretending external exhaustion', f => { f.receipt.result = { stage: 'validation', condition: 'failed', reason: 'routine_validator_failure' }; delete f.receipt.missedRunDecision; }],
  ['wrong external action evidence', f => f.receipt.recoveryOutcome.ownerAction.evidence = 'routine_failure'],
]) test(`central refuses untrusted exhaustion: ${name}`, async () => { const f = outcomeCollectorFixture(); try { mutate(f); await assert.rejects(collectRecoveryOutcomes(f.args)); } finally { fs.rmSync(f.c.dir, { recursive: true, force: true }); } });
test('inactive seasonal checkpoint cannot reserve or dispatch despite repairable publication', async () => {
  const c = context(), f = fixture(); let posts = 0;
  fs.writeFileSync(c.env.GITHUB_EVENT_PATH, JSON.stringify({ schedule: '15 5 * * *' }));
  try {
    const x = await siteRecoveryMain(c.env, { clock: () => now, collect: async () => f.observation, configuration: () => ({ accessReady: true }), apiOverride: async (_e, o) => { if (o) posts++; return c.self; } });
    assert.equal(posts, 0); assert.equal(x.shouldRun, false); assert.equal(x.result.material, false);
  } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});

test('old exhausted site receipt cannot alert while source is now active or status unconfirmed', () => {
  const f = fixture();
  for (const condition of ['in-progress', 'queued', 'stalled', 'partial-status', 'partial', 'status-unavailable']) assert.equal(incidentTransition(null, { ...incidentInput(f), result: { ...f.result, condition }, recoveryOutcomes: [externalOutcome(f.source)] }).notify, false);
});

for (const [label, patch] of [
  ['legacy original workflow', f => ({ encoding: 'base64', size: 100, content: Buffer.from('restore-runner-state.mjs execute-checkout-with-recovery.mjs').toString('base64') })],
  ['retained HTTP403', f => { f.ledger.lastFailure = 'merchant_route_HTTP403'; return originalWorkflow; }],
]) test(`site stage cannot dispatch with ${label}`, async () => {
  const f = fixture(), c = context(); let posts = 0; const workflow = patch(f);
  try {
    const x = await siteRecoveryMain(c.env, { clock: () => now, collect: async () => f.observation, configuration: () => ({ accessReady: true }), apiOverride: async (e, o) => { if (o?.method === 'POST') { posts++; throw Error('unsafe_side_effect'); } if (e.endsWith('/runs/999')) return c.self; if (e.endsWith('/zip')) return zip(f.files()); if (e.includes('/contents/.github/workflows/')) return workflow; throw Error('unexpected_test_endpoint'); } });
    assert.equal(posts, 0); assert.equal(x.shouldRun, false); assert.equal(x.stagePlan.allowed, false); assert.equal(x.merchantContacted, false);
  } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});
test('missed-run incident obtains independent recovery confirmation only after authenticated readback', () => {
  const f = fixture(); const missing = incidentTransition(null, { ...incidentInput(f), source: null, result: { stage: 'schedule', condition: 'missing' } });
  const completed = incidentTransition(missing.state, { ...incidentInput(f), result: { healthy: true, stage: 'readback', condition: 'verified', recordReference: 'real-site-event' } });
  assert.equal(completed.notify, false); assert.equal(completed.state.incidents[missing.key].recoveryConfirmation.recoveryVerified, true); assert.equal(completed.state.incidents[missing.key].recoveryConfirmation.sourceRunId, '123');
});

for (const terminalAtRecheck of [false, true]) test(`active stalled source cancel reserves first and rechecks terminal: ${terminalAtRecheck}`, async () => {
  const f = fixture(), c = context(), writes = []; f.run.status = 'in_progress'; f.run.conclusion = null;
  f.observation.jobs[0].steps = [{ name: 'Capture exact-code checkout', status: 'in_progress', started_at: '2026-12-17T05:01:00Z' }];
  const api = async (e, o) => {
    if (e.endsWith('/runs/999')) return c.self;
    if (e.endsWith('/runs/123')) return { ...f.run, status: terminalAtRecheck ? 'completed' : 'in_progress' };
    if (!o) throw new SafeApiError(404, 'GET');
    if (o.body?.ref) { writes.push('reserve'); return { ref: o.body.ref, object: { sha: o.body.sha } }; }
    assert.match(e, /runs\/123\/cancel$/); assert.deepEqual(writes, ['reserve']); writes.push('cancel'); return null;
  };
  try {
    const x = await siteRecoveryMain(c.env, { clock: () => now, collect: async () => f.observation, configuration: () => ({ accessReady: true }), apiOverride: api });
    assert.deepEqual(writes, terminalAtRecheck ? ['reserve'] : ['reserve', 'cancel']); assert.equal(x.stagePlan.action, 'cancel_stalled_original'); assert.equal(x.shouldRun, false); assert.equal(x.recoveryOutcome.executionConfirmed, false);
  } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});

function ownerInventory(endpoint, f, scenario) {
  const file = record => ({type:'file',encoding:'base64',content:Buffer.from(JSON.stringify(record)).toString('base64')});
  if (endpoint.includes('/actions/runs?')) {
    if (scenario === 'pending' && endpoint.endsWith('status=queued')) return {
      total_count:1, workflow_runs:[{id:888,event:'workflow_dispatch',path:'.github/workflows/owner-checkout-accept.yml'}]
    };
    return {total_count:0,workflow_runs:[]};
  }
  if (endpoint.includes('/contents/public/api/current-record.json')) return file(f.observation.publicRecord);
  if (endpoint.includes('/contents/operations/accepted-checkout.json')) {
    if (scenario === 'unknown') throw new SafeApiError(403,'GET');
    return file({profile:f.profile,code:SITES[f.profile].code,status:'authoritative_acceptance',
      observed_at:scenario === 'accepted' ? now : '2026-12-15T05:00:00.000Z'});
  }
}

for (const profile of Object.keys(SITES)) {
  for (const [scenario, reason] of [['pending','owner_checkout_or_publication_pending'],
    ['accepted','owner_accepted_no_repeat'], ['unknown','owner_acceptance_unconfirmed'], ['unsettled','unsettled_current_record_no_repeat']]) {
    for (const source of [true,false]) test(profile + ' ' + scenario + ' blocks ' + (source?'source retry':'missing run') + ' before reservation', async () => {
      const f=fixture(profile), c=context(profile), writes=[];
      if (scenario === 'unsettled') f.observation.publicRecord.status = 'pending';
      const apiOverride=async (endpoint,options)=>{
        if ((options?.method ?? 'GET') !== 'GET' || options?.body !== undefined) writes.push(endpoint);
        if (endpoint.endsWith('/runs/999')) return c.self;
        if (endpoint.includes('/contents/.github/workflows/')) return originalWorkflow;
        if (endpoint.endsWith('/artifacts/77/zip')) return zip(f.files());
        if (endpoint.endsWith('/runs/123')) return f.run;
        return ownerInventory(endpoint,f,scenario);
      };
      try {
        const receipt=await siteRecoveryMain(c.env,{apiOverride,clock:()=>now,configuration:()=>({accessReady:true}),
          collect:async()=>source?f.observation:{...f.observation,run:null,source:null,captureRuns:[]}});
        assert.equal(receipt.shouldRun,false);
        assert.equal((source?receipt.stagePlan:receipt.missedRunDecision).reason,reason);
        assert.deepEqual(writes,[]);
        assert.equal(receipt.reservation,undefined);
      } finally {fs.rmSync(c.dir,{recursive:true,force:true});}
    });
  }
}
