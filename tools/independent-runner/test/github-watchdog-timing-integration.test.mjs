import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CHECKPOINTS, localTime, validDateKey, checkpointTiming, scheduledBusinessDate, classifySite, notificationBody, OWNER, SUPERVISOR, SITES } from '../lib/github-watchdog.mjs';
import { SEASONAL_CHECKPOINTS, vancouverLocalTime, validBusinessDate, seasonalCheckpointTiming, scheduledBusinessDateForRun, captureAt, SCHEDULE_POLICY } from '../lib/supervisor-window.mjs';
import { watchdogMain } from '../scripts/github-watchdog.mjs';
import { collectSite } from '../lib/github-watchdog-collector.mjs';
import { missedRunDecision } from '../lib/github-site-recovery.mjs';
import { resolveRunTiming } from '../scripts/resolve-run-timing.mjs';

// All APIs, site readbacks and collection are mocked. Timing follows actual Vancouver.
// Official source: https://www2.gov.bc.ca/gov/content/governments/celebrating-british-columbia/daylight-saving-time
const sha = 'a'.repeat(40);
const seasons = [
  { name: 'current winter', day: '2026-12-17', dateKey: '2026-12-17', hour: 5, offset: '-07:00' },
  { name: 'historical winter', day: '2026-01-17', dateKey: '2026-01-17', hour: 5, offset: '-08:00' },
  { name: 'summer', day: '2026-07-17', dateKey: '2026-07-17', hour: 4, offset: '-07:00' },
];
const cronAt = (day, schedule) => {
  const [minute, hour] = schedule.split(' ').map(Number);
  return `${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`;
};
function context(schedule, createdAt, mode = 'monitor') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'watchdog-seasonal-'));
  const env = { WATCHDOG_MODE: mode, WATCHDOG_ENABLED: 'true', WATCHDOG_NOTIFICATIONS_ENABLED: 'true', WATCHDOG_OUTPUT: path.join(dir, 'nested', 'receipt.json'), GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'schedule', GITHUB_EVENT_PATH: path.join(dir, 'event.json'), GITHUB_REPOSITORY: SUPERVISOR, GITHUB_REF: 'refs/heads/main', GITHUB_ACTOR: OWNER, GITHUB_SHA: sha, GITHUB_RUN_ID: '999' };
  // Event-file timestamps are not authenticated and must not select eligibility.
  fs.writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ schedule, scheduledAt: '1900-01-01T00:00:00Z' }));
  const self = { id: 999, repository: { full_name: SUPERVISOR }, head_repository: { full_name: SUPERVISOR }, head_sha: sha, head_branch: 'main', actor: { login: OWNER }, triggering_actor: { login: OWNER }, event: 'schedule', path: '.github/workflows/github-watchdog.yml', created_at: createdAt };
  return { dir, env, self };
}
function assertWritten(c, result) {
  assert.deepEqual(JSON.parse(fs.readFileSync(c.env.WATCHDOG_OUTPUT, 'utf8')), JSON.parse(JSON.stringify(result.receipt)));
  assert.equal(result.receipt.merchantContacted, false);
  assert.equal(result.receipt.productionRecordsModified, false);
  assert.equal(result.receipt.notificationDelivered, false);
  assert.equal(result.receipt.ownerReceived, false);
}

test('central timing APIs are the identical Vancouver helper exports, not a second authority', () => {
  assert.equal(CHECKPOINTS, SEASONAL_CHECKPOINTS);
  assert.equal(localTime, vancouverLocalTime);
  assert.equal(validDateKey, validBusinessDate);
  assert.equal(checkpointTiming, seasonalCheckpointTiming);
  assert.equal(scheduledBusinessDate, scheduledBusinessDateForRun);
  assert.equal(Object.keys(CHECKPOINTS).length, 14);
});

for (const season of seasons) {
  for (const [schedule, checkpoint] of Object.entries(CHECKPOINTS)) {
    const createdAt = cronAt(season.day, schedule);
    const expected = checkpointTiming({ schedule, runCreatedAt: createdAt, executionAt: createdAt });
    const expectedHour = ['preflight', 'readiness'].includes(checkpoint) ? season.hour - 1 : season.hour;
    assert.equal(expected.shouldRun, Number(schedule.split(' ')[1]) === expectedHour);
    for (const mode of ['audit', 'monitor']) test(`${season.name} ${mode} ${schedule}: ${expected.shouldRun ? 'active checkpoint collects both sites' : 'inactive candidate is timing-only before all side effects'}`, async () => {
      const c = context(schedule, createdAt, mode);
      const calls = [], collections = [], outcomeCollections = [], reads = [], writes = [];
      try {
        const x = await watchdogMain(c.env, {
          clock: () => createdAt,
          apiOverride: async (endpoint, options) => { calls.push(endpoint); assert.equal(options, undefined); assert.equal(endpoint, `repos/${SUPERVISOR}/actions/runs/999`); return c.self; },
          collect: async ({ profile, dateKey, includeRecoveryExecutions }) => { collections.push(profile); assert.equal(dateKey, season.dateKey); assert.equal(includeRecoveryExecutions, true); assert.equal(expected.shouldRun, true); return { profile, dateKey, run: null }; },
          collectOutcomes: async ({ profile }) => { outcomeCollections.push(profile); assert.equal(expected.shouldRun, true); return []; },
          storeOverride: { read: async profile => { reads.push(profile); assert.equal(expected.shouldRun, true); return null; }, write: async (profile, state) => { writes.push(profile); assert.equal(expected.shouldRun, true); assert.equal(state.profile, profile); return { status: 'mock_durable_state' }; } },
        });
        assert.equal(x.exitCode, 0); assertWritten(c, x);
        assert.deepEqual(calls, [`repos/${SUPERVISOR}/actions/runs/999`]);
        assert.equal(x.receipt.timing.shouldRun, expected.shouldRun);
        assert.equal(x.receipt.timing.checkpoint, checkpoint);
        assert.equal(x.receipt.timing.dateKey, season.dateKey);
        assert.equal(x.receipt.timing.scheduledAt, captureAt(season.dateKey));
        assert.equal(x.receipt.timing.offsetPolicy, SCHEDULE_POLICY);
        assert.ok(['America/Vancouver', 'official_BC_Pacific_2026_override_outdated_iana'].includes(x.receipt.timing.timezoneRuleSource));
        if (!expected.shouldRun) {
          assert.equal(x.receipt.status, 'inactive_seasonal_schedule_candidate');
          assert.equal(x.receipt.timing.reason, 'inactive_seasonal_schedule_candidate');
          assert.equal(x.receipt.timingOnly, true); assert.deepEqual(x.receipt.sites, {});
          assert.deepEqual([collections, outcomeCollections, reads, writes], [[], [], [], []]);
        } else {
          assert.deepEqual(collections, Object.keys(SITES));
          assert.deepEqual(reads, mode === 'monitor' ? Object.keys(SITES) : []);
          assert.deepEqual(writes, mode === 'monitor' ? Object.keys(SITES) : []);
          assert.deepEqual(outcomeCollections, mode === 'monitor' ? Object.keys(SITES) : []);
          assert.equal(x.receipt.status, 'diagnostic_completed_not_checkout_acceptance');
        }
      } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
    });
  }
  test(`${season.name}: central due boundary, primary resolver and missed-run recovery use the same Toronto 00:01 instant`, () => {
    const at = captureAt(season.dateKey), before = new Date(Date.parse(at) - 1).toISOString();
    for (const profile of Object.keys(SITES)) {
      const classify = now => classifySite({ profile, dateKey: season.dateKey, checkpoint: 'missed-start', run: null, now });
      assert.equal(classify(before).condition, 'not-due'); assert.equal(classify(before).material, false);
      assert.equal(classify(at).condition, 'missing');
      const recovery = missedRunDecision({ profile, dateKey: season.dateKey, schedule: `5 ${season.hour} * * *`, now: cronAt(season.day, `5 ${season.hour} * * *`), runs: [], inventoryComplete: true, currentRecord: { code: SITES[profile].code, status: 'Verified at checkout', observed_at: '2026-01-01T12:00:00Z' }, merchantStop: { cleared: true } });
      assert.equal(recovery.shouldRun, true); assert.equal(recovery.scheduledAt, at);
    }
    const c = context(`1 ${season.hour} * * *`, at, 'audit');
    try {
      const r = resolveRunTiming({ ...c.env, TIMING_RECEIPT: path.join(c.dir, 'primary.json') }, { getRun: () => c.self, clock: () => at });
      assert.equal(r.shouldRun, true); assert.equal(r.scheduledAt, at); assert.equal(r.dateKey, season.dateKey); assert.equal(r.observationTimestamp, null);
      assert.equal(scheduledBusinessDate({ created_at: before }), new Date(Date.parse(`${season.dateKey}T12:00:00Z`) - 86400000).toISOString().slice(0, 10));
      assert.equal(scheduledBusinessDate({ created_at: at }), season.dateKey);
    } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
  });
  test(`${season.name}: notification copy reports actual offset and discloses the official rule source`, () => {
    const body = notificationBody({ profile: 'vip10', dateKey: season.dateKey, checkpoint: 'material-failure', now: cronAt(season.day, `5 ${season.hour} * * *`), result: { stage: 'merchant-authorization', condition: 'blocked', reason: 'retained_stop' }, diagnosticUrl: `https://github.com/${SUPERVISOR}/actions/runs/999` });
    assert.ok(body.includes(`${season.name === 'current winter' ? 22 : 21}:05:00${season.offset}`)); assert.ok(body.includes(SCHEDULE_POLICY));
    assert.match(body, /rule source (?:America\/Vancouver|official_BC_Pacific_2026_override_outdated_iana)/);
    assert.ok(body.includes('https://www2.gov.bc.ca/gov/content/governments/celebrating-british-columbia/daylight-saving-time')); assert.doesNotMatch(body, /owner seasonal policy|not a claim about current B\.C\. law|Los_Angeles|owner_fixed_UTC/);
  });
}

for (const [schedule, createdAt, executionAt, active, dateKey] of [
  ['5 5 * * *', '2026-12-17T06:00:00Z', '2026-12-18T09:00:00Z', true, '2026-12-17'],
  ['5 4 * * *', '2026-12-17T05:06:00Z', '2026-12-18T04:05:00Z', false, '2026-12-17'],
  ['5 5 * * *', '2026-03-08T05:06:00Z', '2026-03-09T15:00:00Z', true, '2026-03-08'],
  ['5 4 * * *', '2026-11-01T04:06:00Z', '2026-11-02T15:00:00Z', true, '2026-11-01'],
]) test(`authenticated nominal eligibility survives queue/UTC/local/March-transition rollover: ${schedule} ${createdAt}`, async () => {
  const c = context(schedule, createdAt, 'audit'); let collections = 0;
  try {
    const x = await watchdogMain(c.env, { clock: () => executionAt, apiOverride: async () => c.self, collect: async ({ profile, dateKey: intended }) => { collections++; assert.equal(intended, dateKey); return { profile, dateKey: intended, run: null }; } });
    assertWritten(c, x); assert.equal(x.receipt.timing.shouldRun, active); assert.equal(x.receipt.timing.dateKey, dateKey);
    assert.equal(collections, active ? 2 : 0); assert.equal(x.receipt.timing.precisionGuaranteed, false);
    assert.equal(x.receipt.timing.nominalBasis, 'most_recent_cron_tick_before_api_run_created_at');
    assert.ok(x.receipt.timing.delaySeconds > 0);
    if (active) assert.notEqual(x.receipt.timing.executionDateKey, dateKey);
  } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});

for (const season of seasons) test(`${season.name}: central real collector binds each due original while excluding a previous-date run (all HTTP mocked)`, async () => {
  const c = context(`15 ${season.hour} * * *`, cronAt(season.day, `15 ${season.hour} * * *`), 'audit');
  const sourceAt = cronAt(season.day, `2 ${season.hour} * * *`), executionAt = new Date(Date.parse(sourceAt) + 86400000 + 5 * 3600000).toISOString();
  const calls = [], snapshots = new Map(), publicReads = [];
  try {
    const api = async (endpoint, options) => {
      calls.push(endpoint); assert.equal(options, undefined);
      assert.doesNotMatch(endpoint, /\/dispatches|\/rerun|\/issues|\/git\/|growthguys\.com/);
      if (endpoint === `repos/${SUPERVISOR}/actions/runs/999`) return c.self;
      const profile = Object.keys(SITES).find(p => endpoint.startsWith(`repos/${SITES[p].repository}/`));
      assert.ok(profile, endpoint);
      const root = `repos/${SITES[profile].repository}`, id = profile === 'vip10' ? 123 : 124;
      const run = { id, repository: { full_name: SITES[profile].repository, owner: { login: OWNER } }, head_repository: { full_name: SITES[profile].repository }, head_sha: sha, actor: { login: OWNER }, triggering_actor: { login: OWNER }, head_branch: 'main', workflow_id: 7, event: 'schedule', path: '.github/workflows/automated-checkout-accept.yml', created_at: sourceAt, run_started_at: sourceAt, status: 'completed', conclusion: 'failure' };
      if (endpoint.endsWith('/automated-checkout-accept.yml')) return { id: 7, path: run.path, state: 'active' };
      if (endpoint.endsWith('/automated-checkout-publish.yml')) return { id: 8, path: '.github/workflows/automated-checkout-publish.yml', state: 'active' };
      if (endpoint.includes('/workflows/7/runs?')) return { total_count: 2, workflow_runs: [run, { ...run, id: 321, created_at: new Date(Date.parse(sourceAt) - 86400000).toISOString() }] };
      if (endpoint.includes('/workflows/8/runs?')) return { total_count: 0, workflow_runs: [] };
      if (endpoint === `${root}/actions/runs/${id}`) return run;
      if (endpoint === `${root}/commits/${sha}`) return { sha };
      if (endpoint.includes(`/runs/${id}/jobs?`)) return { total_count: 1, jobs: [{ id: 1, name: 'capture-and-accept', conclusion: 'failure', steps: [{ name: 'Install browser startup', conclusion: 'failure' }] }] };
      if (endpoint.includes(`/runs/${id}/artifacts?`)) return { total_count: 0, artifacts: [] };
      throw Error('unexpected_mock_endpoint');
    };
    const x = await watchdogMain(c.env, { apiOverride: api, clock: () => executionAt, collect: async args => {
      const result = await collectSite({ ...args, fetchPublic: async url => {
        publicReads.push(url); assert.equal(new URL(url).origin, SITES[args.profile].origin);
        return { status: 200, url, text: async () => JSON.stringify({ code: SITES[args.profile].code, observed_at: '2026-01-01T12:00:00Z' }) };
      } });
      snapshots.set(args.profile, structuredClone(result.run)); return result;
    } });
    assert.equal(x.exitCode, 0); assertWritten(c, x); assert.equal(x.receipt.timing.dateKey, season.dateKey);
    assert.equal(publicReads.length, 2); assert.equal(calls.some(e => e.includes('/runs/321')), false);
    for (const profile of Object.keys(SITES)) {
      assert.equal(x.receipt.sites[profile].result.stage, 'browser-startup');
      assert.equal(x.receipt.sites[profile].source.sourceAuthenticated, true);
      assert.equal(snapshots.get(profile).created_at, sourceAt); assert.equal(snapshots.get(profile).run_started_at, sourceAt);
      assert.equal(scheduledBusinessDate(snapshots.get(profile)), season.dateKey);
    }
  } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});

test('central date inference retains explicit nominal provenance and rejects conflicting dates without rewriting source', () => {
  const run = { created_at: '2026-12-18T09:00:00Z', scheduled_at: '2026-12-17T05:01:00Z', date_key: '2026-12-17' }, saved = JSON.stringify(run);
  assert.equal(scheduledBusinessDate(run), '2026-12-17'); assert.equal(JSON.stringify(run), saved);
  assert.throws(() => scheduledBusinessDate({ ...run, date_key: '2026-12-18' }), /nominal_business_date_mismatch/);
  assert.throws(() => scheduledBusinessDate({ ...run, scheduled_at: '2026-12-17T04:01:00Z' }), /nominal_schedule_identity_mismatch/);
  assert.equal(scheduledBusinessDate({ schedule: '45 3 * * *', created_at: '2026-12-17T03:45:00Z' }), '2026-12-17');
  for (const value of ['2026-02-30', '2026-13-01', '', null]) assert.throws(() => validDateKey(value), /invalid_business_date/);
});

for (const [name, patch] of [
  ['run id', { id: 998 }], ['repository', { repository: { full_name: 'attacker/repo' } }], ['head repository', { head_repository: { full_name: 'attacker/repo' } }], ['SHA', { head_sha: 'b'.repeat(40) }], ['branch', { head_branch: 'other' }], ['actor', { actor: { login: 'attacker' } }], ['triggering actor', { triggering_actor: { login: 'attacker' } }], ['event', { event: 'workflow_dispatch' }], ['workflow', { path: '.github/workflows/other.yml' }], ['missing API timestamp', { created_at: undefined }],
]) test(`inactive cron still fails closed for forged/missing authenticated self identity: ${name}`, async () => {
  const c = context('5 5 * * *', '2026-12-17T05:05:00Z'); let touched = 0;
  try {
    await assert.rejects(watchdogMain(c.env, { clock: () => '2026-12-17T05:05:00Z', apiOverride: async () => ({ ...c.self, ...patch }), collect: async () => { touched++; }, collectOutcomes: async () => { touched++; }, storeOverride: { read: async () => { touched++; }, write: async () => { touched++; } } }), /watchdog_self_run_identity_mismatch|invalid_window_timestamp/);
    assert.equal(touched, 0); assert.equal(fs.existsSync(c.env.WATCHDOG_OUTPUT), false);
  } finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
});

test('unknown cron and backwards chronology cannot become active or inactive success receipts', async () => {
  for (const [schedule, executionAt, error] of [['6 5 * * *', '2026-12-17T05:06:00Z', /unsupported_checkpoint_cron/], ['5 5 * * *', '2026-12-17T05:04:00Z', /invalid_window_chronology/]]) {
    const c = context(schedule, '2026-12-17T05:05:00Z');
    try { await assert.rejects(watchdogMain(c.env, { clock: () => executionAt, apiOverride: async () => c.self, collect: async () => assert.fail('must not collect') }), error); assert.equal(fs.existsSync(c.env.WATCHDOG_OUTPUT), false); }
    finally { fs.rmSync(c.dir, { recursive: true, force: true }); }
  }
});
