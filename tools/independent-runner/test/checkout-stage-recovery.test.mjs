import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recoverCheckoutStage, executeIndependentRecoveryLanes } from '../lib/checkout-stage-recovery.mjs';
import { atomicJson, fileHash } from '../lib/checkout-runner-state.mjs';
function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'immutable-stage-'));
  const pkg = path.join(root, 'package.json'), shot = path.join(root, 'original.png'), acceptance = path.join(root, 'acceptance.json');
  fs.writeFileSync(pkg, '{"observed_at":"2026-12-16T20:10:00.000Z"}\n'); fs.writeFileSync(shot, 'fixture original');
  atomicJson(acceptance, { status: 'authoritative_acceptance', event_key: 'fixture-event', observed_at: '2026-12-16T20:10:00.000Z', package_sha256: fileHash(pkg), screenshot_sha256: fileHash(shot) });
  return { root, pkg, shot, acceptance, options: { immutableFiles: [pkg, shot], acceptanceReceipt: acceptance, wait: async () => {}, fixtureOnly: true }, close: () => fs.rmSync(root, { recursive: true, force: true }) };
}
for (const stage of ['publication', 'readback']) test(stage + ' retries exact accepted originals at most three times', async () => {
  const f = setup(); let calls = 0;
  try { const bytes = fs.readFileSync(f.acceptance), timestamp = fs.statSync(f.shot).mtimeMs;
    const result = await recoverCheckoutStage({ ...f.options, stage, receiptPath: path.join(f.root, 'recovery.json'), execute: async () => { calls++; return calls === 3 ? { exitCode: 0, status: 'passed' } : { exitCode: 1, status: 'failed', reason: stage === 'readback' ? 'stale_cache' : 'publication_transport_unavailable' }; } });
    assert.equal(result.exitCode, 0); assert.equal(calls, 3); assert.deepEqual(fs.readFileSync(f.acceptance), bytes); assert.equal(fs.statSync(f.shot).mtimeMs, timestamp);
  } finally { f.close(); }
});
test('validation repairs only a missing derived artifact then reruns full validator', async () => {
  const f = setup(); let calls = 0, repairs = 0;
  try { const result = await recoverCheckoutStage({ ...f.options, stage: 'validation', execute: async () => { calls++; return { exitCode: calls === 2 ? 0 : 1, reason: 'validation_derived_artifact_missing' }; }, repairMissingArtifact: async () => { repairs++; } }); assert.equal(result.exitCode, 0); assert.equal(calls, 2); assert.equal(repairs, 1); } finally { f.close(); }
});
for (const reason of ['validator_rejected_total', 'validator_rejected_missing_visible_shipping', 'validation_integrity_mismatch', 'merchant_security_challenge']) test('validation cannot bypass rejection: ' + reason, async () => {
  const f = setup(); let calls = 0;
  try { await recoverCheckoutStage({ ...f.options, stage: 'validation', execute: async () => { calls++; return { exitCode: 1, reason, retryable: true }; }, repairMissingArtifact: async () => assert.fail('must not repair substantive rejection') }); assert.equal(calls, 1); } finally { f.close(); }
});
for (const source of ['pkg', 'shot', 'acceptance']) test('changed exact source stops recovery: ' + source, async () => {
  const f = setup(); let calls = 0;
  try { await assert.rejects(recoverCheckoutStage({ ...f.options, stage: 'publication', execute: async () => { calls++; fs.appendFileSync(f[source], 'tamper'); return { exitCode: 1, reason: 'publication_transport_unavailable' }; } }), /recovery_original_source_changed/); assert.equal(calls, 1); } finally { f.close(); }
});
test('publication requires exact acceptance and cannot grant authorization', async () => {
  const f = setup();
  try { await assert.rejects(recoverCheckoutStage({ ...f.options, acceptanceReceipt: undefined, stage: 'publication', execute: async () => assert.fail() }), /exact_acceptance_required/);
    atomicJson(f.acceptance, { status: 'authoritative_acceptance', package_sha256: 'a'.repeat(64), screenshot_sha256: fileHash(f.shot), event_key: 'fixture', observed_at: '2026-12-16T20:10:00.000Z' });
    await assert.rejects(recoverCheckoutStage({ ...f.options, stage: 'publication', execute: async () => assert.fail() }), /source_mismatch/);
  } finally { f.close(); }
});
test('one rejected lane cannot cancel a successful lane', async () => {
  const rows = await executeIndependentRecoveryLanes([{ profile: 'growth10', execute: async () => { throw Error('validator_rejected'); } }, { profile: 'vip10', execute: async () => ({ exitCode: 0, status: 'passed' }) }]);
  assert.equal(rows[0].result.exitCode, 1); assert.equal(rows[1].result.exitCode, 0);
});
