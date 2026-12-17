import test from 'node:test';
import assert from 'node:assert/strict';
import { SITES, incidentTransition, reserveRecovery, retainRecoveryExecutions, recoveryPlan, notificationDue } from '../lib/github-watchdog.mjs';
// UTC fixture timestamps are retained observations/queue times, not a winter UTC-08 policy.
// Actual Vancouver is UTC-07 after March 8, 2026; see docs/vancouver-official-time-20261217.md.
const sha = 'a'.repeat(40), dateKey = '2026-12-16', now = '2026-12-17T05:05:00Z';
const source = { profile: 'vip10', repository: SITES.vip10.repository, runId: '123', sourceSha: sha, sourceAuthenticated: true };
const failure = { profile: 'vip10', dateKey, source, now, checkpoint: 'material-failure', result: { stage: 'publication', condition: 'failed', healthy: false, reason: 'retained_original' } };
const healthy = { ...failure, result: { stage: 'readback', condition: 'verified', healthy: true, recordReference: 'original-published' } };
const plan = { allowed: true, sourceRunId: '123', sourceSha: sha, action: 'exact_source_publication_only' };
test('first healthy observation does not open an issue', () => {
  const x = incidentTransition(null, healthy);
  assert.equal(x.notify, false); assert.deepEqual(x.state.incidents, {});
});
test('repeated healthy observation records resolution internally without notifying owner', () => {
  const x = incidentTransition(null, failure), y = incidentTransition(x.state, healthy);
  assert.equal(y.notify, false); assert.deepEqual(y.resolvedIncidentIds, [x.incident.id]);
  assert.equal(incidentTransition(y.state, healthy).notify, false);
});
test('recurrence archives old incident and cannot reset original one-shot reservation', () => {
  const x = incidentTransition(null, failure);
  const reserved = reserveRecovery(x.state, x.key, plan, now, '999');
  const resolved = incidentTransition(reserved, healthy);
  const recurrent = incidentTransition(resolved.state, { ...failure, now: '2026-12-17T05:15:00Z' });
  const archived = Object.values(recurrent.state.incidents).find(i => i.id === x.incident.id);
  assert.ok(archived.resolvedAt); assert.equal(archived.recovery.dispatchCount, 1);
  assert.equal(recurrent.incident.recurrence, 2);
  assert.throws(() => reserveRecovery(recurrent.state, recurrent.key, plan, now, '1000'), /across_stages/);
});
test('verified due source resolves missing schedule without resolving another source failure', () => {
  const missing = incidentTransition(null, { ...failure, source: null, result: { stage: 'schedule', condition: 'missing' } });
  const other = incidentTransition(missing.state, { ...failure, source: { ...source, runId: '456' } });
  const closed = incidentTransition(other.state, healthy);
  assert.equal(closed.state.incidents[missing.key].status, 'resolved');
  assert.equal(closed.state.incidents[missing.key].resolvedBySourceRunId, '123');
  assert.equal(closed.state.incidents[other.key].status, 'open');
});
test('same run ID with different source SHA cannot resolve incident', () => {
  const x = incidentTransition(null, failure);
  assert.equal(incidentTransition(x.state, { ...healthy, source: { ...source, sourceSha: 'b'.repeat(40) } }).state.incidents[x.key].status, 'open');
});
test('unauthenticated healthy input cannot resolve incident', () => {
  const x = incidentTransition(null, failure);
  assert.equal(incidentTransition(x.state, { ...healthy, source: { ...source, sourceAuthenticated: false } }).state.incidents[x.key].status, 'open');
});
test('optional recurringFailures migrates in place without resetting incidents', () => {
  const x = incidentTransition(null, failure); delete x.state.recurringFailures;
  assert.equal(incidentTransition(x.state, failure).incident.id, x.incident.id);
});
test('only exact source/date acknowledgements attach; repeats deduplicate and do not resolve incident', () => {
  const x = incidentTransition(null, failure);
  const execution = { dateKey, sourceRunId: '123', sourceSha: sha, checkpointRunId: '999', artifactId: 88, status: 'API_accepted_execution_unconfirmed', executionConfirmed: false, recoveryVerified: false };
  const y = retainRecoveryExecutions(x.state, [execution, execution, { ...execution, sourceSha: 'b'.repeat(40), checkpointRunId: '1000' }, { ...execution, dateKey: '2026-12-15', checkpointRunId: '1001' }]);
  assert.equal(y.incidents[x.key].siteRecoveryExecutions.length, 1);
  assert.equal(y.incidents[x.key].status, 'open');
  assert.equal(y.incidents[x.key].siteRecoveryExecutions[0].recoveryVerified, false);
});
const acceptedReceipt = { validated: true, profile: 'vip10', sourceRunId: '123', sourceSha: sha, recordReference: 'vip10-original', observedAt: '2026-12-17T05:03:00Z' };
const recovery = { profile: 'vip10', source, incident: { stage: 'readback', sourceRunId: '123', sourceSha: sha }, acceptedReceipt };
test('healthy readback result never proposes publication recovery', () => assert.equal(recoveryPlan({ ...recovery, result: { healthy: true } }).reason, 'verified_readback_requires_no_recovery'));
test('invalid existing observation time cannot be overwritten', () => assert.equal(recoveryPlan({ ...recovery, currentRecord: { record_reference: 'manual', observed_at: 'invalid' } }).allowed, false));
test('invalid accepted observation time cannot authorize recovery', () => assert.equal(recoveryPlan({ ...recovery, acceptedReceipt: { ...acceptedReceipt, observedAt: 'invalid' } }).allowed, false));
test('429 is retried only after delay and with bounded attempts, never gateway ambiguity', () => {
  const entry = { status: 'temporary_refusal_not_delivered', error: 'github_API_429_POST', attempts: 1, nextAttemptAt: '2026-12-17T05:15:00Z', title: 'safe', body: 'safe' };
  assert.equal(notificationDue(entry, now), false);
  assert.equal(notificationDue(entry, '2026-12-17T05:15:00Z'), true);
  assert.equal(notificationDue({ ...entry, attempts: 3 }, '2026-12-17T05:15:00Z'), false);
  assert.equal(notificationDue({ ...entry, error: 'github_API_503_POST' }, '2026-12-17T05:15:00Z'), false);
});
