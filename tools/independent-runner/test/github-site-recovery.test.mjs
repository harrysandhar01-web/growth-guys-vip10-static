import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reserveSiteRecovery, missedRunDecision } from '../lib/github-site-recovery.mjs';
import { siteRecoveryMain } from '../scripts/github-site-recovery.mjs';
import { recoveryPlan, SITES } from '../lib/github-watchdog.mjs';
import { SafeApiError } from '../lib/github-watchdog-storage.mjs';
const now = '2026-12-17T05:05:00.000Z', sha = 'a'.repeat(40), dateKey = '2026-12-16';
const base = { profile: 'vip10', dateKey, schedule: '5 4 * * *', now, runs: [], inventoryComplete: true, currentRecord: { code: 'VIP10', status: 'Verified at checkout', observed_at: '2026-12-16T05:26:00Z' }, merchantStop: { cleared: true } };
test('missed original tick can run only the existing same-date engine after authenticated security clearance', () => { const x = missedRunDecision(base); assert.equal(x.shouldRun, true); assert.equal(x.scheduledAt, '2026-12-17T04:01:00.000Z'); assert.equal(x.precisionGuaranteed, false); });
for (const [label, patch, reason] of [
  ['known403', { merchantStop: { cleared: false } }, 'known_HTTP403_security_stop_no_retry'],
  ['accepted same date', { currentRecord: { ...base.currentRecord, observed_at: '2026-12-17T05:02:00Z' } }, 'accepted_same_date_no_repeat'],
  ['production title case same date', { currentRecord: { ...base.currentRecord, status: 'Verified at Checkout', observed_at: '2026-12-17T05:02:00Z' } }, 'accepted_same_date_no_repeat'],
  ['newer accepted record after delayed tick', { now: '2026-12-18T05:05:00Z', runCreatedAt: '2026-12-17T04:05:00Z', currentRecord: { ...base.currentRecord, observed_at: '2026-12-18T04:06:00Z' } }, 'newer_accepted_record_no_repeat'],
  ['active original', { runs: [{ id: 1, status: 'queued' }] }, 'due_run_exists_no_full_run_retry'],
  ['failed original', { runs: [{ id: 1, status: 'completed', conclusion: 'failure' }] }, 'due_run_exists_no_full_run_retry'],
  ['partial inventory', { inventoryComplete: false }, 'complete_due_run_inventory_required'],
  ['other site', { currentRecord: { ...base.currentRecord, code: 'GROWTH10' } }, 'authoritative_same_site_current_record_required'],
  ['preflight', { schedule: '45 3 * * *' }, 'not_due'],
  ['future nominal', { now: '2026-12-17T04:00:00Z' }, 'not_due'],
]) test(`missed-run guard: ${label}`, () => assert.equal(missedRunDecision({ ...base, ...patch }).reason, reason));
test('primary uses identical security guard, not a merchant-security bypass', () => assert.equal(missedRunDecision({ ...base, schedule: '1 4 * * *', merchantStop: { cleared: false } }).shouldRun, false));
for (const profile of ['vip10', 'growth10']) test(`${profile} atomic reservation creates only own-repo ID/date ref before side effects`, async () => {
  const calls = []; const api = async (endpoint, options) => { calls.push([endpoint, options]); if (!options) throw new SafeApiError(404, 'GET'); return { ref: options.body.ref, object: { sha: options.body.sha } }; };
  const result = await reserveSiteRecovery({ api, profile, dateKey, kind: 'publication', sourceRunId: '123', sha });
  assert.equal(result.allowed, true); assert.equal(calls[1][1].body.ref, `refs/heads/automation-recovery/${profile}/${dateKey}/publication-123`); assert.ok(calls.every(([e]) => e.startsWith(`repos/${SITES[profile].repository}/`)));
});
test('existing reservation prevents retry after success, crash or ambiguous request', async () => {
  let writes = 0; const result = await reserveSiteRecovery({ api: async (_e, o) => { if (o) writes++; return {}; }, profile: 'vip10', dateKey, kind: 'publication', sourceRunId: '123', sha }); assert.equal(result.allowed, false); assert.equal(writes, 0);
});
test('reservation 403, conflict or uncertain response cannot authorize execution', async () => {
  for (const status of [403, 422, null]) { let writes = 0; const api = async (_e, o) => { if (!o) throw new SafeApiError(404, 'GET'); writes++; throw new SafeApiError(status, 'POST'); }; const x = await reserveSiteRecovery({ api, profile: 'vip10', dateKey, kind: 'publication', sourceRunId: '123', sha }); assert.equal(x.allowed, false); assert.equal(writes, 1); }
});
function context(profile = 'vip10') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'site-recovery-test-'));
  const env = { RUNNER_PROFILE: profile, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: SITES[profile].repository, GITHUB_REF: 'refs/heads/main', GITHUB_ACTOR: 'harrysandhar01-web', GITHUB_RUN_ID: '999', GITHUB_SHA: sha, GITHUB_EVENT_PATH: path.join(dir, 'event.json'), GITHUB_OUTPUT: path.join(dir, 'output'), RECOVERY_RECEIPT: path.join(dir, 'receipt.json') };
  fs.writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ schedule: '5 4 * * *' }));
  const self = { id: 999, repository: { full_name: env.GITHUB_REPOSITORY }, head_repository: { full_name: env.GITHUB_REPOSITORY }, head_branch: 'main', head_sha: sha, actor: { login: env.GITHUB_ACTOR }, triggering_actor: { login: env.GITHUB_ACTOR }, path: '.github/workflows/automated-checkout-accept.yml', event: 'schedule', created_at: now };
  return { dir, env, self };
}
function publicationObservation(profile) {
  const source = { profile, repository: SITES[profile].repository, runId: '123', sourceSha: sha, sourceAuthenticated: true };
  return { profile, dateKey, workflowActive: true, source, run: { id: 123, sourceAuthenticated: true, head_sha: sha, created_at: '2026-12-17T05:01:00Z', status: 'completed', conclusion: 'success' }, jobs: [{ name: 'capture-and-accept', conclusion: 'success' }], artifacts: [{ name: 'automated-checkout-acceptance', expired: false }], receipts: [], publicRecord: { ...base.currentRecord, code: SITES[profile].code }, acceptedReceipt: { validated: true, profile, sourceRunId: '123', sourceSha: sha, recordReference: `${profile}-event`, observedAt: '2026-12-17T05:03:00Z', screenshotSha256: 'b'.repeat(64) }, captureRuns: [{ id: 123 }], captureInventoryComplete: true, publisherInventoryComplete: true, publisherActive: false };
}
for (const profile of ['vip10', 'growth10']) test(`${profile} CLI reserves before authenticated exact publisher dispatch without merchant capture`, async () => {
  const { dir, env, self } = context(profile); const calls = [];
  try { const api = async (endpoint, options) => { calls.push([endpoint, options]); if (endpoint.endsWith('/runs/999')) return self; if (!options) throw new SafeApiError(404, 'GET'); return options.body?.ref ? { ref: options.body.ref, object: { sha: options.body.sha } } : {}; };
    const x = await siteRecoveryMain(env, { apiOverride: api, clock: () => now, collect: async args => { assert.equal(args.excludeRunId, '999'); return publicationObservation(profile); } });
    assert.deepEqual(calls.filter(c => c[1]).map(c => c[0].split('/').slice(-2).join('/')), ['git/refs', 'automated-checkout-publish.yml/dispatches']); assert.equal(x.shouldRun, false); assert.equal(x.merchantContacted, false); assert.equal(x.publicationRequest.status, 'API_accepted_execution_unconfirmed'); assert.deepEqual(calls.at(-1)[1].body, { ref: 'main', inputs: { source_run_id: '123' } });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('CLI known403 missing-run checkpoint makes zero write or merchant requests', async () => {
  const { dir, env, self } = context(); let writes = 0;
  env.GITHUB_STEP_SUMMARY = path.join(dir, 'summary');
  try { const x = await siteRecoveryMain(env, { apiOverride: async (_e, o) => { if (o) writes++; return self; }, clock: () => now, collect: async () => ({ profile: 'vip10', dateKey, run: null, captureRuns: [], captureInventoryComplete: true, publicRecord: base.currentRecord }) }); assert.equal(x.shouldRun, false); assert.equal(x.missedRunDecision.reason, 'known_HTTP403_security_stop_no_retry'); assert.match(fs.readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), /Checkout blocked/); assert.equal(writes, 0); assert.match(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8'), /should_run=false/); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('CLI durable reservation failure prevents publisher POST', async () => {
  const { dir, env, self } = context(); let posts = 0;
  try { const x = await siteRecoveryMain(env, { apiOverride: async (e, o) => { if (e.endsWith('/runs/999')) return self; if (!o) throw new SafeApiError(404, 'GET'); posts++; throw new SafeApiError(403, 'POST'); }, clock: () => now, collect: async () => publicationObservation('vip10') }); assert.equal(posts, 1); assert.equal(x.publicationRequest, undefined); assert.equal(x.reservation.allowed, false); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('committed exact automated event requests original failed publisher rerun, preserving public record ID', async () => {
  const { dir, env, self } = context(); const observation = publicationObservation('vip10'); observation.publicRecord = { code: 'VIP10', run_type: 'automated', evidence_event_key: 'vip10-event', observed_at: observation.acceptedReceipt.observedAt, evidence_sha256: observation.acceptedReceipt.screenshotSha256, record_reference: 'vip10-checkout-original-456' }; observation.publisherFailures = [{ id: '456', originalSourceRunId: '123', sourceAuthenticated: true }]; const calls = [];
  try { const x = await siteRecoveryMain(env, { apiOverride: async (e, o) => { calls.push([e,o]); if (e.endsWith('/runs/999')) return self; if (!o) throw new SafeApiError(404, 'GET'); return o.body?.ref ? { ref: o.body.ref, object: { sha: o.body.sha } } : {}; }, clock: () => now, collect: async () => observation }); assert.equal(x.publicationPlan.reuseCommittedEvent, true); assert.match(calls.at(-1)[0], /runs\/456\/rerun-failed-jobs$/); assert.equal(calls.at(-1)[1].body, undefined); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('manual or newer committed event never becomes automated recovery', () => {
  const o = publicationObservation('vip10'); const incident = { stage: 'publication', sourceRunId: '123', sourceSha: sha }; const currentRecord = { record_reference: 'manual', run_type: 'checkout', observed_at: o.acceptedReceipt.observedAt, evidence_event_key: o.acceptedReceipt.recordReference, evidence_sha256: o.acceptedReceipt.screenshotSha256 }; assert.equal(recoveryPlan({ profile: 'vip10', incident, source: o.source, acceptedReceipt: o.acceptedReceipt, currentRecord }).allowed, false);
});

test('malformed ref creation receipt consumes reservation uncertainty but never authorizes dispatch', async () => { const x = await reserveSiteRecovery({ api: async (_e,o) => { if(!o) throw new SafeApiError(404,'GET'); return {}; }, profile: 'vip10', dateKey, kind: 'publication', sourceRunId: '123', sha }); assert.equal(x.allowed,false); assert.equal(x.reason,'atomic_ref_receipt_unconfirmed_no_dispatch'); });

test('actual collector ignores completed skipped checkpoint and selects authenticated original capture lane', async () => {
  const { collectSite } = await import('../lib/github-watchdog-collector.mjs');
  const repo = SITES.vip10.repository, root = `repos/${repo}`;
  const workflow = { id: 7, path: '.github/workflows/automated-checkout-accept.yml', state: 'active' };
  const run = id => ({ id, workflow_id: 7, path: workflow.path, head_sha: sha, head_branch: 'main', actor: {login:'harrysandhar01-web'}, triggering_actor:{login:'harrysandhar01-web'}, repository:{full_name:repo,owner:{login:'harrysandhar01-web'}},head_repository:{full_name:repo},created_at: id===999 ? now : '2026-12-17T05:01:00Z',status:'completed',conclusion:'failure',event:'schedule' });
  let publicRequests = 0;
  const api = async e => {
    if(e===`${root}/actions/workflows/automated-checkout-accept.yml`) return workflow;
    if(e===`${root}/actions/workflows/automated-checkout-publish.yml`) return {id:8,path:'.github/workflows/automated-checkout-publish.yml',state:'active'};
    if(e.includes('/workflows/7/runs?')) return {total_count:2,workflow_runs:[run(999),run(123)]};
    if(e.includes('/workflows/8/runs?')) return {total_count:0,workflow_runs:[]};
    if(e===`${root}/actions/runs/999`) return run(999);
    if(e===`${root}/actions/runs/123`) return run(123);
    if(e===`${root}/commits/${sha}`) return {sha};
    if(e.includes('/runs/999/jobs?')) return {total_count:1,jobs:[{name:'capture-and-accept',conclusion:'skipped'}]};
    if(e.includes('/runs/123/jobs?')) return {total_count:1,jobs:[{name:'capture-and-accept',conclusion:'failure'}]};
    if(e.includes('/runs/123/artifacts?')) return {total_count:0,artifacts:[]};
    throw Error('unexpected_API_test_endpoint');
  };
  const x = await collectSite({api,profile:'vip10',dateKey,now,fetchPublic:async url=>{publicRequests++;return {status:200,url,text:async()=>JSON.stringify(base.currentRecord)};}});
  assert.equal(x.run.id,123);assert.equal(x.source.runId,'123');assert.equal(x.captureInventoryComplete,true);assert.deepEqual(x.captureRuns.map(r=>r.id),[123]);assert.equal(publicRequests,1);
});

test('original and retry publisher diagnostics use different attempt names with no archive overwrite', async () => {
  const { publicationArtifactName } = await import('../lib/github-watchdog-publication.mjs');
  assert.equal(publicationArtifactName('vip10',{id:456,run_attempt:1}),'automated-publication-receipts-vip10-456');
  assert.equal(publicationArtifactName('vip10',{id:456,run_attempt:2}),'automated-publication-receipts-vip10-456-attempt-2');
});
