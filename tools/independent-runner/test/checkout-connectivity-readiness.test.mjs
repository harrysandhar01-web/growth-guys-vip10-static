import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { installSafety, requestDecision } from '../lib/checkout-runner-safety.mjs';
import { runnerConfig } from '../lib/checkout-runner-config.mjs';
import { RunnerFailure } from '../lib/checkout-browser-health.mjs';
import { retainScreenshot } from '../lib/checkout-runner-integrity.mjs';
import { storageBinding, verifyStoredBrowserState, validateAnonymousStorage } from '../lib/checkout-browser-storage.mjs';
import { runCheckout } from '../scripts/independent-checkout-runner.mjs';
import { executeWithRecovery } from '../scripts/execute-checkout-with-recovery.mjs';
import { controlledCapture } from '../scripts/controlled-checkout-capture.mjs';
import { atomicJson, openState, readJson } from '../lib/checkout-runner-state.mjs';

const config=runnerConfig({},'vip10');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'checkout-connectivity-'));
const guest=()=>({cookies:[{name:'wp_woocommerce_session_fixture',value:'anonymous-test-only',domain:'growthguys.com',path:'/'}],origins:[]});

for(const status of [401,403,429]) test(`same-origin AJAX ${status} latches security stop and aborts all later requests`,async()=>{
  const context=new EventEmitter();let handler,continued=0,aborted=0;
  context.route=async(_pattern,callback)=>{handler=callback;};
  const safety=await installSafety(context,config,'VIP10');
  const route={request:()=>({url:()=>config.cartUrl,method:()=> 'GET',postData:()=>null,headers:()=>({}),isNavigationRequest:()=>true,resourceType:()=> 'document'}),continue:async()=>{continued++;},abort:async()=>{aborted++;}};
  await handler(route);assert.equal(continued,1);
  context.emit('response',{url:()=>config.merchantOrigin+'/?wc-ajax=apply_coupon',status:()=>status});
  assert.throws(()=>safety.assert('coupon_application'),error=>error.code==='merchant_security_or_access_challenge' && error.retryable===false);
  await handler(route);assert.equal(aborted,1);assert.equal(continued,1);
  safety.cleanup();assert.equal(context.listenerCount('response'),0);
});
test('external denied responses cannot authorize or falsely clear a merchant latch',async()=>{
  const context=new EventEmitter();context.route=async()=>{};
  const safety=await installSafety(context,config,'VIP10');
  context.emit('response',{url:()=> 'https://unrelated.invalid/',status:()=>403});
  assert.doesNotThrow(()=>safety.assert());safety.cleanup();
});
test('credentialed URLs never become ordinary anonymous merchant reads',()=>{
  assert.equal(requestDecision({url:'https://user:pass@growthguys.com/cart/'},config,'VIP10').reason,'credentialed_request_blocked');
});

for(const code of ['merchant_security_or_access_challenge','merchant_checkout_url_changed_during_capture','merchant_tls_failure']) test('same-page screenshot retry does not swallow nonretryable '+code,async()=>{
  const root=temp();let screenshotCalls=0,validations=0,delays=0;
  try {
    await assert.rejects(()=>retainScreenshot({page:{screenshot:async()=>{screenshotCalls++;}},outputRoot:root,maxAttempts:5,allowed:()=>true,log:()=>{},delay:async()=>{delays++;},
      validateFacts:async()=>{validations++;throw new RunnerFailure(code,'original_screenshot_capture',false);}}),error=>error.code===code);
    assert.equal(validations,1);assert.equal(screenshotCalls,0);assert.equal(delays,0);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('only exact retained guest storage hash, mode, and origin may resume',()=>{
  const root=temp(),file=path.join(root,'browser-storage.json');
  try {
    const bytes=Buffer.from(JSON.stringify(guest()));fs.writeFileSync(file,bytes);
    const binding=storageBinding(bytes,config);
    assert.deepEqual(verifyStoredBrowserState(file,binding,config),guest());
    for(const patch of [{sha256:'0'.repeat(64)},{fixture:true},{merchantOrigin:'https://other.invalid'},{isolatedAnonymous:false}]) {
      assert.throws(()=>verifyStoredBrowserState(file,{...binding,...patch},config),/durable_browser_storage_integrity_failed/);
    }
    fs.writeFileSync(file,JSON.stringify({...guest(),cookies:[]}));
    assert.throws(()=>verifyStoredBrowserState(file,binding,config),/durable_browser_storage_integrity_failed/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
for(const [label,alter] of [
  ['cross-origin cookie',s=>s.cookies[0].domain='other.invalid'],
  ['merchant subdomain cookie',s=>s.cookies[0].domain='private.growthguys.com'],
  ['logged-in cookie',s=>s.cookies[0].name='wordpress_logged_in_fixture'],
  ['wordpress secure login cookie',s=>s.cookies[0].name='wordpress_sec_fixture'],
  ['private local storage',s=>s.origins=[{origin:'https://other.invalid',localStorage:[]}]],
]) test('restored storage rejects '+label,()=>{
  const storage=guest();alter(storage);assert.throws(()=>validateAnonymousStorage(storage,config.merchantOrigin),/durable_browser_storage_scope_mismatch/);
});
test('symlinked retained browser state is not replayed',()=>{
  const root=temp();try{
    const bytes=Buffer.from(JSON.stringify(guest())),original=path.join(root,'original');fs.writeFileSync(original,bytes);const file=path.join(root,'browser-storage.json');fs.symlinkSync(original,file);
    assert.throws(()=>verifyStoredBrowserState(file,storageBinding(bytes,config),config),/durable_browser_storage_invalid/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('valid-shaped but unbound restored state stops before browser import or another attempt',async()=>{
  const root=temp();try{
    const current=path.join(root,'current.json');atomicJson(current,{code:'VIP10',status:'accepted',observedAt:'2026-12-15T20:00:00Z'});
    const state=openState(path.join(root,'state'),'vip10','2026-12-16');
    Object.assign(state.ledger,{stage:'checkout_ready',productUrl:config.products[0].url,attempts:[{attempt:1}]});
    atomicJson(path.join(state.directory,'browser-storage.json'),guest());state.save();state.close();
    const result=await runCheckout({RUNNER_PROFILE:'vip10',RUNNER_DATE:'2026-12-16',RUNNER_LIVE:'true',RUNNER_OUTPUT:path.join(root,'out'),RUNNER_STATE_DIR:path.join(root,'state'),CURRENT_RECORD_PATH:current,RUNNER_PLAYWRIGHT_MODULE:'/never-import'});
    assert.equal(result.status,'terminal_stop');assert.equal(result.reason,'durable_browser_storage_integrity_failed');assert.equal(result.attemptsUsed,1);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('preflight exposes missing approval and unchecked reachability without network, state, or browser',async()=>{
  const root=temp(),originalFetch=globalThis.fetch;let calls=0;
  try{
    globalThis.fetch=async()=>{calls++;throw Error('network forbidden');};
    const result=await runCheckout({RUNNER_PROFILE:'vip10',RUNNER_OUTPUT:root,RUNNER_LIVE:'false',CURRENT_RECORD_URL:'https://growthguys.com/'});
    assert.equal(result.status,'preflight_only');assert.equal(calls,0);
    const preflight=readJson(path.join(root,'RUNNER_PREFLIGHT_ONLY.json'));
    assert.equal(preflight.merchantNetworkEnabled,false);assert.equal(preflight.readiness.approvalReason,'merchant_approval_source_required');
    assert.equal(preflight.readiness.approvedExecutionHost,false);assert.equal(preflight.readiness.merchantReachabilityChecked,false);
    assert.equal(preflight.readiness.browserDependencyChecked,false);
  }finally{globalThis.fetch=originalFetch;fs.rmSync(root,{recursive:true,force:true});}
});
test('invalid merchant configuration is actionable preflight failure detail, never network readiness',async()=>{
  const root=temp();try{
    await runCheckout({RUNNER_PROFILE:'vip10',RUNNER_OUTPUT:root,RUNNER_LIVE:'false',MERCHANT_PRODUCT_URL:'http://growthguys.com/shop/item/'});
    const preflight=readJson(path.join(root,'RUNNER_PREFLIGHT_ONLY.json'));
    assert.equal(preflight.readiness.configurationValid,false);assert.equal(preflight.readiness.reason,'unsupported_merchant_origin');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('HTTP429 stops controlled recovery even if caller incorrectly marks it retryable',async()=>{
  const root=temp();let calls=0;try{
    await executeWithRecovery({RUNNER_PROFILE:'vip10',RUNNER_OUTPUT:root},async()=>{calls++;return {exitCode:1,status:'resume_required',reason:'merchant_route_http_429',retryable:true};},async()=>{});
    assert.equal(calls,1);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('controlled fixture capture rejects used original output before even starting fixture',async()=>{
  const root=temp(),file=path.join(root,'checkout-1.png');fs.writeFileSync(file,'ORIGINAL TEST DIAGNOSTIC');
  try{
    const before=fs.statSync(file).mtimeMs;
    await assert.rejects(()=>controlledCapture({RUNNER_OUTPUT:root}),/controlled_capture_output_already_used/);
    assert.equal(fs.readFileSync(file,'utf8'),'ORIGINAL TEST DIAGNOSTIC');assert.equal(fs.statSync(file).mtimeMs,before);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
for (const denial of [
  new RunnerFailure('http_403', 'original_screenshot_capture', true),
  Error('HTTP/2 403 after timeout'), Error('CAPTCHA'), Error('ACCESS_DENIED'),
  Object.assign(Error('timeout'), {statusCode: 401}),
  Error('network timeout', {cause: Object.assign(Error('request failed'), {response:{status:'429'}})})
]) test('capture stops immediately and preserves partial bytes on ' + denial.message, async () => {
  const root = temp(), events = [];
  try {
    await assert.rejects(retainScreenshot({
      page:{screenshot:async ({path:file}) => {fs.writeFileSync(file,'partial');throw denial;}},
      outputRoot:root, maxAttempts:7, allowed:()=>true,
      delay:async()=>assert.fail('denial must not delay or retry'),
      log:(event,data)=>events.push([event,data])
    }), e=>e.code==='merchant_security_or_access_challenge' && e.retryable===false);
    assert.deepEqual(events,[['evidence_capture_stopped',{attempt:1,error:'merchant_security_or_access_challenge',originalPreserved:true}]]);
    assert.deepEqual(fs.readdirSync(root),['checkout-1.png']);
    assert.equal(fs.readFileSync(path.join(root,'checkout-1.png'),'utf8'),'partial');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});

test('seven transient screenshot timeouts consume six retries and one final stop', async () => {
  const root=temp(), events=[];
  try {
    const result=await retainScreenshot({page:{screenshot:async()=>{throw Error('timeout after 403 ms');}},
      outputRoot:root,maxAttempts:7,allowed:()=>true,delay:async()=>{},log:event=>events.push(event)});
    assert.equal(result,null);
    assert.deepEqual(events,[...Array(6).fill('evidence_capture_retry'),'evidence_capture_stopped']);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
