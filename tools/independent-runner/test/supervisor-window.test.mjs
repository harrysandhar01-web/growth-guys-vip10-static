import test from 'node:test';
import assert from 'node:assert/strict';
import { supervisorWindowDecision, scheduledRunDecision, vancouverDateKey } from '../lib/supervisor-window.mjs';
test('permanent Vancouver UTC−7 admits December 04:01 UTC nominal tick', () => {
  const r = supervisorWindowDecision('2026-12-17T04:01:00Z');
  assert.equal(r.shouldRun, true); assert.equal(r.dateKey, '2026-12-16');
});
test('summer 21:01 Vancouver maps to 04:01 UTC', () => { assert.equal(supervisorWindowDecision('2026-07-16T04:01:00Z').shouldRun, true); });
test('inactive old winter candidate is a benign skip', () => {
  const r = supervisorWindowDecision('2026-12-17T05:01:00Z');
  assert.equal(r.shouldRun, false); assert.equal(r.reason, 'inactive_seasonal_schedule_candidate');
});
test('queue delay does not invalidate nominal scheduled eligibility', () => {
  const r = scheduledRunDecision({eventName:'schedule',schedule:'1 4 * * *',runCreatedAt:'2026-12-17T04:28:11Z',executionAt:'2026-12-17T04:42:00Z'});
  assert.equal(r.shouldRun, true); assert.equal(r.scheduledAt,'2026-12-17T04:01:00.000Z'); assert.equal(r.deadlineMissed,true); assert.equal(r.dateKey,'2026-12-16');
});
test('large same-cycle delay remains eligible with truthful deadline receipt', () => {
  const r=scheduledRunDecision({eventName:'schedule',schedule:'1 4 * * *',runCreatedAt:'2026-12-17T15:45:21Z',executionAt:'2026-12-17T15:45:30Z'});
  assert.equal(r.shouldRun,true); assert.equal(r.scheduledAt,'2026-12-17T04:01:00.000Z'); assert.equal(r.dateKey,'2026-12-16'); assert.equal(r.deadlineMissed,true);
});
test('execution and observation date must not be backdated to intended day', () => {
  const r=scheduledRunDecision({eventName:'schedule',schedule:'1 4 * * *',runCreatedAt:'2026-12-17T04:02:00Z',executionAt:'2026-12-18T08:00:00Z'});
  assert.equal(r.dateKey,'2026-12-16'); assert.equal(vancouverDateKey(r.executionAt),'2026-12-18');
});
test('manual and push events use real time without scheduled gating', () => {
  for (const eventName of ['workflow_dispatch','push']) assert.equal(supervisorWindowDecision('2026-12-16T20:00:00Z',{eventName}).shouldRun,true);
});
test('unknown cron and missing or invalid API time fail closed specifically', () => {
  for(const runCreatedAt of ['',undefined,null,'not-a-date']) assert.throws(()=>scheduledRunDecision({eventName:'schedule',schedule:'1 4 * * *',runCreatedAt}),/invalid_window_timestamp/);
  assert.throws(()=>scheduledRunDecision({eventName:'schedule',schedule:'0 4 * * *',runCreatedAt:'2026-12-17T04:10:00Z'}),/unsupported_schedule_identity/);
});
