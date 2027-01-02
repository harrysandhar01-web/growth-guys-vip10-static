import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { notifyIssue, SafeApiError } from '../lib/github-watchdog-storage.mjs';
import { OWNER, SUPERVISOR } from '../lib/github-watchdog.mjs';
import { watchdogMain } from '../scripts/github-watchdog.mjs';
// UTC fixture timestamps are retained observations/queue times, not a winter UTC-08 policy.
// Actual Vancouver is UTC-07 after March 8, 2026; see docs/vancouver-official-time-20261217.md.
const now = '2026-12-17T05:05:00Z';
const state = () => ({ schemaVersion: 1, profile: 'vip10', incidents: {}, recurringFailures: {}, notifications: [] });
const options = () => ({ store: { write: async () => {} }, state: state(), fingerprint: 'isolated-test', body: 'safe private body', title: 'safe private title', now });
const exhaustedOutcomes = async ({ dateKey }) => [{ dateKey, sourceRunId: null, sourceSha: null, checkpointRunId: '998', artifactId: 88, sourceAuthenticated: true, outcomeAuthenticated: true, outcome: { status: 'blocked_external_authorization_required', allAuthorizedMethodsExhausted: true, recoveryVerified: false, ownerAction: { code: 'merchant_authorization', evidence: 'retained_HTTP403_security_stop_no_retry', action: 'Obtain merchant confirmation resolving the retained security stop and provision current approved host access.' } } }];
test('crash after committed issue POST reconciles exact marker without replaying POST', async () => {
  let durable, writes = 0, posts = 0, marker;
  const x = options();
  const store = { write: async (_p, value) => { if (++writes === 2) throw new SafeApiError(409, 'PUT'); durable = structuredClone(value); } };
  const api = async (_e, opts) => {
    if (opts) { posts++; marker = opts.body.body; return { number: 88, html_url: `https://github.com/${SUPERVISOR}/issues/88` }; }
    return [{ number: 88, html_url: `https://github.com/${SUPERVISOR}/issues/88`, body: marker }];
  };
  await assert.rejects(notifyIssue({ ...x, store, api }), /409/);
  assert.equal(durable.notifications[0].status, 'reserved');
  const y = await notifyIssue({ ...x, state: durable, store: { write: async () => {} }, api });
  assert.equal(posts, 1); assert.equal(y.reconciled, true);
  assert.equal(y.state.notifications[0].status, 'API_accepted_owner_receipt_unconfirmed');
  assert.equal(y.state.notifications[0].ownerReceived, false);
});
test('explicit 429 refusal waits ten minutes and uses original retained payload on retry', async () => {
  let posts = 0, posted;
  const x = options(), api = async (_e, opts) => { posts++; posted = opts.body; if (posts === 1) throw new SafeApiError(429, 'POST'); return { number: 1, html_url: `https://github.com/${SUPERVISOR}/issues/1` }; };
  const a = await notifyIssue({ ...x, api });
  assert.equal(a.status, 'temporary_refusal_not_delivered');
  await notifyIssue({ ...x, state: a.state, api, now: '2026-12-17T05:14:00Z' }); assert.equal(posts, 1);
  const b = await notifyIssue({ ...x, state: a.state, api, title: 'must not replace original', body: 'must not replace original', now: '2026-12-17T05:15:00Z' });
  assert.equal(posts, 2); assert.equal(posted.title, x.title); assert.match(posted.body, /safe private body/);
  assert.equal(b.state.notifications[0].attempts, 2);
});
test('explicit refusal cannot retry beyond three durably reserved attempts', async () => {
  let posts = 0, current = state(); const x = options(), api = async () => { posts++; throw new SafeApiError(429, 'POST'); };
  for (const at of ['05:05', '05:15', '05:25', '05:35']) current = (await notifyIssue({ ...x, state: current, api, now: `2026-12-17T${at}:00Z` })).state;
  assert.equal(posts, 3); assert.equal(current.notifications[0].attempts, 3);
});
for (const status of [502, 503, 504, null]) test(`HTTP ${status} remains uncertain and cannot authorize a second create`, async () => {
  let posts = 0; const x = options(); const api = async (_e, opts) => { if (!opts) return []; posts++; throw new SafeApiError(status, 'POST'); };
  const a = await notifyIssue({ ...x, api }); assert.equal(a.status, 'failed_or_uncertain_no_duplicate');
  await notifyIssue({ ...x, state: a.state, api, now: '2026-12-17T05:25:00Z' }); assert.equal(posts, 1);
});
test('notification reconciliation ignores pull requests and lookalike issue URLs', async () => {
  const x = options(); x.state.notifications.push({ fingerprint: x.fingerprint, status: 'reserved' });
  const y = await notifyIssue({ ...x, api: async () => [{ number: 1, html_url: `https://github.com/${SUPERVISOR}/issues/1/forged`, body: `<!-- watchdog-notification:${x.fingerprint} -->` }, { number: 2, html_url: `https://github.com/${SUPERVISOR}/issues/2`, pull_request: {}, body: `<!-- watchdog-notification:${x.fingerprint} -->` }] });
  assert.equal(y.status, 'uncertain_no_duplicate_receipt_unconfirmed');
});
async function monitor(testFn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchdog-notification-recovery-'));
  const env = { WATCHDOG_MODE: 'monitor', WATCHDOG_ENABLED: 'true', WATCHDOG_NOTIFICATIONS_ENABLED: 'true', WATCHDOG_DATE: '2026-12-16', WATCHDOG_OUTPUT: path.join(dir, 'receipt.json'), GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: SUPERVISOR, GITHUB_REF: 'refs/heads/main', GITHUB_ACTOR: OWNER, GITHUB_RUN_ID: '999' };
  try { await testFn(env); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
test('notification persistence failure preserves original collection result, sends no fallback duplicate, and continues other site', async () => monitor(async env => {
  const states = new Map(), writes = [], posts = [];
  let vipWrites = 0;
  const result = await watchdogMain(env, {
    clock: () => now,
    collect: async ({ profile, dateKey, includeRecoveryExecutions }) => { assert.equal(includeRecoveryExecutions, true); return { profile, dateKey, workflowActive: true, run: null }; },
    collectOutcomes: exhaustedOutcomes,
    apiOverride: async (e, opts) => { assert.equal(opts.method, 'POST'); assert.ok(e.endsWith('/issues')); posts.push(e); return { number: posts.length, html_url: `https://github.com/${SUPERVISOR}/issues/${posts.length}` }; },
    storeOverride: {
      read: async p => states.get(p) || null,
      write: async (p, s) => { writes.push([p, structuredClone(s)]); if (p === 'vip10' && ++vipWrites === 3) throw new SafeApiError(409, 'PUT'); states.set(p, structuredClone(s)); return { stateCommitSha: 'state-commit' }; },
    },
  });
  assert.equal(posts.length, 2);
  assert.equal(result.exitCode, 1);
  assert.equal(result.receipt.sites.vip10.result.stage, 'schedule');
  assert.equal(result.receipt.sites.vip10.notification.status, 'private_notification_blocked');
  assert.equal(result.receipt.sites.growth10.notification.issueApiAccepted, true);
  assert.equal(Object.values(states.get('vip10').incidents).some(i => i.stage === 'authentication-or-storage'), false);
  assert.equal(writes.filter(([p]) => p === 'vip10').length, 3);
}));
test('private state reservation failure prevents issue POST without erasing result', async () => monitor(async env => {
  let posts = 0;
  const x = await watchdogMain(env, { clock: () => now, collect: async ({ profile, dateKey }) => ({ profile, dateKey, run: null }), apiOverride: async () => { posts++; }, storeOverride: { read: async () => null, write: async () => { throw new SafeApiError(409, 'PUT'); } } });
  assert.equal(posts, 0); assert.equal(x.exitCode, 1);
  assert.equal(x.receipt.sites.vip10.result.stage, 'schedule');
  assert.equal(x.receipt.sites.vip10.persistenceError, 'github_API_409_PUT');
}));

test('old ambiguous issue receipt read failure does not suppress a newly reserved incident notification', async () => monitor(async env => {
  const states = new Map(); let posts = 0;
  for (const profile of ['vip10', 'growth10']) states.set(profile, { ...state(), profile, notifications: [{ fingerprint: 'older-uncertain', status: 'reserved', attemptedAt: now }] });
  const x = await watchdogMain(env, {
    clock: () => now,
    collect: async ({ profile, dateKey }) => ({ profile, dateKey, run: null }),
    collectOutcomes: exhaustedOutcomes,
    storeOverride: { read: async p => structuredClone(states.get(p)), write: async (p, s) => { states.set(p, structuredClone(s)); return {}; } },
    apiOverride: async (_e, options) => { if (!options) throw new SafeApiError(403, 'GET'); posts++; return { number: posts, html_url: `https://github.com/${SUPERVISOR}/issues/${posts}` }; },
  });
  assert.equal(posts, 2); assert.equal(x.exitCode, 1);
  assert.equal(x.receipt.sites.vip10.notificationMaintenance[0].status, 'acknowledgement_maintenance_blocked');
  assert.equal(x.receipt.sites.vip10.notification.issueApiAccepted, true);
}));
test('scheduled monitor rejects a forged self-run identity before collecting or writing', async () => monitor(async env => {
  const event = path.join(path.dirname(env.WATCHDOG_OUTPUT), 'event.json'); fs.writeFileSync(event, JSON.stringify({ schedule: '5 5 * * *' }));
  let collections = 0, writes = 0;
  await assert.rejects(watchdogMain({ ...env, GITHUB_EVENT_NAME: 'schedule', GITHUB_EVENT_PATH: event, GITHUB_SHA: 'a'.repeat(40) }, {
    clock: () => now,
    collect: async () => { collections++; },
    storeOverride: { write: async () => writes++ },
    apiOverride: async () => ({ id: 999, repository: { full_name: SUPERVISOR }, head_repository: { full_name: SUPERVISOR }, head_branch: 'main', head_sha: 'a'.repeat(40), actor: { login: OWNER }, triggering_actor: { login: 'attacker' }, event: 'schedule', path: '.github/workflows/github-watchdog.yml' }),
  }), /self_run_identity_mismatch/);
  assert.equal(collections, 0); assert.equal(writes, 0);
}));
