import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { inspectOriginalPng } from '../lib/screenshot-image.mjs';
import { testPng } from './fixtures/screenshot-png.mjs';
import { retainScreenshot } from '../lib/checkout-runner-integrity.mjs';
import { classifyBrowserFailure, observeBrowserHealth, readinessIdentity, waitPageReady } from '../lib/checkout-browser-health.mjs';
import { planProductRotation, planPaymentObservation } from '../lib/checkout-observation-policy.mjs';
import { executeWithRecovery } from '../scripts/execute-checkout-with-recovery.mjs';

for (const filter of [0, 1, 2, 3, 4]) test('EVD-014/016 PNG decodes actual pixels with filter ' + filter, () => {
  const info = inspectOriginalPng(testPng({ filter })); assert.equal(info.decoded, true); assert.equal(info.width, 32); assert.equal(info.blank, false);
});
test('EVD-015/016/017 zero, truncated, CRC-corrupt and blank images are rejected', () => {
  assert.throws(() => inspectOriginalPng(Buffer.alloc(0)), /empty/);
  assert.throws(() => inspectOriginalPng(testPng().subarray(0, 60)), /truncated/);
  const corrupt = testPng(); corrupt[45] ^= 1; assert.throws(() => inspectOriginalPng(corrupt), /corrupt/);
  assert.throws(() => inspectOriginalPng(testPng({ blank: true })), /blank/);
});
test('EVD-020/022/035 capture retries preserve failed originals and successful original unchanged', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'core-image-')); let calls = 0, checks = 0;
  try {
    const original = testPng(), bad = Buffer.from('original partial image');
    const captured = await retainScreenshot({ page: { screenshot: async ({ path: file }) => fs.writeFileSync(file, ++calls === 1 ? bad : original) },
      outputRoot: root, maxAttempts: 5, allowed: () => true, log: () => {}, delay: async () => {}, validateFacts: async () => { checks++; } });
    assert.equal(calls, 2); assert.equal(checks, 3); assert.deepEqual(fs.readFileSync(path.join(root, 'checkout-1.png')), bad);
    assert.deepEqual(fs.readFileSync(captured.path), original); assert.equal(captured.imageInspection.decoded, true);
    await assert.rejects(() => retainScreenshot({ page: {}, outputRoot: root, maxAttempts: 5, allowed: () => true, log: () => {}, delay: async () => {} }), /collision/);
    assert.deepEqual(fs.readFileSync(path.join(root, 'checkout-1.png')), bad);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('EVD-018/021 state change stops capture without repeated attempts or mutated original', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'core-state-')); let calls = 0, checks = 0;
  try {
    await assert.rejects(() => retainScreenshot({ page: { screenshot: async ({path:file}) => { calls++; fs.writeFileSync(file, testPng()); } },
      outputRoot: root, maxAttempts: 5, allowed: () => true, log: () => {}, delay: async () => {}, validateFacts: async () => { if (++checks === 2) throw Error('merchant_state_changed_during_capture'); } }), /state_changed/);
    assert.equal(calls, 1); assert.equal(fs.existsSync(path.join(root, 'checkout-1.png')), true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
for (const [message, stage, code, retryable] of [
  ['Page crashed','capture','browser_process_crash',true], ['browser disconnected','cart','browser_disconnected',true],
  ['Target page, context or browser has been closed','checkout','browser_page_closed',true],
  ['net::ERR_NAME_NOT_RESOLVED','navigation','merchant_dns_failure',true], ['net::ERR_CERT_AUTHORITY_INVALID','navigation','merchant_tls_failure',false],
  ['Timeout 30000ms exceeded','navigation','merchant_navigation_timeout',true], ['Executable doesn\'t exist','browser_startup','browser_dependency_unavailable',false],
]) test('BRW/RDY machine-readable failure: ' + code, () => {
  const failure = classifyBrowserFailure(Error(message), stage); assert.equal(failure.code, code); assert.equal(failure.failureStage, stage); assert.equal(failure.retryable, retryable);
});
for (const [target, event, code] of [['browser','disconnected','browser_disconnected'], ['context','close','browser_context_closed'], ['page','close','browser_page_closed'], ['page','crash','browser_process_crash']]) {
  test('BRW-010/013 isolated health event ' + event + ' and cleanup', () => {
    const browser = new EventEmitter(), context = new EventEmitter(), page = new EventEmitter(); browser.isConnected = () => true; page.isClosed = () => false;
    const health = observeBrowserHealth(browser, context, page); ({browser,context,page})[target].emit(event);
    assert.throws(() => health.assert('checkout'), new RegExp(code)); health.cleanup(); assert.equal(page.listenerCount('crash'), 0);
  });
}
test('RDY-003/006/007 blank, wrong HTTPS host and wrong route fail separately', () => {
  const expected = 'https://merchant.example/checkout/';
  assert.equal(readinessIdentity('about:blank', expected), 'merchant_about_blank');
  assert.equal(readinessIdentity('http://merchant.example/checkout/', expected), 'merchant_https_required');
  assert.equal(readinessIdentity('https://other.example/checkout/', expected), 'merchant_hostname_mismatch');
  assert.equal(readinessIdentity('https://merchant.example/cart/', expected), 'merchant_page_type_mismatch');
});
test('RDY-010/013 delayed hydration is bounded without browser reset', async () => {
  let polls = 0; const waits = [];
  const page = { url: () => 'https://merchant.example/checkout/', locator: () => ({count: async()=>1, nth:()=>({isVisible:async()=>++polls >= 3})}) };
  const result = await waitPageReady({page, expectedUrl:page.url(), essentialSelector:'table', wait:async ms=>waits.push(ms)});
  assert.equal(result.polls, 3); assert.deepEqual(waits, [250, 500]);
  polls = 0; page.url = () => 'about:blank';
  await assert.rejects(() => waitPageReady({page, expectedUrl:'https://merchant.example/checkout/', essentialSelector:'table', wait:async()=>{}}), /merchant_about_blank/);
});
test('IND-052 classified browser crash recovers same environment with bounded backoff', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'core-recovery-')); let calls = 0; const waits = [];
  try {
    const env = {RUNNER_OUTPUT:root, RUNNER_PROFILE:'vip10'};
    const result = await executeWithRecovery(env, async input => { assert.equal(input,env); return ++calls < 3 ? {exitCode:1,status:'resume_required',reason:'browser_process_crash',retryable:true} : {exitCode:0,status:'handoff_ready'}; }, async ms=>waits.push(ms));
    assert.equal(result.status,'handoff_ready'); assert.equal(calls,3); assert.deepEqual(waits,[3000,6000]);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
test('PRD-002/005/008/009 rotation filters eligibility, randomizes ties and records forced exception', () => {
  const a={url:'https://merchant.example/shop/a/'}, b={url:'https://merchant.example/shop/b/'}, c={url:'https://merchant.example/shop/c/'}, out={url:'https://merchant.example/shop/out/',available:false};
  const history=[{status:'accepted',observedAt:'2026-12-15T20:00:00Z',productUrl:a.url}];
  const peers=[{status:'accepted',observedAt:'2026-12-16T20:00:00Z',productUrl:b.url}];
  const plan=planProductRotation([a,b,c,out,a],history,{peerRows:peers,dateKey:'2026-12-16',random:()=>0.5});
  assert.deepEqual(plan.candidates,[c,b,a]); assert.deepEqual(plan.exceptionFor(a),['previous_product_reused_no_usable_alternative']);
  let n=0; const tied=planProductRotation([b,c],[],{random:()=>++n===1?0.9:0.1}); assert.equal(tied.candidates[0],c);
});
test('DSC-022/026 optional payment targets never fabricate availability or create a cart', () => {
  assert.equal(planPaymentObservation().enabled,false); assert.equal(planPaymentObservation({requested:true}).reason,'owner_authorization_required');
  const plan=planPaymentObservation({requested:true,authorized:true,availableMethods:['bitcoin'],history:[]});
  assert.equal(plan.selected,'bitcoin'); assert.deepEqual(plan.unavailable,['interac','standard']); assert.equal(plan.createsCart,false); assert.equal(plan.assumesDiscount,false);
  const unavailable=planPaymentObservation({requested:true,authorized:true,availableMethods:[]}); assert.equal(unavailable.selected,null);
});
test('DSC-022/025 rolling distribution deduplicates observed runs and ignores unobserved methods', () => {
  const history=Array.from({length:7},(_,i)=>({runId:String(i),method:'interac',observed:true,observedAt:`2026-12-${10+i}T20:00:00Z`}));
  history.push({...history[0]}, {runId:'invented',method:'bitcoin',observed:false,observedAt:'2026-12-16T21:00:00Z'});
  const plan=planPaymentObservation({requested:true,authorized:true,availableMethods:['interac','bitcoin','standard'],history});
  assert.equal(plan.counts.interac,7); assert.equal(plan.counts.bitcoin,0); assert.equal(plan.selected,'bitcoin');
});
