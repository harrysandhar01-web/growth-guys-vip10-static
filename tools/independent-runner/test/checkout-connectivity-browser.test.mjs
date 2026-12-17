import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { merchantFixture } from './fixtures/checkout-merchant-fixture.mjs';
import { runCheckout } from '../scripts/independent-checkout-runner.mjs';
import { executeWithRecovery } from '../scripts/execute-checkout-with-recovery.mjs';
import { readJson, atomicJson } from '../lib/checkout-runner-state.mjs';

let playwrightModule=process.env.RUNNER_TEST_PLAYWRIGHT_MODULE;
if(!playwrightModule){try{playwrightModule=fileURLToPath(import.meta.resolve('playwright'));}catch{}}
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'checkout-connectivity-browser-'));
const envFor=(root,fixture)=>({RUNNER_PROFILE:'vip10',RUNNER_DATE:'2026-12-16',RUNNER_LIVE:'true',RUNNER_FIXTURE:'true',RUNNER_STATE_DIR:path.join(root,'state'),RUNNER_OUTPUT:path.join(root,'out'),RUNNER_PLAYWRIGHT_MODULE:playwrightModule,
  CURRENT_RECORD_URL:fixture.origin+'/current',MERCHANT_CART_URL:fixture.origin+'/cart/',MERCHANT_CHECKOUT_URL:fixture.origin+'/checkout/',MERCHANT_PRODUCTS_JSON:JSON.stringify([{url:fixture.origin+'/shop/alternative/'}])});

for(const status of [403,429]) test(`actual localhost browser stops on AJAX ${status} before checkout and never retries`,{skip:!playwrightModule},async()=>{
  const root=temp(),fixture=await merchantFixture({couponStatus:status});
  try{
    const env=envFor(root,fixture),result=await executeWithRecovery(env,runCheckout,async()=>{});
    assert.equal(result.status,'terminal_stop');assert.equal(result.reason,'merchant_security_or_access_challenge');assert.equal(result.retryable,false);
    assert.equal(result.attemptsUsed,1);assert.equal(fixture.calls.coupon.length,1);assert.equal(fixture.calls.checkout,0);assert.equal(fixture.calls.orders,0);assert.equal(fixture.calls.payments,0);
    assert.equal(readJson(path.join(env.RUNNER_OUTPUT,'controlled-recovery-receipt.json')).attempts.length,1);
    const before=JSON.stringify(fixture.calls);
    const repeated=await runCheckout({...env,RUNNER_OUTPUT:path.join(root,'other-output')});assert.equal(repeated.status,'terminal_stop');assert.equal(JSON.stringify(fixture.calls),before);
  }finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('actual retained anonymous guest state cannot be altered then replayed into a browser',{skip:!playwrightModule},async()=>{
  const root=temp(),fixture=await merchantFixture();
  try{
    const env=envFor(root,fixture),first=await runCheckout(env);assert.equal(first.status,'handoff_ready',JSON.stringify(first));
    const ledger=readJson(first.ledgerPath);assert.match(ledger.browserStorage.sha256,/^[a-f0-9]{64}$/);assert.equal(ledger.browserStorage.isolatedAnonymous,true);
    ledger.stage='checkout_ready';ledger.terminal=false;atomicJson(first.ledgerPath,ledger);
    const file=path.join(first.stateDirectory,'browser-storage.json'),storage=readJson(file);storage.cookies[0].value='TAMPERED TEST-ONLY GUEST ID';atomicJson(file,storage);
    const before=JSON.stringify(fixture.calls),result=await runCheckout({...env,RUNNER_OUTPUT:path.join(root,'tampered-resume')});
    assert.equal(result.status,'terminal_stop');assert.equal(result.reason,'durable_browser_storage_integrity_failed');assert.equal(result.attemptsUsed,1);assert.equal(JSON.stringify(fixture.calls),before);
  }finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});

test('handoff export refuses to overwrite a different existing original screenshot',{skip:!playwrightModule},async()=>{
  const root=temp(),fixture=await merchantFixture();
  try{
    const env=envFor(root,fixture),first=await runCheckout(env);assert.equal(first.status,'handoff_ready',JSON.stringify(first));
    const repeat=await runCheckout(env);assert.equal(repeat.status,'handoff_ready');
    const pkg=readJson(first.packagePath),originalFile=path.join(first.evidenceRoot,pkg.evidence.path),original=fs.readFileSync(originalFile);
    const next=path.join(root,'existing-output');fs.mkdirSync(next);const destination=path.join(next,pkg.evidence.path);fs.writeFileSync(destination,'DIFFERENT ORIGINAL DIAGNOSTIC');const timestamp=fs.statSync(destination).mtimeMs;
    const before=JSON.stringify(fixture.calls),result=await runCheckout({...env,RUNNER_OUTPUT:next});
    assert.equal(result.status,'terminal_stop');assert.equal(result.reason,'durable_handoff_export_collision');
    assert.equal(fs.readFileSync(destination,'utf8'),'DIFFERENT ORIGINAL DIAGNOSTIC');assert.equal(fs.statSync(destination).mtimeMs,timestamp);assert.deepEqual(fs.readFileSync(originalFile),original);assert.equal(JSON.stringify(fixture.calls),before);
  }finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});
