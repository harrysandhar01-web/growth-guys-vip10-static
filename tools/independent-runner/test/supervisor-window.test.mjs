import test from 'node:test';
import assert from 'node:assert/strict';
import { supervisorWindowDecision, scheduledRunDecision, vancouverDateKey, vancouverScheduledAt } from '../lib/supervisor-window.mjs';

// Official B.C. Pacific time: final spring-forward March 8, 2026; no November fallback.
// https://www2.gov.bc.ca/gov/content/governments/celebrating-british-columbia/daylight-saving-time
for (const [businessDate, scheduledAt, inactive] of [
  ['2026-01-17', '2026-01-18T05:01:00Z', '2026-01-18T04:01:00Z'],
  ['2026-12-17', '2026-12-18T04:01:00Z', '2026-12-18T05:01:00Z'],
  ['2026-07-17', '2026-07-18T04:01:00Z', '2026-07-18T05:01:00Z'],
  ['2026-03-07', '2026-03-08T05:01:00Z', '2026-03-08T04:01:00Z'],
  ['2026-03-08', '2026-03-09T04:01:00Z', '2026-03-09T05:01:00Z'],
  ['2026-10-31', '2026-11-01T04:01:00Z', '2026-11-01T05:01:00Z'],
  ['2026-11-01', '2026-11-02T04:01:00Z', '2026-11-02T05:01:00Z'],
  ['2027-01-01', '2027-01-02T04:01:00Z', '2027-01-02T05:01:00Z'],
]) test(`one Toronto capture follows the Vancouver start for ${businessDate}`, () => {
  assert.equal(vancouverScheduledAt(businessDate), new Date(scheduledAt).toISOString());
  const winter = /^(2026-12|2026-11-02|2027-01)/.test(scheduledAt);
  const active = supervisorWindowDecision(winter ? inactive : scheduledAt);
  const skip = supervisorWindowDecision(winter ? scheduledAt : inactive);
  assert.equal(active.shouldRun, true); assert.equal(active.dateKey, scheduledAt.slice(0,10));
  assert.equal(skip.shouldRun, false); assert.equal(skip.reason, 'inactive_seasonal_schedule_candidate');
});
test('December 16 Vancouver cycle verifies December 17 Toronto', () => {
  const r = supervisorWindowDecision('2026-12-17T05:01:00Z');
  assert.equal(r.shouldRun, true); assert.equal(r.dateKey, '2026-12-17');
});
test('queue delay and missed deadline are telemetry, not blanket rejection', () => {
  const r = scheduledRunDecision({ eventName: 'schedule', schedule: '1 5 * * *', runCreatedAt: '2026-12-17T05:28:11Z', executionAt: '2026-12-17T05:42:00Z' });
  assert.equal(r.shouldRun, true); assert.equal(r.scheduledAt, '2026-12-17T05:01:00.000Z'); assert.equal(r.deadlineMissed, true); assert.equal(r.dateKey, '2026-12-17'); assert.equal(r.delaySeconds, 2460);
});
test('large same-cycle creation delay remains eligible', () => {
  const r = scheduledRunDecision({ eventName: 'schedule', schedule: '1 5 * * *', runCreatedAt: '2026-12-17T15:45:21Z', executionAt: '2026-12-17T15:45:30Z' });
  assert.equal(r.shouldRun, true); assert.equal(r.scheduledAt, '2026-12-17T05:01:00.000Z'); assert.equal(r.dateKey, '2026-12-17'); assert.equal(r.deadlineMissed, true);
});
for (const executionAt of ['2026-12-18T00:02:00Z', '2026-12-18T07:02:00Z', '2026-12-19T20:00:00Z']) test(`execution delay through UTC/local midnight ${executionAt} retains nominal date`, () => {
  const r = scheduledRunDecision({ eventName: 'schedule', schedule: '1 5 * * *', runCreatedAt: '2026-12-17T05:02:00Z', executionAt });
  assert.equal(r.shouldRun, true); assert.equal(r.dateKey, '2026-12-17'); assert.equal(r.scheduledAt, '2026-12-17T05:01:00.000Z'); assert.equal(r.executionAt, new Date(executionAt).toISOString()); assert.equal(r.executionDateKey, vancouverDateKey(executionAt)); assert.equal(r.precisionGuaranteed, false);
});
test('creation delay through UTC and local midnight still infers latest cron tick', () => {
  for (const [runCreatedAt, dateKey] of [['2026-12-18T00:01:00Z', '2026-12-17'], ['2026-12-18T07:10:00Z', '2026-12-18'], ['2026-07-18T07:10:00Z', '2026-07-18']]) {
    const r = scheduledRunDecision({ eventName: 'schedule', schedule: runCreatedAt.includes('-07-') ? '1 4 * * *' : '1 5 * * *', runCreatedAt, executionAt: runCreatedAt });
    assert.equal(r.shouldRun, true); assert.equal(r.dateKey, dateKey);
  }
});
test('inactive cron stays inactive even if queue starts during the active local minute', () => {
  const r = scheduledRunDecision({ eventName: 'schedule', schedule: '1 4 * * *', runCreatedAt: '2026-12-18T00:01:00Z', executionAt: '2026-12-18T05:01:00Z' });
  assert.equal(r.shouldRun, false); assert.equal(r.scheduledAt, '2026-12-17T04:01:00.000Z');
  assert.equal(supervisorWindowDecision('2026-12-18T05:01:00Z').shouldRun, true);
});
test('explicit nominal timestamp supports multi-day creation delay without precision fiction', () => {
  const r = scheduledRunDecision({ eventName: 'schedule', schedule: '1 5 * * *', scheduledAt: '2026-12-17T05:01:00Z', runCreatedAt: '2026-12-19T12:00:00Z', executionAt: '2026-12-20T09:00:00Z' });
  assert.equal(r.dateKey, '2026-12-17'); assert.equal(r.shouldRun, true); assert.equal(r.scheduledAtBasis, 'explicit_nominal_schedule_timestamp'); assert.equal(r.precisionGuaranteed, false);
});
test('manual and push events use actual execution date, not old API creation date', () => {
  for (const eventName of ['workflow_dispatch', 'push']) {
    const r = scheduledRunDecision({ eventName, runCreatedAt: '2026-12-16T20:00:00Z', executionAt: '2026-12-18T09:00:00Z' });
    assert.equal(r.shouldRun, true); assert.equal(r.dateKey, '2026-12-18'); assert.equal(r.scheduledAt, null);
  }
});
test('exact nominal schedule rejects stray seconds and milliseconds', () => {
  for (const at of ['2026-12-17T05:01:01Z', '2026-12-17T05:01:00.001Z']) assert.equal(supervisorWindowDecision(at).shouldRun, false);
});
test('invalid API timestamps, unsupported cron and impossible chronology fail specifically', () => {
  for (const runCreatedAt of ['', undefined, null, 'not-a-date', '2026-02-30T05:01:00Z', '2026-12-17', '2026-12-17T05:01:00', true, {}, new Date(NaN)]) assert.throws(() => scheduledRunDecision({ eventName: 'schedule', schedule: '1 5 * * *', runCreatedAt }), /invalid_window_timestamp/);
  assert.throws(() => scheduledRunDecision({ eventName: 'schedule', schedule: '0 4 * * *', runCreatedAt: '2026-12-17T04:10:00Z' }), /unsupported_schedule_identity/);
  assert.throws(() => scheduledRunDecision({ eventName: 'schedule', schedule: '1 5 * * *', runCreatedAt: '2026-12-17T05:10:00Z', executionAt: '2026-12-17T05:09:00Z' }), /invalid_window_chronology/);
  assert.throws(() => scheduledRunDecision({ eventName: 'schedule', schedule: '1 5 * * *', scheduledAt: '2026-12-17T04:01:00Z', runCreatedAt: '2026-12-17T05:10:00Z' }), /nominal_schedule_identity_mismatch/);
});
