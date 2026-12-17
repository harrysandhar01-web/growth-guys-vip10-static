import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheckout } from '../scripts/independent-checkout-runner.mjs';
import { merchantFixture } from './fixtures/checkout-merchant-fixture.mjs';
import { requestDecision } from '../lib/checkout-runner-safety.mjs';
import { runnerConfig } from '../lib/checkout-runner-config.mjs';
import { openState, atomicJson, readJson, rotationOrder, eligiblePackage, receiptAccepted, fileHash } from '../lib/checkout-runner-state.mjs';
import { localDate, visibleAmount } from '../lib/checkout-runner-integrity.mjs';
import { executeWithRecovery } from '../scripts/execute-checkout-with-recovery.mjs';

let playwrightModule=process.env.RUNNER_TEST_PLAYWRIGHT_MODULE;
if(!playwrightModule){try{playwrightModule=fileURLToPath(import.meta.resolve('playwright'));}catch{}}
const fixtureEnv=(root,fixture,profile='vip10')=>({RUNNER_PROFILE:profile,RUNNER_DATE:'2026-12-16',RUNNER_LIVE:'true',RUNNER_FIXTURE:'true',
  RUNNER_STATE_DIR:path.join(root,'state'),RUNNER_OUTPUT:path.join(root,'run-1'),RUNNER_PLAYWRIGHT_MODULE:playwrightModule,
  CURRENT_RECORD_URL:fixture.origin+'/current',HISTORY_RECORD_URL:fixture.origin+'/history',MERCHANT_CART_URL:fixture.origin+'/cart/',MERCHANT_CHECKOUT_URL:fixture.origin+'/checkout/',
  MERCHANT_PRODUCTS_JSON:JSON.stringify([{url:fixture.origin+'/shop/previous/',name:'Previous fixture item'},{url:fixture.origin+'/shop/alternative/',name:'Alternative fixture item'}])});
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'runner-integration-'));

test('controlled localhost checkout captures original, rotates previous, reapplies coupon and blocks actual order/payment requests',{skip:!playwrightModule},async()=>{
  const root=temp();const fixture=await merchantFixture();
  try{
    const env=fixtureEnv(root,fixture);const result=await runCheckout(env);
    assert.equal(result.exitCode,0,JSON.stringify(result));assert.equal(result.status,'handoff_ready');
    assert.deepEqual(fixture.calls.product,['/shop/alternative/']);assert.equal(fixture.calls.add,1);
    assert.deepEqual(fixture.calls.coupon,[{code:'VIP10',scope:'cart'},{code:'VIP10',scope:'checkout'}]);
    assert.equal(fixture.calls.orders,0);assert.equal(fixture.calls.payments,0);
    const pkg=readJson(result.packagePath);assert.equal(pkg.evidence.kind,'original-screenshot');assert.equal(pkg.lineItems[0].quantity,1);
    assert.equal(pkg.totals.subtotal,60);assert.equal(pkg.totals.discount,6);assert.equal(pkg.totals.total,54);assert.equal(pkg.totals.tax,null);
    assert.equal(pkg.provenance.fixture,true);assert.match(pkg.provenance.observationContext,/NOT PRODUCTION/);
    assert.equal(eligiblePackage(pkg,env.RUNNER_OUTPUT),true);
    const png=fs.readFileSync(path.join(env.RUNNER_OUTPUT,pkg.evidence.path));assert.ok(png.length>1000);assert.equal(png.readUInt32BE(16)>0,true);
    const before=JSON.stringify(fixture.calls);
    const resumed=await runCheckout({...env,RUNNER_OUTPUT:path.join(root,'run-2')});assert.equal(resumed.status,'handoff_ready');
    assert.equal(resumed.packageSha256,result.packageSha256);assert.equal(resumed.observedAt,result.observedAt);assert.equal(JSON.stringify(fixture.calls),before);
    assert.equal(readJson(resumed.ledgerPath).attempts.length,1);
    // A parent acceptance receipt is bound to this exact lane/day/package hash.
    const receipt=path.join(root,'acceptance.json');atomicJson(receipt,{accepted:true,profileId:'vip10',code:'VIP10',dateKey:'2026-12-16',packageSha256:result.packageSha256,acceptedAt:'2026-12-16T20:00:00Z'});
    const accepted=await runCheckout({...env,RUNNER_OUTPUT:path.join(root,'run-3'),RUNNER_ACCEPTANCE_RECEIPT_PATH:receipt});assert.equal(accepted.status,'already_accepted');assert.equal(JSON.stringify(fixture.calls),before);
  }finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('GROWTH10 fixture is independent and never applies VIP10',{skip:!playwrightModule},async()=>{
  const root=temp();const fixture=await merchantFixture({code:'GROWTH10'});
  try{const result=await runCheckout(fixtureEnv(root,fixture,'growth10'));assert.equal(result.exitCode,0,JSON.stringify(result));
    assert.ok(fixture.calls.coupon.every(r=>r.code==='GROWTH10'));assert.match(result.ledgerPath,/growth10/);assert.equal(readJson(result.packagePath).profileId,'growth10');
  }finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('missing final merchant total cannot create eligible handoff even with valid coupon',{skip:!playwrightModule},async()=>{
  const root=temp();const fixture=await merchantFixture({missingTotal:true});
  try{const env=fixtureEnv(root,fixture);const result=await runCheckout(env);assert.equal(result.status,'terminal_stop');assert.match(result.reason,/facts_incomplete/);
    assert.equal(fs.existsSync(path.join(env.RUNNER_OUTPUT,'checkout-package.json')),false);assert.equal(result.handoffEligible,false);
  }finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('merchant challenge is terminal with no coupon/order and no retry after state restore',{skip:!playwrightModule},async()=>{
  const root=temp();const fixture=await merchantFixture({challenge:true});
  try{const env=fixtureEnv(root,fixture);const result=await runCheckout(env);assert.equal(result.status,'terminal_stop');assert.match(result.reason,/security_or_access/);
    const count=fixture.calls.product.length;await runCheckout({...env,RUNNER_OUTPUT:path.join(root,'run-2')});assert.equal(fixture.calls.product.length,count);assert.equal(fixture.calls.coupon.length,0);
  }finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('checkout-ready durable checkpoint resumes guest cart without another add or site attempt',{skip:!playwrightModule},async()=>{
  const root=temp();const fixture=await merchantFixture();
  try{const env=fixtureEnv(root,fixture);const result=await runCheckout(env);assert.equal(result.exitCode,0,JSON.stringify(result));
    const original=fs.readFileSync(path.join(result.evidenceRoot,'checkout-1.png'));
    const ledger=readJson(result.ledgerPath);ledger.stage='checkout_ready';ledger.packageSha256=null;ledger.terminal=false;atomicJson(result.ledgerPath,ledger);
    const resumed=await runCheckout({...env,RUNNER_OUTPUT:path.join(root,'resume')});assert.equal(resumed.exitCode,0,JSON.stringify(resumed));
    assert.deepEqual(fs.readFileSync(path.join(result.evidenceRoot,'checkout-1.png')),original);
    assert.equal(readJson(resumed.packagePath).evidence.path,'checkout-2.png');
    assert.equal(fixture.calls.add,1);assert.equal(readJson(resumed.ledgerPath).attempts.length,1);assert.equal(fixture.calls.coupon.at(-1).scope,'checkout');
  }finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('same-date accepted guard runs before browser import, attempts and merchant contact',async()=>{
  const root=temp();
  try{const current=path.join(root,'current.json');atomicJson(current,{profileId:'vip10',code:'VIP10',status:'Verified at checkout',observed_at:'2026-12-17T06:01:00Z'});
    const result=await runCheckout({RUNNER_PROFILE:'vip10',RUNNER_LIVE:'true',RUNNER_DATE:'2026-12-16',RUNNER_STATE_DIR:path.join(root,'state'),RUNNER_OUTPUT:path.join(root,'out'),CURRENT_RECORD_PATH:current,RUNNER_PLAYWRIGHT_MODULE:'/does/not/exist'});
    assert.equal(result.status,'already_accepted');assert.equal(result.attemptsUsed,0);assert.equal(readJson(result.ledgerPath).stage,'accepted');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('wrong lane current record fails closed before attempts/browser',async()=>{
  const root=temp();
  try{const file=path.join(root,'current.json');atomicJson(file,{code:'GROWTH10',status:'accepted',checkedAt:'2026-12-15T20:00:00Z'});
    const result=await runCheckout({RUNNER_PROFILE:'vip10',RUNNER_LIVE:'true',RUNNER_DATE:'2026-12-16',RUNNER_STATE_DIR:path.join(root,'state'),RUNNER_OUTPUT:path.join(root,'out'),CURRENT_RECORD_PATH:file});
    assert.equal(result.status,'terminal_stop');assert.equal(result.attemptsUsed,0);assert.equal(result.reason,'current_record_site_mismatch');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('durable sixth attempt prevents a seventh despite a changed output directory',async()=>{
  const root=temp();
  try{const s=openState(path.join(root,'state'),'vip10','2026-12-16');s.ledger.attempts=Array.from({length:6},(_,i)=>({attempt:i+1}));s.save();s.close();
    const current=path.join(root,'current.json');atomicJson(current,{code:'VIP10',status:'accepted',checkedAt:'2026-12-15T20:00:00Z'});
    const result=await runCheckout({RUNNER_PROFILE:'vip10',RUNNER_LIVE:'true',RUNNER_DATE:'2026-12-16',RUNNER_STATE_DIR:path.join(root,'state'),RUNNER_OUTPUT:path.join(root,'other-run'),CURRENT_RECORD_PATH:current});
    assert.equal(result.status,'terminal_stop');assert.equal(result.reason,'site_attempt_budget_exhausted');assert.equal(result.attemptsUsed,6);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('stable state lock rejects overlapping same-lane/day but allows peer lane',()=>{
  const root=temp();const a=openState(root,'vip10','2026-12-16');
  try{assert.throws(()=>openState(root,'vip10','2026-12-16'),/already_locked/);const b=openState(root,'growth10','2026-12-16');b.close();}finally{a.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('request guard permits guest coupon/cart/update Ajax and denies checkout, payment, private data and other coupon',()=>{
  const config=runnerConfig({MERCHANT_PRODUCTS_JSON:JSON.stringify([{url:'https://growthguys.com/shop/ghk-cu-100mg/'}])},'vip10');
  const decide=(url,method='POST',body='')=>requestDecision({url,method,body,contentType:'application/x-www-form-urlencoded'},config,'VIP10');
  for(const [url,body] of [['https://growthguys.com/?wc-ajax=apply_coupon','coupon_code=VIP10'],['https://growthguys.com/?wc-ajax=update_order_review','security=fixture'],['https://growthguys.com/shop/ghk-cu-100mg/','add-to-cart=2&quantity=1']])assert.equal(decide(url,'POST',body).allowed,true,url);
  for(const [url,body] of [['https://growthguys.com/?wc-ajax=checkout',''],['https://growthguys.com/checkout/','place_order=1'],['https://growthguys.com/payment',''],['https://growthguys.com/?wc-ajax=update_order_review','billing_email=person%40example.com'],['https://growthguys.com/?wc-ajax=apply_coupon','coupon_code=GROWTH10'],['https://bank.example/pay',''],['https://growthguys.com/cart/','unexpected_action=1']])assert.equal(decide(url,'POST',body).allowed,false,url+body);
  assert.equal(decide('https://growthguys.com/checkout/','GET').allowed,true);
});
test('rotation avoids previous product ahead of older/unseen candidate; amounts remain explicit',()=>{
  const candidates=[{url:'https://growthguys.com/shop/old/'},{url:'https://growthguys.com/shop/new/'}];
  assert.equal(rotationOrder(candidates,[{code:'VIP10',status:'accepted',checkedAt:'2026-12-15T20:00:00Z',productUrl:candidates[0].url}])[0].url,candidates[1].url);
  assert.equal(visibleAmount('Total CAD $54.00'),54);assert.equal(visibleAmount('Tax unknown'),null);assert.equal(visibleAmount('$54.00 $60.00'),null);
  assert.equal(localDate('2026-12-17T07:30:00Z'),'2026-12-17'); // Actual Vancouver midnight is 07:00 UTC after March 2026.
});
test('structured-only package and mismatched acceptance receipt cannot become accepted',()=>{
  assert.equal(eligiblePackage({checkoutVerified:true,handoffEligible:true,evidence:{kind:'structured-observation'}},'/tmp'),false);
  const ledger={profile:'vip10',dateKey:'2026-12-16',packageSha256:'a'.repeat(64)};
  assert.equal(receiptAccepted({accepted:true,profileId:'growth10',code:'VIP10',dateKey:ledger.dateKey,packageSha256:ledger.packageSha256,acceptedAt:'2026-12-16T20:00:00Z'},ledger,'VIP10'),false);
});
for(const mode of ['page-close','screenshot-failure']) {
  test('IND-052/053 actual isolated browser recovers '+mode+' without duplicate cart',{skip:!playwrightModule},async()=>{
    const root=temp(),fixture=await merchantFixture();
    try {
      const wrapper=path.join(root,'fixture-playwright.mjs');
      fs.writeFileSync(wrapper,`import fs from 'node:fs';import {chromium as real} from ${JSON.stringify(playwrightModule)};
let failed=false;export const chromium={launch:async options=>{const browser=await real.launch(options);const newContext=browser.newContext.bind(browser);
browser.newContext=async options=>{const context=await newContext(options);const newPage=context.newPage.bind(context);
context.newPage=async()=>{const page=await newPage();
${mode==='page-close'?`const goto=page.goto.bind(page);page.goto=async(...args)=>{if(!failed){failed=true;await page.close();}return goto(...args);};`:`const screenshot=page.screenshot.bind(page);page.screenshot=async options=>{if(!failed){failed=true;fs.writeFileSync(options.path,'ORIGINAL PARTIAL FIXTURE IMAGE');throw Error('transient screenshot timeout');}return screenshot(options);};`}
return page;};return context;};return browser;}};`);
      const env={...fixtureEnv(root,fixture),RUNNER_PLAYWRIGHT_MODULE:wrapper};
      const result=await executeWithRecovery(env,runCheckout,async()=>{});
      assert.equal(result.status,'handoff_ready',JSON.stringify(result));assert.equal(fixture.calls.add,1);
      assert.equal(fixture.calls.orders,0);assert.equal(fixture.calls.payments,0);
      const recovery=readJson(path.join(env.RUNNER_OUTPUT,'controlled-recovery-receipt.json'));
      if(mode==='page-close'){assert.equal(recovery.attempts.length,2);assert.equal(recovery.attempts[0].reason,'browser_page_closed');}
      else {const pkg=readJson(result.packagePath);assert.equal(pkg.evidence.path,'checkout-2.png');assert.equal(fs.readFileSync(path.join(result.evidenceRoot,'checkout-1.png'),'utf8'),'ORIGINAL PARTIAL FIXTURE IMAGE');}
    } finally {await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
  });
}
test('PRD-024 unavailable alternative falls back once and records repetition exception',{skip:!playwrightModule},async()=>{
  const root=temp(),fixture=await merchantFixture({unavailableAlternative:true});
  try{const result=await runCheckout(fixtureEnv(root,fixture));assert.equal(result.status,'handoff_ready',JSON.stringify(result));
    assert.deepEqual(fixture.calls.product,['/shop/alternative/','/shop/previous/']);assert.equal(fixture.calls.add,1);
    assert.deepEqual(readJson(result.ledgerPath).rotationExceptions,['previous_product_reused_no_usable_alternative']);
  }finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});
test('CHK-031 rejected exact coupon stops without checkout or payment',{skip:!playwrightModule},async()=>{
  const root=temp(),fixture=await merchantFixture({rejectCoupon:true});
  try{const result=await runCheckout(fixtureEnv(root,fixture));assert.equal(result.status,'terminal_stop');assert.match(result.reason,/exact_coupon_discount_unconfirmed/);
    assert.equal(fixture.calls.checkout,0);assert.equal(fixture.calls.orders,0);assert.equal(fixture.calls.payments,0);
  }finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});
