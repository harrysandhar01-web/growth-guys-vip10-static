import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { vancouverLocalTime, vancouverDateKey, vancouverScheduledAt, validBusinessDate, PRIMARY_SCHEDULES, SEASONAL_CHECKPOINTS, seasonalCheckpointTiming, scheduledBusinessDateForRun, SCHEDULE_POLICY, OFFICIAL_TIME_SOURCE } from '../lib/supervisor-window.mjs';
import { resolveRunTiming } from '../scripts/resolve-run-timing.mjs';
import { missedRunDecision } from '../lib/github-site-recovery.mjs';

// Official source: https://www2.gov.bc.ca/gov/content/governments/celebrating-british-columbia/daylight-saving-time
// Final spring-forward March 8, 2026; Vancouver stays UTC-07 after that instant.
for (const [at, local, offset] of [
  ['2026-01-18T05:01:00Z', '2026-01-17T21:01:00-08:00', -480],
  ['2026-12-18T04:01:00Z', '2026-12-17T21:01:00-07:00', -420],
  ['2026-07-18T04:01:00Z', '2026-07-17T21:01:00-07:00', -420],
  ['2026-03-08T09:59:59Z', '2026-03-08T01:59:59-08:00', -480],
  ['2026-03-08T10:00:00Z', '2026-03-08T03:00:00-07:00', -420],
  ['2026-11-01T08:59:59Z', '2026-11-01T01:59:59-07:00', -420],
  ['2026-11-01T09:00:00Z', '2026-11-01T02:00:00-07:00', -420],
  ['2027-01-01T06:59:59Z', '2026-12-31T23:59:59-07:00', -420],
  ['2027-01-01T07:00:00Z', '2027-01-01T00:00:00-07:00', -420],
]) test(`actual Vancouver wall time at ${at}`, () => {
  const p = vancouverLocalTime(at);
  assert.equal(p.local, local); assert.equal(p.offsetMinutes, offset); assert.equal(p.timezone, 'America/Vancouver'); assert.equal(p.offsetPolicy, SCHEDULE_POLICY);
  assert.ok(['America/Vancouver', 'official_BC_Pacific_2026_override_outdated_iana'].includes(p.timezoneRuleSource)); assert.equal(p.officialTimeSource, OFFICIAL_TIME_SOURCE);
});
test('timezone resolution does not mutate original timestamp or Date', () => {
  const observedAt = '2026-12-17T07:55:00.123Z', date = new Date(observedAt), saved = date.toISOString();
  vancouverLocalTime(date); vancouverDateKey(observedAt); vancouverScheduledAt('2026-12-16');
  assert.equal(date.toISOString(), saved); assert.equal(observedAt, '2026-12-17T07:55:00.123Z');
});
test('invalid dates and historical nonunique DST wall times fail closed; November 2026 is unambiguous', () => {
  for (const key of ['2026-02-30', '2026-13-01', '', null, '2026-1-01']) assert.throws(() => validBusinessDate(key), /invalid_business_date/);
  assert.equal(validBusinessDate('2028-02-29'), '2028-02-29');
  for (const input of ['2026-12-17T25:01:00Z', '2026-12-17T05:61:00Z', '2026-12-17T05:01:00+99:00', '2026-12-17T05:01:00', Infinity, NaN, false]) assert.throws(() => vancouverLocalTime(input), /invalid_window_timestamp/);
  assert.throws(() => vancouverScheduledAt('2026-03-08', { hour: 2, minute: 30 }), /nonexistent_schedule_wall_time/);
  assert.throws(() => vancouverScheduledAt('2025-11-02', { hour: 1, minute: 30 }), /ambiguous_schedule_wall_time/);
  assert.equal(vancouverScheduledAt('2026-11-01', { hour: 1, minute: 30 }), '2026-11-01T08:30:00.000Z');
  assert.equal(vancouverScheduledAt('2026-11-01', { hour: 2, minute: 30 }), '2026-11-01T09:30:00.000Z');
  assert.throws(() => vancouverScheduledAt('2026-12-17', { hour: 25 }), /invalid_schedule_wall_time/);
});
for (const [date, expectedDate, activeHour, inactiveHour] of [['2026-01-17', '2026-01-16', 5, 4], ['2026-12-17', '2026-12-16', 4, 5], ['2026-07-17', '2026-07-16', 4, 5]]) {
  for (const checkpoint of new Set(Object.values(SEASONAL_CHECKPOINTS))) test(`${date} ${checkpoint} has one active and one harmless inactive cron`, () => {
    const crons = Object.entries(SEASONAL_CHECKPOINTS).filter(([, name]) => name === checkpoint).map(([cron]) => cron);
    assert.equal(crons.length, 2);
    const results = crons.map(schedule => {
      const [minute, hour] = schedule.split(' ').map(Number);
      const at = `${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00Z`;
      return seasonalCheckpointTiming({ schedule, runCreatedAt: at, executionAt: at });
    });
    assert.equal(results.filter(r => r.shouldRun).length, 1);
    assert.ok(results.every(r => r.dateKey === expectedDate));
    assert.equal(results.find(r => r.shouldRun).inferredNominalAt.slice(11, 13), String(checkpoint === 'preflight' || checkpoint === 'readiness' ? activeHour - 1 : activeHour).padStart(2, '0'));
    assert.equal(results.find(r => !r.shouldRun).reason, 'inactive_seasonal_schedule_candidate');
    assert.equal(results.find(r => !r.shouldRun).inferredNominalAt.slice(11, 13), String(checkpoint === 'preflight' || checkpoint === 'readiness' ? inactiveHour - 1 : inactiveHour).padStart(2, '0'));
  });
}
test('late checkpoint uses original cron date, not execution date', () => {
  const r = seasonalCheckpointTiming({ schedule: '5 4 * * *', runCreatedAt: '2026-12-17T06:00:00Z', executionAt: '2026-12-18T09:00:00Z' });
  assert.equal(r.shouldRun, true); assert.equal(r.dateKey, '2026-12-16'); assert.equal(r.executionDateKey, '2026-12-18'); assert.equal(r.scheduledAt, '2026-12-17T04:01:00.000Z'); assert.equal(r.inferredNominalAt, '2026-12-17T04:05:00.000Z'); assert.equal(r.precisionGuaranteed, false);
});
test('latest due date inference switches at exact local 21:01, not UTC midnight', () => {
  for (const [created_at, expected] of [['2026-12-18T04:00:59Z', '2026-12-16'], ['2026-12-18T04:01:00Z', '2026-12-17'], ['2026-12-18T23:59:59Z', '2026-12-17'], ['2026-07-18T04:00:59Z', '2026-07-16'], ['2026-07-18T04:01:00Z', '2026-07-17'], ['2026-01-18T05:00:59Z', '2026-01-16'], ['2026-01-18T05:01:00Z', '2026-01-17']]) assert.equal(scheduledBusinessDateForRun({ created_at }), expected);
  assert.equal(scheduledBusinessDateForRun({ schedule: '45 3 * * *', created_at: '2026-12-18T03:45:00Z' }), '2026-12-17');
  assert.equal(scheduledBusinessDateForRun({ date_key: '2026-12-16', created_at: '2026-12-20T04:00:00Z' }), '2026-12-16');
  assert.equal(scheduledBusinessDateForRun({ scheduled_at: '2026-12-17T04:01:00Z', date_key: '2026-12-16' }), '2026-12-16');
  assert.throws(() => scheduledBusinessDateForRun({ scheduled_at: '2026-12-17T04:01:00Z', date_key: '2026-12-17' }), /nominal_business_date_mismatch/);
});
function timingContext(schedule = '1 4 * * *') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vancouver-timing-'));
  const env = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'schedule', GITHUB_RUN_ID: '123', GITHUB_REPOSITORY: 'owner/site', GITHUB_EVENT_PATH: path.join(dir, 'event.json'), TIMING_RECEIPT: path.join(dir, 'receipt.json'), GITHUB_OUTPUT: path.join(dir, 'output') };
  fs.writeFileSync(env.GITHUB_EVENT_PATH, JSON.stringify({ schedule, scheduledAt: '1900-01-01T00:00:00Z' }));
  const run = { id: 123, repository: { full_name: 'owner/site' }, event: 'schedule', created_at: '2026-12-17T05:02:00Z', run_started_at: '2026-12-18T09:00:00Z' };
  return { dir, env, run };
}
test('resolver preserves real GitHub dates and emits no synthetic observation', () => {
  const { dir, env, run } = timingContext();
  try {
    const r = resolveRunTiming(env, { getRun: (repository, id) => { assert.equal(repository, 'owner/site'); assert.equal(id, '123'); return run; }, clock: () => '2026-12-18T09:01:00Z' });
    assert.equal(r.shouldRun, true); assert.equal(r.dateKey, '2026-12-16'); assert.equal(r.executionAt, '2026-12-18T09:01:00.000Z'); assert.equal(r.apiRunStartedAt, run.run_started_at); assert.equal(r.observationTimestamp, null); assert.equal(r.runCreatedAtBasis, 'authenticated_github_run_API');
    assert.deepEqual(JSON.parse(fs.readFileSync(env.TIMING_RECEIPT, 'utf8')), r);
    assert.match(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8'), /should_run=true\ndate_key=2026-12-16\nscheduled_at=2026-12-17T04:01:00.000Z\ndeadline_missed=true/);
    assert.equal(run.created_at, '2026-12-17T05:02:00Z');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('resolver skips inactive cron even after queue reaches active local time', () => {
  const { dir, env, run } = timingContext('1 5 * * *');
  try { const r = resolveRunTiming(env, { getRun: () => run, clock: () => '2026-12-18T04:01:00Z' }); assert.equal(r.shouldRun, false); assert.match(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8'), /should_run=false/); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
test('resolver fails closed for missing API dates, mismatched identity or unauthenticated schedule', () => {
  const { dir, env, run } = timingContext();
  try {
    for (const patch of [{ id: 999 }, { repository: { full_name: 'other/site' } }, { event: 'push' }]) assert.throws(() => resolveRunTiming(env, { getRun: () => ({ ...run, ...patch }) }), /github_run_provenance_mismatch/);
    assert.throws(() => resolveRunTiming(env, { getRun: () => ({ ...run, created_at: undefined }) }), /invalid_window_timestamp/);
    assert.throws(() => resolveRunTiming({ ...env, GITHUB_ACTIONS: 'false' }), /authenticated_schedule_run_required/);
    assert.equal(fs.existsSync(env.TIMING_RECEIPT), false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
const recovery = { profile: 'vip10', dateKey: '2026-12-16', schedule: '5 4 * * *', now: '2026-12-17T05:05:00Z', runs: [], inventoryComplete: true, currentRecord: { code: 'VIP10', status: 'Verified at checkout', observed_at: '2026-12-16T05:26:00Z' }, merchantStop: { cleared: true } };
test('current winter missed-run recovery resolves exact 04:01 UTC and retains evidence', () => {
  const saved = JSON.stringify(recovery.currentRecord), r = missedRunDecision(recovery);
  assert.equal(r.shouldRun, true); assert.equal(r.scheduledAt, '2026-12-17T04:01:00.000Z'); assert.equal(JSON.stringify(recovery.currentRecord), saved);
  assert.equal(missedRunDecision({ ...recovery, now: '2026-12-18T09:00:00Z', runCreatedAt: recovery.now }).shouldRun, true);
});
test('inactive recovery candidates cannot start duplicate observation', () => {
  for (const schedule of ['1 5 * * *', '5 5 * * *']) assert.equal(missedRunDecision({ ...recovery, schedule }).reason, 'inactive_seasonal_schedule_candidate');
  assert.equal(missedRunDecision({ ...recovery, now: '2026-12-17T04:00:59Z' }).reason, 'not_due');
  assert.equal(missedRunDecision({ ...recovery, currentRecord: { ...recovery.currentRecord, observed_at: '2026-12-17T05:02:00Z' } }).reason, 'accepted_same_date_no_repeat');
  assert.equal(missedRunDecision({ ...recovery, runs: [{ id: 123, status: 'queued' }] }).reason, 'due_run_exists_no_full_run_retry');
  assert.equal(missedRunDecision({ ...recovery, merchantStop: { cleared: false } }).reason, 'known_HTTP403_security_stop_no_retry');
});
test('summer recovery uses 04:01 UTC and invalid now is not mistaken for lateness', () => {
  const r = missedRunDecision({ ...recovery, dateKey: '2026-07-16', currentRecord: { ...recovery.currentRecord, observed_at: '2026-07-16T04:05:00Z' }, schedule: '5 4 * * *', now: '2026-07-17T04:05:00Z' });
  assert.equal(r.shouldRun, true); assert.equal(r.scheduledAt, '2026-07-17T04:01:00.000Z');
  assert.throws(() => missedRunDecision({ ...recovery, now: 'bad-date' }), /invalid_window_timestamp/);
  assert.deepEqual(PRIMARY_SCHEDULES, ['1 4 * * *', '1 5 * * *']);
});

test('every 2026 business date has exactly one eligible primary cron, including transition dates', async () => {
  const { scheduledRunDecision } = await import('../lib/supervisor-window.mjs');
  for (let day = new Date('2026-01-01T12:00:00Z'); day < new Date('2027-01-01T12:00:00Z'); day.setUTCDate(day.getUTCDate() + 1)) {
    const businessDate = day.toISOString().slice(0, 10);
    const utcDay = new Date(day); utcDay.setUTCDate(utcDay.getUTCDate() + 1);
    const results = PRIMARY_SCHEDULES.map(schedule => {
      const at = new Date(utcDay); at.setUTCHours(Number(schedule.split(' ')[1]), 1, 0, 0);
      return scheduledRunDecision({ eventName: 'schedule', schedule, runCreatedAt: at, executionAt: at });
    });
    assert.equal(results.filter(r => r.shouldRun).length, 1, businessDate);
    assert.equal(results.find(r => r.shouldRun).scheduledAt, vancouverScheduledAt(businessDate), businessDate);
    assert.ok(results.every(r => r.dateKey === businessDate), businessDate);
    const expectedHour = businessDate < '2026-03-08' ? '05' : '04';
    assert.equal(results.find(r => r.shouldRun).scheduledAt.slice(11, 13), expectedHour, businessDate);
  }
});
test('explicit UTC offsets and numeric epochs resolve to the same instant without host-local dependence', () => {
  const at = '2026-12-17T21:01:00-08:00';
  const expected = vancouverLocalTime('2026-12-18T05:01:00Z');
  assert.equal(expected.local, '2026-12-17T22:01:00-07:00');
  assert.deepEqual(vancouverLocalTime(at), expected);
  assert.deepEqual(vancouverLocalTime(Date.parse(at)), expected);
});

for (const [schedule, runCreatedAt, executionAt, dateKey] of [
  ['1 5 * * *', '2026-03-08T05:02:00Z', '2026-03-09T15:00:00Z', '2026-03-07'],
  ['1 4 * * *', '2026-11-01T04:02:00Z', '2026-11-02T15:00:00Z', '2026-10-31'],
]) test(`delayed execution across March transition or unchanged November clock preserves nominal eligibility ${dateKey}`, async () => {
  const { scheduledRunDecision } = await import('../lib/supervisor-window.mjs');
  const r = scheduledRunDecision({ eventName: 'schedule', schedule, runCreatedAt, executionAt });
  assert.equal(r.shouldRun, true); assert.equal(r.dateKey, dateKey); assert.equal(r.deadlineMissed, true); assert.notEqual(r.executionDateKey, dateKey);
});
test('site lanes do not share timing state or consume each other recovery eligibility', () => {
  const vip = missedRunDecision({ ...recovery, runs: [{ id: 123, status: 'queued' }] });
  const growth = missedRunDecision({ ...recovery, profile: 'growth10', currentRecord: { ...recovery.currentRecord, code: 'GROWTH10' } });
  assert.equal(vip.shouldRun, false); assert.equal(growth.shouldRun, true); assert.equal(growth.scheduledAt, '2026-12-17T04:01:00.000Z');
});

test('isolated obsolete ICU formatter uses official override only from March 8 10:00Z and discloses its source', () => {
  // Simulate obsolete Vancouver data without mutating Intl in this test process
  // and without substituting another region's timezone. UTC formatting stays native.
  const helper = new URL('../lib/supervisor-window.mjs', import.meta.url).href;
  const script = `
    import assert from 'node:assert/strict';
    const NativeFormatter = Intl.DateTimeFormat;
    const zones = [];
    let frozenStandardTime = false;
    Intl.DateTimeFormat = function(locale, options) {
      zones.push(options.timeZone);
      if (options.timeZone !== 'America/Vancouver') return new NativeFormatter(locale, options);
      const utc = new NativeFormatter(locale, { ...options, timeZone: 'UTC' });
      return { formatToParts(date) {
        const ms = new Date(date).getTime();
        const daylight = !frozenStandardTime && ms >= Date.parse('2026-03-08T10:00:00Z') && ms < Date.parse('2026-11-01T09:00:00Z');
        const offset = daylight ? 420 : 480;
        return utc.formatToParts(new Date(ms - offset * 60000)).map(p => p.type === 'timeZoneName' ? { ...p, value: daylight ? 'GMT-07:00' : 'GMT-08:00' } : p);
      } };
    };
    const h = await import(${JSON.stringify(helper)});
    const cases = [
      ['2026-01-18T05:01:00Z', '2026-01-17T21:01:00-08:00', 'America/Vancouver'],
      ['2026-03-08T09:59:59Z', '2026-03-08T01:59:59-08:00', 'America/Vancouver'],
      ['2026-03-08T10:00:00Z', '2026-03-08T03:00:00-07:00', 'America/Vancouver'],
      ['2026-11-01T08:59:59Z', '2026-11-01T01:59:59-07:00', 'America/Vancouver'],
      ['2026-11-01T09:00:00Z', '2026-11-01T02:00:00-07:00', 'official_BC_Pacific_2026_override_outdated_iana'],
      ['2026-12-18T04:01:00Z', '2026-12-17T21:01:00-07:00', 'official_BC_Pacific_2026_override_outdated_iana'],
      ['2027-01-01T07:00:00Z', '2027-01-01T00:00:00-07:00', 'official_BC_Pacific_2026_override_outdated_iana'],
    ];
    for (const [at, local, source] of cases) {
      const p = h.vancouverLocalTime(at);
      assert.equal(p.local, local); assert.equal(p.timezoneRuleSource, source);
      assert.equal(p.officialTimeSource, ${JSON.stringify(OFFICIAL_TIME_SOURCE)});
      assert.equal(p.offsetPolicy, h.SCHEDULE_POLICY);
    }
    assert.equal(h.vancouverScheduledAt('2026-03-07'), '2026-03-08T05:01:00.000Z');
    assert.equal(h.vancouverScheduledAt('2026-12-17'), '2026-12-18T04:01:00.000Z');
    assert.equal(h.vancouverScheduledAt('2026-11-01', { hour: 1, minute: 30 }), '2026-11-01T08:30:00.000Z');
    assert.equal(h.supervisorWindowDecision('2026-12-18T04:01:00Z').shouldRun, true);
    assert.equal(h.supervisorWindowDecision('2026-12-18T05:01:00Z').shouldRun, false);
    // Even data frozen at UTC-08 must not be overridden before the official instant.
    frozenStandardTime = true;
    const before = h.vancouverLocalTime('2026-03-08T09:59:59Z');
    assert.equal(before.local, '2026-03-08T01:59:59-08:00');
    assert.equal(before.timezoneRuleSource, 'America/Vancouver');
    const transition = h.vancouverLocalTime('2026-03-08T10:00:00Z');
    assert.equal(transition.local, '2026-03-08T03:00:00-07:00');
    assert.equal(transition.timezoneRuleSource, 'official_BC_Pacific_2026_override_outdated_iana');
    assert.equal(transition.officialTimeSource, ${JSON.stringify(OFFICIAL_TIME_SOURCE)});
    assert.deepEqual(zones, ['America/Vancouver', 'UTC']);
    process.stdout.write(JSON.stringify({ checked: cases.length + 2, zones }));
  `;
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 10000 });
  assert.deepEqual(JSON.parse(output), { checked: 9, zones: ['America/Vancouver', 'UTC'] });
});

test('site workflow registers each primary and recovery tick exactly once', () => {
  const yaml = fs.readFileSync(new URL('../../../.github/workflows/automated-checkout-accept.yml', import.meta.url), 'utf8');
  const ticks = Array.from(yaml.matchAll(/^    - cron: '([^']+)'/gm), match => match[1]);
  assert.deepEqual(PRIMARY_SCHEDULES, ['1 4 * * *', '1 5 * * *']);
  assert.deepEqual(ticks.sort(), [...PRIMARY_SCHEDULES, ...Object.keys(SEASONAL_CHECKPOINTS)].sort());
});
