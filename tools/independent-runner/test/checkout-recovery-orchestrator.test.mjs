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
