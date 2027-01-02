import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeSubmission} from './date-intake.mjs';
const current = Object.freeze({date:'2026-12-17', datePrecision:'date',
  dateConvention:'America/Vancouver', observedAt:null,
  status:'Verified at Checkout'}); // Synthetic current state, not provenance.
const ctx = receivedAt => ({receivedAt, current});
const success = {code:'VIP10', checkoutConfirmed:true,
  verificationDate:'2026-12-18', datePrecision:'date',
  dateConvention:'America/Toronto', ownerAuthorizationRef:'fixture-owner-event'};

test('Toronto date is preserved when Vancouver is still yesterday', async () => {
  const r = await normalizeSubmission(success, ctx('2026-12-18T05:21:49Z'));
  assert.equal(r.disposition, 'accepted');
  assert.equal(r.acceptedVerification.date, '2026-12-18');
  assert.equal(r.acceptedVerification.dateConvention, 'America/Toronto');
  assert.equal(r.acceptedVerification.datePrecision, 'date');
  assert.equal(r.acceptedVerification.observedAt, null);
  assert.equal(r.acceptedVerification.status, 'Verified at Checkout');
});

test('later processing and next-day replay do not change supplied date', async () => {
  for (const receivedAt of ['2026-12-18T06:59:59Z',
      '2026-12-18T07:00:01Z', '2026-12-19T08:00:00Z']) {
    const r = await normalizeSubmission(success, ctx(receivedAt));
    assert.equal(r.acceptedVerification.date, success.verificationDate);
    assert.equal(r.acceptedVerification.observedAt, null);
  }
});

test('tomorrow schedule is intent, not completed checkout', async () => {
  const r = await normalizeSubmission({code:'VIP10',
    intendedRunDate:'2026-12-19', dateConvention:'America/Vancouver'},
    ctx('2026-12-19T01:00:00Z'));
  assert.equal(r.disposition, 'intent_only');
  assert.equal(r.intendedRunDate, '2026-12-19');
  assert.deepEqual(r.acceptedVerification, current);
});

test('cart next-day label cannot become checkout confirmation', async () => {
  const input = {...success, checkoutConfirmed:false, observationType:'cart'};
  const r = await normalizeSubmission(input, ctx('2026-12-18T05:21:49Z'));
  assert.deepEqual(r.acceptedVerification, current);
  assert.equal(r.originalSubmission.verificationDate, '2026-12-18');
  assert.equal(r.originalSubmission.dateConvention, 'America/Toronto');
});

test('truly future success is explicit ambiguity, never silently today', async () => {
  const input = {...success, verificationDate:'2026-12-20',
    dateConvention:'America/Vancouver'};
  const r = await normalizeSubmission(input, ctx('2026-12-19T01:00:00Z'));
  assert.equal(r.disposition, 'needs_date_clarification');
  assert.ok(r.ambiguity);
  assert.deepEqual(r.acceptedVerification, current);
  assert.equal(r.originalSubmission.verificationDate, '2026-12-20');
});

test('late execution metadata never manufactures observation', async () => {
  const r = await normalizeSubmission({code:'VIP10',
    intendedRunDate:'2026-12-17', nominalScheduledAt:'2026-12-18T04:01:00Z',
    executionAt:'2026-12-19T08:00:00Z', dateConvention:'America/Vancouver'},
    ctx('2026-12-19T08:01:00Z'));
  assert.equal(r.intendedRunDate, '2026-12-17');
  assert.deepEqual(r.acceptedVerification, current);
  assert.equal(r.acceptedVerification.observedAt, null);
});

test('calendar boundary is stable across ICU versions and retains authorization privately', () => {
  for (const [dateConvention,verificationDate,disposition] of [
    ['UTC','2026-12-18','accepted'], ['America/Toronto','2026-12-18','accepted'],
    ['America/Vancouver','2026-12-17','accepted'], ['America/Vancouver','2026-12-18','needs_date_clarification']
  ]) {
    const value = normalizeSubmission({...success,dateConvention,verificationDate},ctx('2026-12-18T05:20:57Z'));
    assert.equal(value.disposition,disposition);
    const replay = JSON.parse(JSON.stringify(value));
    assert.equal(replay.originalSubmission.ownerAuthorizationRef,success.ownerAuthorizationRef);
    assert.equal(replay.originalSubmission.verificationDate,verificationDate);
    assert.equal(replay.acceptedVerification.observedAt,null);
  }
  assert.equal(normalizeSubmission({...success,dateConvention:'America/Vancouver'},ctx('2026-12-18T07:00:00Z')).disposition,'accepted');
});
