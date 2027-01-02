import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCheckout } from '../scripts/independent-checkout-runner.mjs';
import { executeWithRecovery } from '../scripts/execute-checkout-with-recovery.mjs';
import { atomicJson, openState, readJson } from '../lib/checkout-runner-state.mjs';

function setup(profile = 'vip10') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ind-access-recovery-'));
  const current = path.join(root, 'current.json');
  atomicJson(current, { code: profile === 'vip10' ? 'VIP10' : 'GROWTH10', status: 'accepted', observedAt: '2026-12-15T20:00:00Z' });
  // Production rejects this override before importing Playwright, even on the pre-fix engine.
  const env = { RUNNER_PROFILE: profile, RUNNER_DATE: '2026-12-16', RUNNER_LIVE: 'true', RUNNER_PLAYWRIGHT_MODULE: '/test-sentinel-must-not-import', RUNNER_STATE_DIR: path.join(root, 'state'), RUNNER_OUTPUT: path.join(root, 'out'), CURRENT_RECORD_PATH: current };
  return { root, env, close: () => fs.rmSync(root, { recursive: true, force: true }) };
}

for (const profile of ['vip10', 'growth10']) {
  test('IND-016 live flag alone cannot reserve an attempt or start merchant browser: ' + profile, async () => {
    const { env, close } = setup(profile);
    try {
      const result = await runCheckout(env);
      assert.equal(result.status, 'merchant_access_not_authorized', JSON.stringify(result));
      assert.equal(result.reason, 'merchant_approval_source_required');
      assert.equal(result.attemptsUsed, 0);
      assert.equal(result.merchantNetworkEnabled, false);
    } finally { close(); }
  });
}

for (const stage of ['product_selected', 'cart_ready', 'cart_coupon_applied', 'checkout_ready', 'checkout_coupon_applied']) {
  test('IND-052 restored ' + stage + ' cannot silently start another guest cart when browser storage is missing', async () => {
    const { env, close } = setup();
    try {
      const state = openState(env.RUNNER_STATE_DIR, 'vip10', env.RUNNER_DATE);
      Object.assign(state.ledger, { stage, productUrl: 'https://growthguys.com/shop/ghk-cu-100mg/', attempts: [{ attempt: 1, stage }] });
      state.save(); state.close();
      const result = await runCheckout(env);
      assert.equal(result.reason, 'durable_browser_storage_required', JSON.stringify(result));
      assert.equal(result.exitCode, 2);
      assert.equal(result.attemptsUsed, 1);
      assert.equal(readJson(result.ledgerPath).attempts.length, 1);
    } finally { close(); }
  });
}

test('IND-052 orchestrator does not retry ambiguous original capture after runtime classified a timeout', async () => {
  const { env, close } = setup(); let calls = 0;
  try {
    await executeWithRecovery(env, async () => { calls++; return { exitCode: 1, status: 'resume_required', stage: 'capture_in_progress', reason: 'merchant_navigation_timeout', retryable: true }; }, async () => {});
    assert.equal(calls, 1);
  } finally { close(); }
});

test('IND-052 orchestrator never overwrites original call receipts when reinvoked in the same output', async () => {
  const { env, close } = setup();
  try {
    const execute = async () => { const result = { exitCode: 0, status: 'handoff_ready' }; fs.mkdirSync(env.RUNNER_OUTPUT, { recursive: true }); fs.writeFileSync(path.join(env.RUNNER_OUTPUT, 'runner-receipt.json'), JSON.stringify(result)); return result; };
    await executeWithRecovery(env, execute, async () => {});
    const original = path.join(env.RUNNER_OUTPUT, 'recovery-call-1-original-receipt.json');
    const bytes = fs.readFileSync(original); const timestamp = fs.statSync(original).mtimeMs;
    let calls = 0;
    await assert.rejects(() => executeWithRecovery(env, async () => { calls++; return execute(); }, async () => {}), /recovery_output_already_used/);
    assert.equal(calls, 0); assert.deepEqual(fs.readFileSync(original), bytes); assert.equal(fs.statSync(original).mtimeMs, timestamp);
  } finally { close(); }
});

for (const stored of ['{bad JSON', JSON.stringify({cookies: []}), JSON.stringify({cookies: {}, origins: []})]) test('IND-052 malformed durable browser state stops before attempt/browser', async () => {
  const { env, close } = setup();
  try {
    const state = openState(env.RUNNER_STATE_DIR, 'vip10', env.RUNNER_DATE);
    Object.assign(state.ledger, { stage: 'cart_ready', productUrl: 'https://growthguys.com/shop/ghk-cu-100mg/', attempts: [{ attempt: 1 }] });
    fs.writeFileSync(path.join(state.directory, 'browser-storage.json'), stored); state.save(); state.close();
    const result = await runCheckout(env); assert.equal(result.reason, 'durable_browser_storage_invalid'); assert.equal(result.attemptsUsed, 1); assert.equal(result.retryable, false);
  } finally { close(); }
});
for (const profile of ['vip10', 'growth10']) test('IND-044 accepted same-date source dedupes before approval/browser: ' + profile, async () => {
  const { env, close } = setup(profile);
  try {
    atomicJson(env.CURRENT_RECORD_PATH, { code: profile === 'vip10' ? 'VIP10' : 'GROWTH10', status: 'accepted', observedAt: '2026-12-16T22:00:00Z' });
    const original = fs.readFileSync(env.CURRENT_RECORD_PATH), timestamp = fs.statSync(env.CURRENT_RECORD_PATH).mtimeMs;
    const result = await runCheckout(env); assert.equal(result.status, 'already_accepted'); assert.equal(result.attemptsUsed, 0);
    assert.deepEqual(fs.readFileSync(env.CURRENT_RECORD_PATH), original); assert.equal(fs.statSync(env.CURRENT_RECORD_PATH).mtimeMs, timestamp);
  } finally { close(); }
});
for (const [key, url] of [['CURRENT_RECORD', 'https://growthguys.com/'], ['CURRENT_RECORD', 'https://growthguysgrowth10.ca/api/current-record.json'], ['CURRENT_RECORD', 'http://growthguysvip10.ca/api/current-record.json'], ['HISTORY_RECORD', 'https://growthguys.com/']]) test('IND-016 record source rejects unapproved URL before fetch: ' + key + ' ' + url, async () => {
  const { env, close } = setup(); const originalFetch = globalThis.fetch; let calls = 0;
  try {
    globalThis.fetch = async () => { calls++; throw Error('TEST SENTINEL: no network'); };
    if (key === 'CURRENT_RECORD') delete env.CURRENT_RECORD_PATH;
    env[key + '_URL'] = url;
    const result = await runCheckout(env); assert.equal(result.reason, key.toLowerCase() + '_source_origin_or_route_mismatch'); assert.equal(result.attemptsUsed, 0); assert.equal(calls, 0);
  } finally { globalThis.fetch = originalFetch; close(); }
});
test('IND-016 permitted site record transport refuses HTTP redirects and preserves cache bypass', async () => {
  const { env, close } = setup(); const originalFetch = globalThis.fetch; let calls = 0;
  try {
    delete env.CURRENT_RECORD_PATH; env.CURRENT_RECORD_URL = 'https://growthguysvip10.ca/api/current-record.json';
    globalThis.fetch = async (url, options) => { calls++; assert.equal(options.redirect, 'error'); assert.equal(options.cache, 'no-store'); return { ok: true, json: async () => ({code: 'VIP10', status: 'accepted', observedAt: '2026-12-16T22:00:00Z'}) }; };
    assert.equal((await runCheckout(env)).status, 'already_accepted'); assert.equal(calls, 1);
  } finally { globalThis.fetch = originalFetch; close(); }
});
