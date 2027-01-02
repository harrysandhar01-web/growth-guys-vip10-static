import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { merchantFixture } from './fixtures/checkout-merchant-fixture.mjs';
import { runCheckout } from '../scripts/independent-checkout-runner.mjs';
import { executeWithRecovery } from '../scripts/execute-checkout-with-recovery.mjs';
import { fileHash, readJson } from '../lib/checkout-runner-state.mjs';
let playwrightModule = process.env.RUNNER_TEST_PLAYWRIGHT_MODULE;
if (!playwrightModule) { try { playwrightModule = fileURLToPath(import.meta.resolve('playwright')); } catch {} }
for (const profile of ['vip10', 'growth10']) test('IND-053 ' + profile + ' interrupted original capture is terminal on its first call, never another cart', { skip: !playwrightModule }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-interruption-'));
  const fixture = await merchantFixture({ code: profile === 'vip10' ? 'VIP10' : 'GROWTH10' });
  try {
    const wrapper = path.join(root, 'TEST-ONLY-localhost-playwright.mjs');
    fs.writeFileSync(wrapper, `import {chromium as real} from ${JSON.stringify(playwrightModule)};
export const chromium={launch:async options=>{const browser=await real.launch(options);const newContext=browser.newContext.bind(browser);
browser.newContext=async options=>{const context=await newContext(options);const newPage=context.newPage.bind(context);
context.newPage=async()=>{const page=await newPage();const content=page.content.bind(page);page.content=async()=>{if(new URL(page.url()).pathname==='/checkout/')throw Error('Timeout retaining original checkout HTML');return content();};return page;};return context;};return browser;}};`);
    const env = { RUNNER_PROFILE: profile, RUNNER_DATE: '2026-12-16', RUNNER_LIVE: 'true', RUNNER_FIXTURE: 'true', RUNNER_PLAYWRIGHT_MODULE: wrapper, RUNNER_OUTPUT: path.join(root, 'out'), RUNNER_STATE_DIR: path.join(root, 'state'), CURRENT_RECORD_URL: fixture.origin + '/current', MERCHANT_CART_URL: fixture.origin + '/cart/', MERCHANT_CHECKOUT_URL: fixture.origin + '/checkout/', MERCHANT_PRODUCTS_JSON: JSON.stringify([{ url: fixture.origin + '/shop/alternative/' }]) };
    const result = await executeWithRecovery(env, runCheckout, async () => {});
    assert.equal(result.status, 'terminal_stop', JSON.stringify(result)); assert.equal(result.exitCode, 2); assert.equal(result.retryable, false); assert.equal(result.originalObservationRequiresReview, true);
    assert.equal(readJson(path.join(env.RUNNER_OUTPUT, 'controlled-recovery-receipt.json')).attempts.length, 1);
    const ledger = readJson(result.ledgerPath); assert.equal(ledger.terminal, true); assert.equal(ledger.captureAttempts, 1); assert.equal(ledger.attempts.length, 1);
    const original = path.join(result.stateDirectory, 'evidence', 'checkout-1.png'); const hash = fileHash(original), timestamp = fs.statSync(original).mtimeMs;
    const calls = JSON.stringify(fixture.calls);
    const resumed = await runCheckout({ ...env, RUNNER_OUTPUT: path.join(root, 'review') });
    assert.equal(resumed.status, 'terminal_stop'); assert.equal(JSON.stringify(fixture.calls), calls); assert.equal(fileHash(original), hash); assert.equal(fs.statSync(original).mtimeMs, timestamp);
    assert.equal(fixture.calls.add, 1); assert.equal(fixture.calls.orders, 0); assert.equal(fixture.calls.payments, 0); assert.equal(fs.existsSync(path.join(env.RUNNER_OUTPUT, 'checkout-package.json')), false);
  } finally { await fixture.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
