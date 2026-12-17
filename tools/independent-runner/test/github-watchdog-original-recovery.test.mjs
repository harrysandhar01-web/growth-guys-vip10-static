import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { bindOriginalCaptureRecovery, collectSite, originalCaptureRecoveryArtifactName } from '../lib/github-watchdog-collector.mjs';
import { SITES, OWNER, incidentTransition, retainRecoveryExecutions } from '../lib/github-watchdog.mjs';

// UTC fixture timestamps are retained observations/queue times, not a winter UTC-08 policy.
// Actual Vancouver is UTC-07 after March 8, 2026; see docs/vancouver-official-time-20261217.md.
const sha = 'a'.repeat(40), originalSha = 'b'.repeat(40);
const dateKey = '2026-12-16', now = '2026-12-17T05:15:00Z';
function fixture(profile = 'vip10') {
  const repository = SITES[profile].repository;
  const workflow = { id: 7, path: '.github/workflows/automated-checkout-accept.yml', state: 'active' };
  const identity = { workflow_id: 7, path: workflow.path, name: 'Automated checkout acceptance (nonpublishing)', event: 'schedule', repository: { full_name: repository, owner: { login: OWNER } }, head_repository: { full_name: repository }, actor: { login: OWNER }, triggering_actor: { login: OWNER }, head_branch: 'main', status: 'completed', conclusion: 'success' };
  const run = { ...identity, id: 999, run_attempt: 1, head_sha: sha, created_at: '2026-12-17T05:05:00Z', run_started_at: '2026-12-17T05:06:00Z', sourceAuthenticated: true };
  const original = { ...identity, id: 123, run_attempt: 2, head_sha: originalSha, created_at: '2026-12-17T05:01:00Z' };
  const artifact = { id: 78, name: originalCaptureRecoveryArtifactName(profile, run), expired: false, created_at: '2026-12-17T05:07:01Z', workflow_run: { id: run.id, head_sha: sha, head_branch: 'main' } };
  const timing = { id: 77, name: 'automated-run-timing-999', expired: false, workflow_run: { id: run.id, head_sha: sha, head_branch: 'main' } };
  const receipt = { schemaVersion: 1, status: 'original_source_rerun_dispatched', profile, dateKey, currentRunId: '999', recovery_dispatched: true, original_source_run_id: '123', original_source_revision: originalSha, original_source_acceptance_available: false, publication_recovery_dispatched: false, recovery_skip_capture: true, recovery_state: 'original_source_rerun_dispatched', sourceAuthenticated: true, packageSha256: 'c'.repeat(64), originalObservedAt: '2026-12-17T05:03:00.000Z', dispatchRequestedAt: '2026-12-17T05:06:59.000Z', originalStateArtifactId: 12, rerunEndpoint: `repos/${repository}/actions/runs/123/rerun`, checkedAt: '2026-12-17T05:07:00.000Z', originalBytesPreserved: true, merchantContacted: false, acceptancePerformed: false, publicationPerformed: false, provenanceRewritten: false, exitCode: 0 };
  const receiptPath = () => `original-recovery/${profile}/${run.id}/original-source-recovery-receipt.json`;
  return { profile, repository, workflow, run, original, artifact, timing, receipt, receiptPath, files: () => ({ [receiptPath()]: Buffer.from(JSON.stringify(receipt)) }) };
}
function zip(files) {
  return execFileSync('python3', ['-c', 'import zipfile,io,sys,json; b=io.BytesIO(); z=zipfile.ZipFile(b,"w"); [z.writestr(k,v) for k,v in json.load(sys.stdin).items()]; z.close(); sys.stdout.buffer.write(b.getvalue())'], { input: JSON.stringify(Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, bytes.toString()]))) });
}
function harness(f) {
  const root = `repos/${f.repository}`, calls = [];
  const config = { artifacts: [f.timing, f.artifact], jobs: [{ id: 1, name: 'capture-and-accept', conclusion: 'skipped' }, { id: 2, name: 'recover-original-only', conclusion: 'success' }], total: null, receiptFiles: null, runs: [f.run] };
  const api = async (endpoint, options = {}) => {
    calls.push({ endpoint, options });
    assert.equal(options.method || 'GET', 'GET');
    assert.doesNotMatch(endpoint, /\/dispatches|\/rerun|growthguys\.com/);
    if (endpoint.endsWith('/automated-checkout-accept.yml')) return f.workflow;
    if (endpoint.endsWith('/automated-checkout-publish.yml')) return { id: 8, path: '.github/workflows/automated-checkout-publish.yml', state: 'active' };
    if (endpoint.includes('/workflows/7/runs?')) return { total_count: config.runs.length, workflow_runs: config.runs };
    if (endpoint.includes('/workflows/8/runs?')) return { total_count: 0, workflow_runs: [] };
    if (endpoint === `${root}/actions/runs/999`) return f.run;
    if (endpoint === `${root}/actions/runs/123`) return f.original;
    if (endpoint === `${root}/commits/${sha}`) return { sha };
    if (endpoint === `${root}/commits/${originalSha}`) return { sha: originalSha };
    if (endpoint.includes('/runs/999/jobs?')) return { total_count: config.jobs.length, jobs: config.jobs };
    if (endpoint.includes('/runs/999/artifacts?')) return { total_count: config.total ?? config.artifacts.length, artifacts: config.artifacts };
    if (endpoint === `${root}/actions/artifacts/77/zip`) return zip({ 'site-recovery.json': Buffer.from(JSON.stringify({ schemaVersion: 1, profile: f.profile, timing: { dateKey, checkpoint: 'material-failure' }, credential: 'built_in_own_repository_GITHUB_TOKEN', merchantContacted: false, productionRecordsModified: false, source: { profile: f.profile, repository: f.repository, sourceAuthenticated: true, runId: '123', sourceSha: originalSha }, publicationRequest: { status: 'API_accepted_execution_unconfirmed', originalSourceRunId: '123' } })) });
    if (endpoint === `${root}/actions/artifacts/78/zip`) return zip(config.receiptFiles || f.files());
    throw Error('unexpected_test_endpoint');
  };
  return { calls, config, args: { api, profile: f.profile, dateKey, now, includeRecoveryExecutions: true, fetchPublic: async url => { assert.equal(new URL(url).origin, SITES[f.profile].origin); return { status: 200, url, text: async () => JSON.stringify({ code: SITES[f.profile].code }) }; } } };
}

for (const profile of Object.keys(SITES)) {
  test(`${profile}: exact original-recovery artifact acknowledges request, not execution or verification`, () => {
    const f = fixture(profile), x = bindOriginalCaptureRecovery(profile, f.run, f.artifact, f.files());
    assert.equal(f.artifact.name, `original-capture-recovery-${profile}-999-attempt-1`);
    assert.equal(x.sourceRunId, '123'); assert.equal(x.sourceSha, originalSha);
    assert.equal(x.checkpointRunAttempt, 1); assert.equal(x.requestAcknowledged, true);
    assert.equal(x.executionConfirmed, false); assert.equal(x.recoveryVerified, false);
    assert.equal(x.merchantContacted, false);
  });
  test(`${profile}: millisecond receipt binds artifact timestamp at GitHub second precision`, () => {
    const f = fixture(profile); f.receipt.checkedAt = '2026-12-17T05:07:01.999Z';
    assert.equal(bindOriginalCaptureRecovery(profile, f.run, f.artifact, f.files()).requestAcknowledged, true);
    f.receipt.checkedAt = '2026-12-17T05:07:02.000Z';
    assert.throws(() => bindOriginalCaptureRecovery(profile, f.run, f.artifact, f.files()), /stale/);
  });
  test(`${profile}: exact current retry attempt accepted; earlier attempt archive/receipt rejected`, () => {
    const f = fixture(profile); f.run.run_attempt = 2; f.run.run_started_at = '2026-12-17T05:10:00Z';
    assert.throws(() => bindOriginalCaptureRecovery(profile, f.run, f.artifact, f.files()));
    f.artifact.name = originalCaptureRecoveryArtifactName(profile, f.run);
    assert.throws(() => bindOriginalCaptureRecovery(profile, f.run, f.artifact, f.files()), /stale/);
    f.receipt.checkedAt = '2026-12-17T05:11:00.000Z'; f.artifact.created_at = '2026-12-17T05:11:01Z';
    assert.equal(bindOriginalCaptureRecovery(profile, f.run, f.artifact, f.files()).checkpointRunAttempt, 2);
  });
  for (const [name, mutate] of [
    ['wrong artifact lane', f => f.artifact.name = f.artifact.name.replace(profile, profile === 'vip10' ? 'growth10' : 'vip10')],
    ['wrong artifact source', f => f.artifact.workflow_run.id = 998],
    ['wrong artifact SHA', f => f.artifact.workflow_run.head_sha = originalSha],
    ['wrong artifact branch', f => f.artifact.workflow_run.head_branch = 'other'],
    ['expired artifact', f => f.artifact.expired = true],
    ['missing attempt', f => delete f.run.run_attempt],
    ['manual checkpoint', f => f.run.event = 'workflow_dispatch'],
    ['unauthenticated checkpoint', f => f.run.sourceAuthenticated = false],
    ['wrong receipt lane', f => f.receipt.profile = 'other'],
    ['wrong receipt date', f => f.receipt.dateKey = '2026-12-15'],
    ['wrong checkpoint receipt run', f => f.receipt.currentRunId = '998'],
    ['invalid original source id', f => f.receipt.original_source_run_id = '0'],
    ['invalid original source SHA', f => f.receipt.original_source_revision = 'unknown'],
    ['unauthenticated original source', f => f.receipt.sourceAuthenticated = false],
    ['current run masquerading as original', f => f.receipt.original_source_run_id = '999'],
    ['stale receipt', f => f.receipt.checkedAt = '2026-12-16T04:07:00.000Z'],
    ['receipt newer than artifact', f => f.receipt.checkedAt = '2026-12-17T05:08:00.000Z'],
    ['merchant contacted', f => f.receipt.merchantContacted = true],
    ['provenance rewritten', f => f.receipt.provenanceRewritten = true],
    ['publication claimed performed', f => f.receipt.publicationPerformed = true],
    ['claimed verified status', f => f.receipt.status = f.receipt.recovery_state = 'recovery_verified'],
    ['contradictory dispatch claim', f => f.receipt.publication_recovery_dispatched = true],
  ]) test(`${profile}: original recovery rejects ${name}`, () => { const f = fixture(profile); mutate(f); assert.throws(() => bindOriginalCaptureRecovery(profile, f.run, f.artifact, f.files())); });
  test(`${profile}: upload root normalization allows only the exact single current-run receipt`, () => {
    const f = fixture(profile), bytes = f.files()[f.receiptPath()];
    assert.equal(bindOriginalCaptureRecovery(profile, f.run, f.artifact, { [`private-results/${f.receiptPath()}`]: bytes }).sourceRunId, '123');
    for (const files of [{ 'original-source-recovery-receipt.json': bytes }, { [f.receiptPath().replace('/999/', '/998/')]: bytes }, { ...f.files(), [`private-results/${f.receiptPath()}`]: bytes }, { ...f.files(), 'other/original-source-recovery-receipt.json': bytes }]) assert.throws(() => bindOriginalCaptureRecovery(profile, f.run, f.artifact, files), /unique_exact/);
  });
  for (const status of ['original_source_recovery_already_requested', 'original_source_rerun_request_failed_or_uncertain', 'original_publication_recovery_already_requested', 'original_publication_recovery_request_failed_or_uncertain', 'original_publication_recovery_dispatched']) {
    test(`${profile}: ${status} remains unconfirmed`, () => {
      const f = fixture(profile); f.receipt.status = f.receipt.recovery_state = status;
      f.receipt.recovery_dispatched = false; f.receipt.publication_recovery_dispatched = status === 'original_publication_recovery_dispatched';
      if (status.startsWith('original_publication_')) { f.receipt.publicationRequested = true; f.receipt.original_source_acceptance_available = true; }
      const x = bindOriginalCaptureRecovery(profile, f.run, f.artifact, f.files());
      assert.equal(x.requestAcknowledged, status === 'original_publication_recovery_dispatched');
      assert.equal(x.executionConfirmed, false); assert.equal(x.recoveryVerified, false);
    });
  }
  test(`${profile}: no-handoff and rejected receipts never invent authenticated original sources`, () => {
    for (const status of ['no_handoff_ready', 'already_accepted', 'original_source_recovery_rejected', 'original_capture_superseded_nonpublishing']) {
      const f = fixture(profile); f.receipt.status = f.receipt.recovery_state = status;
      f.receipt.recovery_dispatched = false; delete f.receipt.sourceAuthenticated;
      if (status !== 'original_capture_superseded_nonpublishing') { f.receipt.original_source_run_id = ''; f.receipt.original_source_revision = ''; }
      const x = bindOriginalCaptureRecovery(profile, f.run, f.artifact, f.files());
      assert.equal(x.sourceRunId, null); assert.equal(x.sourceSha, null); assert.equal(x.requestAcknowledged, false);
    }
  });
  test(`${profile}: collector reads timing and separate original receipt once without new capture or write`, async () => {
    const f = fixture(profile), h = harness(f);
    const normal = await collectSite({ ...h.args, includeRecoveryExecutions: false });
    assert.equal(normal.recoveryExecutions.length, 0); assert.equal(h.calls.some(x => x.endpoint.endsWith('/zip')), false);
    h.calls.length = 0;
    const result = await collectSite(h.args);
    assert.equal(result.run, null); assert.deepEqual(result.captureRuns, []);
    assert.equal(result.recoveryExecutions.length, 2); assert.equal(result.recoveryExecutionInventoryComplete, true);
    assert.deepEqual(result.checkpointDiagnostics, []);
    const original = result.recoveryExecutions.find(x => x.artifactId === 78);
    assert.equal(original.sourceRunId, '123'); assert.equal(original.requestAcknowledged, true);
    assert.equal(original.executionConfirmed, false); assert.equal(original.recoveryVerified, false);
    assert.equal(h.calls.filter(x => x.endpoint.endsWith('/actions/runs/123')).length, 1);
    assert.equal(h.calls.filter(x => x.endpoint.endsWith('/artifacts/78/zip')).length, 1);
    assert.equal(h.calls.filter(x => x.endpoint.includes('/runs/999/artifacts?')).length, 1);
  });
}

for (const [name, mutate] of [
  ['wrong source repository', f => f.original.repository.full_name = 'attacker/repository'],
  ['wrong source head repository', f => f.original.head_repository.full_name = 'attacker/repository'],
  ['wrong source actor', f => f.original.actor.login = 'attacker'],
  ['wrong source triggering actor', f => f.original.triggering_actor.login = 'attacker'],
  ['wrong source SHA', f => f.original.head_sha = sha],
  ['wrong source workflow', f => f.original.path = '.github/workflows/other.yml'],
  ['wrong source id', f => f.original.id = 124],
]) test(`collector rejects original receipt with ${name}, preserving timing acknowledgement`, async () => {
  const f = fixture(); f.original = structuredClone(f.original); mutate(f); const h = harness(f);
  const result = await collectSite(h.args);
  assert.equal(result.recoveryExecutions.length, 1); assert.equal(result.recoveryExecutions[0].artifactId, 77);
  assert.equal(result.recoveryExecutionInventoryComplete, false);
  assert.equal(result.checkpointDiagnostics.at(-1).status, 'original_recovery_acknowledgement_unavailable');
});
for (const [name, mutate] of [
  ['missing original artifact', h => h.config.artifacts.pop()],
  ['expired original artifact', h => h.config.artifacts[1].expired = true],
  ['stale attempt artifact', h => h.config.artifacts[1].name = h.config.artifacts[1].name.replace('attempt-1', 'attempt-2')],
  ['duplicate original artifact', h => h.config.artifacts.push({ ...h.config.artifacts[1], id: 79 })],
  ['incomplete artifact inventory', h => h.config.total = 301],
  ['wrong receipt path', h => h.config.receiptFiles = { 'original-recovery/growth10/999/original-source-recovery-receipt.json': Buffer.from('{}') }],
]) test(`collector marks ${name} unavailable rather than complete or successful`, async () => {
  const f = fixture(), h = harness(f); mutate(h);
  const result = await collectSite(h.args);
  assert.equal(result.recoveryExecutions.some(x => x.artifactId === 78), false);
  assert.equal(result.recoveryExecutionInventoryComplete, false);
  assert.equal(result.checkpointDiagnostics.at(-1).status, 'original_recovery_acknowledgement_unavailable');
});
test('separate original acknowledgement survives missing timing artifact and failed job conclusion', async () => {
  const f = fixture(), h = harness(f); h.config.artifacts.shift(); h.config.jobs[1].conclusion = 'failure'; f.run.conclusion = 'failure';
  const result = await collectSite(h.args);
  assert.equal(result.recoveryExecutions.length, 1); assert.equal(result.recoveryExecutions[0].artifactId, 78);
  assert.equal(result.recoveryExecutions[0].executionConfirmed, false); assert.equal(result.recoveryExecutionInventoryComplete, false);
});
test('skipped original-only job does not borrow an artifact from another job', async () => {
  const f = fixture(), h = harness(f); h.config.jobs[1].conclusion = 'skipped';
  const result = await collectSite(h.args);
  assert.equal(result.recoveryExecutions.length, 1); assert.equal(result.recoveryExecutionInventoryComplete, true);
  assert.equal(h.calls.some(x => x.endpoint.endsWith('/artifacts/78/zip')), false);
});
test('repeated collection does not duplicate exact original-source acknowledgements or resolve incidents', async () => {
  const f = fixture(), h = harness(f);
  const first = await collectSite(h.args), repeated = await collectSite(h.args);
  const source = { profile: f.profile, repository: f.repository, runId: '123', sourceSha: originalSha, sourceAuthenticated: true };
  const incident = incidentTransition(null, { profile: f.profile, dateKey, source, now, checkpoint: 'material-failure', result: { stage: 'validation', condition: 'failed', healthy: false } });
  const retained = retainRecoveryExecutions(incident.state, [...first.recoveryExecutions, ...repeated.recoveryExecutions]);
  assert.equal(retained.incidents[incident.key].siteRecoveryExecutions.length, 2);
  assert.equal(retained.incidents[incident.key].status, 'open');
  assert.equal(retained.incidents[incident.key].siteRecoveryExecutions.every(x => x.executionConfirmed === false && x.recoveryVerified === false), true);
  assert.deepEqual(first.captureRuns, []); assert.deepEqual(repeated.captureRuns, []);
});
