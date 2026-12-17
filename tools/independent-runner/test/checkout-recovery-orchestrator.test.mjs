import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeWithRecovery } from '../scripts/execute-checkout-with-recovery.mjs';
function setup() { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'checkout-recovery-')); return { root, env: { RUNNER_OUTPUT: root, RUNNER_PROFILE: 'vip10', RUNNER_DATE: '2026-12-16', RUNNER_STATE_DIR: path.join(root, 'stable-state') } }; }
test('retry resumes exact environment and retains original failure before successful handoff', async () => {
  const { root, env } = setup(); let calls = 0;
  try {
    const result = await executeWithRecovery(env, async received => {
      assert.strictEqual(received, env); calls++;
      const value = calls === 1 ? { exitCode: 1, status: 'resume_required', stage: 'checkout_ready', reason: 'checkout_coupon_control_missing', attemptsUsed: 1 } : { exitCode: 0, status: 'handoff_ready', checkoutVerified: true, attemptsUsed: 1 };
      fs.writeFileSync(path.join(root, 'runner-receipt.json'), JSON.stringify(value)); return value;
    }, async () => {});
    assert.equal(result.status, 'handoff_ready'); assert.equal(calls, 2);
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'recovery-call-1-original-receipt.json'))).stage, 'checkout_ready');
    const receipt = JSON.parse(fs.readFileSync(path.join(root, 'controlled-recovery-receipt.json')));
    assert.equal(receipt.attempts.length, 2); assert.equal(receipt.acceptancePerformed, false); assert.equal(receipt.publicationPerformed, false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
for (const reason of ['merchant_security_or_access_challenge', 'merchant_route_http_403', 'merchant_route_http_404', 'final_checkout_facts_incomplete:total', 'personal_payment_form_not_blank', 'durable_handoff_integrity_failed', 'Cannot find package playwright']) {
  test('nonretryable stop: ' + reason, async () => {
    const { root, env } = setup(); let calls = 0;
    try { await executeWithRecovery(env, async () => { calls++; return { exitCode: 1, status: 'resume_required', reason }; }, async () => {}); assert.equal(calls, 1); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
}
test('retry limit persists six receipts without unlimited continuation', async () => {
  const { root, env } = setup(); let calls = 0;
  try { await executeWithRecovery(env, async () => { calls++; return { exitCode: 1, status: 'resume_required', reason: 'navigation timeout' }; }, async () => {}); assert.equal(calls, 6); assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'controlled-recovery-receipt.json'))).attempts.length, 6); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
});

for (const reason of ['browser_process_crash', 'browser_disconnected', 'browser_context_closed', 'browser_page_closed', 'browser_startup_timeout', 'merchant_navigation_timeout', 'merchant_dns_failure', 'merchant_network_failure', 'merchant_essential_elements_unavailable']) test('classified transient recovery: ' + reason, async () => {
  const { root, env } = setup(); let calls = 0;
  try { const result = await executeWithRecovery(env, async () => { calls++; return calls === 1 ? { exitCode: 1, status: 'resume_required', reason } : { exitCode: 0, status: 'handoff_ready' }; }, async () => {}); assert.equal(result.exitCode, 0); assert.equal(calls, 2); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('changing output cannot reset the durable six-call retry budget', async () => {
  const { root, env } = setup(); let calls = 0;
  try {
    const execute = async () => { calls++; return { exitCode: 1, status: 'resume_required', reason: 'browser_disconnected' }; };
    await executeWithRecovery(env, execute, async () => {}); assert.equal(calls, 6);
    const second = await executeWithRecovery({ ...env, RUNNER_OUTPUT: path.join(root, 'another-job') }, execute, async () => {});
    assert.equal(second.exitCode, 2); assert.equal(second.reason, 'controlled_recovery_budget_exhausted'); assert.equal(calls, 6);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('concurrent different outputs do not execute one lane twice', async () => {
  const { root, env } = setup(); let calls = 0, release;
  const waitForRelease = new Promise(resolve => { release = resolve; });
  try {
    const first = executeWithRecovery(env, async () => { calls++; await waitForRelease; return { exitCode: 0, status: 'handoff_ready' }; }, async () => {});
    await assert.rejects(executeWithRecovery({ ...env, RUNNER_OUTPUT: path.join(root, 'conflicting-job') }, async () => assert.fail('conflicting lane executed')), /site_day_recovery_already_locked/);
    release(); await first; assert.equal(calls, 1);
  } finally { release(); fs.rmSync(root, { recursive: true, force: true }); }
});
test('security hard stop overrides an explicitly retryable result', async () => {
  const { root, env } = setup(); let calls = 0;
  try { await executeWithRecovery(env, async () => { calls++; return { exitCode: 1, status: 'resume_required', reason: 'merchant_security_or_access_challenge', retryable: true }; }, async () => {}); assert.equal(calls, 1); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('review flag cannot be bypassed by explicitly retryable timeout', async () => {
  const { root, env } = setup(); let calls = 0;
  try { await executeWithRecovery(env, async () => { calls++; return { exitCode: 1, status: 'resume_required', reason: 'merchant_navigation_timeout', retryable: true, originalObservationRequiresReview: true }; }, async () => {}); assert.equal(calls, 1); }
  finally { fs.rmSync(root, { recursive: true, force: true }); }
});
