import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { bindRecoveryExecution, collectSite } from '../lib/github-watchdog-collector.mjs';
import { SITES, OWNER } from '../lib/github-watchdog.mjs';
// UTC fixture timestamps are retained observations/queue times, not a winter UTC-08 policy.
// Actual Vancouver is UTC-07 after March 8, 2026; see docs/vancouver-official-time-20261217.md.
const sha = 'a'.repeat(40), dateKey = '2026-12-16', now = '2026-12-17T05:05:00Z';
function fixture(profile = 'vip10') {
  const run = { id: 999, sourceAuthenticated: true, head_sha: sha, event: 'schedule', path: '.github/workflows/automated-checkout-accept.yml', created_at: now, status: 'completed' };
  const artifact = { id: 77, name: 'automated-run-timing-999', expired: false, workflow_run: { id: 999, head_sha: sha, head_branch: 'main' } };
  const source = { profile, repository: SITES[profile].repository, runId: '123', sourceSha: sha, sourceAuthenticated: true };
  const receipt = { schemaVersion: 1, profile, timing: { dateKey, checkpoint: 'material-failure' }, credential: 'built_in_own_repository_GITHUB_TOKEN', merchantContacted: false, productionRecordsModified: false, source, publicationRequest: { status: 'API_accepted_execution_unconfirmed', originalSourceRunId: '123' }, reservation: { status: 'durably_reserved', ref: `refs/heads/automation-recovery/${profile}/${dateKey}/publication-123` } };
  return { profile, run, artifact, receipt, files: () => ({ 'site-recovery.json': Buffer.from(JSON.stringify(receipt)) }) };
}
for (const profile of Object.keys(SITES)) {
  test(`${profile}: existing timing artifact proves a request acknowledgement, not successful execution`, () => {
    const x = fixture(profile), bound = bindRecoveryExecution(profile, x.run, x.artifact, x.files());
    assert.equal(bound.sourceRunId, '123'); assert.equal(bound.checkpointRunId, '999');
    assert.equal(bound.status, 'API_accepted_execution_unconfirmed');
    assert.equal(bound.executionConfirmed, false); assert.equal(bound.recoveryVerified, false);
  });
  for (const [name, mutate] of [
    ['artifact source SHA', f => f.artifact.workflow_run.head_sha = 'b'.repeat(40)],
    ['artifact source run', f => f.artifact.workflow_run.id = 998],
    ['expired receipt', f => f.artifact.expired = true],
    ['wrong profile', f => f.receipt.profile = 'untrusted'],
    ['wrong date', f => f.receipt.timing.dateKey = '2026-12-15'],
    ['crossrepo source', f => f.receipt.source.repository = 'attacker/repository'],
    ['unauthenticated source', f => f.receipt.source.sourceAuthenticated = false],
    ['wrong request source', f => f.receipt.publicationRequest.originalSourceRunId = '456'],
    ['claimed execution success', f => f.receipt.publicationRequest.status = 'success'],
    ['manual event', f => f.run.event = 'workflow_dispatch'],
  ]) test(`${profile}: checkpoint rejects ${name}`, () => { const f = fixture(profile); mutate(f); assert.throws(() => bindRecoveryExecution(profile, f.run, f.artifact, f.files())); });
}
test('missing handoff and known merchant stop acknowledgement remains honest and nonrecovering', () => {
  const f = fixture(); delete f.receipt.source; delete f.receipt.publicationRequest; delete f.receipt.reservation;
  f.receipt.missedRunDecision = { reason: 'known_HTTP403_security_stop_no_retry' };
  const x = bindRecoveryExecution(f.profile, f.run, f.artifact, f.files());
  assert.equal(x.sourceRunId, null); assert.equal(x.status, 'known_HTTP403_security_stop_no_retry'); assert.equal(x.merchantContacted, false);
});
test('checkpoint collector opts in, reads skipped-lane receipt, and does not treat it as capture', async () => {
  const f = fixture(), root = `repos/${SITES.vip10.repository}`, workflow = { id: 7, path: f.run.path, state: 'active' };
  const run = { ...f.run, workflow_id: 7, repository: { full_name: SITES.vip10.repository, owner: { login: OWNER } }, head_repository: { full_name: SITES.vip10.repository }, actor: { login: OWNER }, triggering_actor: { login: OWNER }, head_branch: 'main', conclusion: 'success' };
  const zip = execFileSync('python3', ['-c', 'import zipfile,io,sys; b=io.BytesIO(); z=zipfile.ZipFile(b,"w"); z.writestr("site-recovery.json",sys.stdin.buffer.read()); z.close(); sys.stdout.buffer.write(b.getvalue())'], { input: JSON.stringify(f.receipt) });
  const calls = [];
  const api = async endpoint => {
    calls.push(endpoint);
    if (endpoint.endsWith('/automated-checkout-accept.yml')) return workflow;
    if (endpoint.endsWith('/automated-checkout-publish.yml')) return { id: 8, path: '.github/workflows/automated-checkout-publish.yml', state: 'active' };
    if (endpoint.includes('/workflows/7/runs?')) return { total_count: 1, workflow_runs: [run] };
    if (endpoint.includes('/workflows/8/runs?')) return { total_count: 0, workflow_runs: [] };
    if (endpoint === `${root}/actions/runs/999`) return run;
    if (endpoint === `${root}/commits/${sha}`) return { sha };
    if (endpoint.includes('/runs/999/jobs?')) return { total_count: 1, jobs: [{ name: 'capture-and-accept', conclusion: 'skipped' }] };
    if (endpoint.includes('/runs/999/artifacts?')) return { total_count: 1, artifacts: [f.artifact] };
    if (endpoint === `${root}/actions/artifacts/77/zip`) return zip;
    throw Error('unexpected_test_endpoint');
  };
  const args = { api, profile: 'vip10', dateKey, now, fetchPublic: async url => ({ status: 200, url, text: async () => JSON.stringify({ code: 'VIP10' }) }) };
  const normal = await collectSite(args); assert.equal(normal.recoveryExecutions.length, 0); assert.equal(calls.some(c => c.endsWith('/zip')), false);
  const watcher = await collectSite({ ...args, includeRecoveryExecutions: true });
  assert.equal(watcher.run, null); assert.equal(watcher.captureRuns.length, 0);
  assert.equal(watcher.recoveryExecutions.length, 1); assert.equal(watcher.recoveryExecutionInventoryComplete, true);
  assert.equal(watcher.recoveryExecutions[0].sourceRunId, '123');
});

test('pagination refuses changed total rather than claiming a complete run inventory', async () => {
  const { inventory } = await import('../lib/github-watchdog-collector.mjs'); let page = 0;
  await assert.rejects(inventory(async () => ++page === 1 ? { total_count: 2, workflow_runs: [{ id: 1 }] } : { total_count: 1, workflow_runs: [] }, 'repos/owner/repo/runs', 'workflow_runs'), /changed_during/);
});
test('pagination refuses duplicate identities even if accumulated count equals total', async () => {
  const { inventory } = await import('../lib/github-watchdog-collector.mjs');
  await assert.rejects(inventory(async () => ({ total_count: 2, workflow_runs: [{ id: 1 }] }), 'repos/owner/repo/runs', 'workflow_runs'), /duplicate_identity/);
});
test('current attempt retained failure cannot borrow stale earlier-attempt diagnostics', async () => {
  const { retainedStageFailure, privateDiagnosticArtifactName } = await import('../lib/github-watchdog-collector.mjs');
  const run = { id: 123, run_attempt: 2, sourceAuthenticated: true, head_sha: sha, created_at: '2026-12-17T05:01:00Z' };
  const artifact = { name: privateDiagnosticArtifactName('vip10', run), expired: false, workflow_run: { id: 123, head_sha: sha } };
  const files = { 'private-results/vip10/123/runner-receipt.json': Buffer.from(JSON.stringify({ profileId: 'vip10', code: 'VIP10', dateKey, status: 'terminal_stop', reason: 'screenshot_capture_attempt_limit' })) };
  assert.equal(artifact.name, 'automated-checkout-private-vip10-123-attempt-2');
  assert.equal(retainedStageFailure('vip10', run, artifact, files).stage, 'evidence');
  assert.throws(() => retainedStageFailure('vip10', run, { ...artifact, name: 'automated-checkout-private-vip10-123' }, files));
});

for (const profile of Object.keys(SITES)) test(profile + ': timing acknowledgement binds exact current retry attempt without borrowing original archive', () => {
  const f = fixture(profile); f.run.run_attempt = 2;
  assert.throws(() => bindRecoveryExecution(profile, f.run, f.artifact, f.files()), /exact_site_checkpoint_artifact_required/);
  f.artifact.name += '-attempt-2';
  assert.equal(bindRecoveryExecution(profile, f.run, f.artifact, f.files()).executionConfirmed, false);
});
