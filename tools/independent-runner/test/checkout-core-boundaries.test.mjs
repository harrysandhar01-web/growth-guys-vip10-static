import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCheckout } from '../scripts/independent-checkout-runner.mjs';
import { prepareCheckoutHandoff, sha256 } from '../lib/checkout-capture-package.mjs';
import { testPng } from './fixtures/screenshot-png.mjs';
import { atomicJson, readJson } from '../lib/checkout-runner-state.mjs';

test('BRW-037/038 readiness recovery budget persists across different output directories',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'core-bounded-'));
  try {
    const module=path.join(root,'fixture-browser.mjs');
    fs.writeFileSync(module,"export const chromium={launch:async()=>{throw Error('Timeout 30000ms exceeded');}};");
    const current=path.join(root,'current.json');atomicJson(current,{code:'VIP10',status:'accepted',observedAt:'2026-12-15T20:00:00Z'});
    const env={RUNNER_PROFILE:'vip10',RUNNER_LIVE:'true',RUNNER_DATE:'2026-12-16',RUNNER_FIXTURE:'true',RUNNER_PLAYWRIGHT_MODULE:module,
      RUNNER_STATE_DIR:path.join(root,'state'),CURRENT_RECORD_PATH:current,MERCHANT_PRODUCTS_JSON:JSON.stringify([{url:'http://127.0.0.1:1/shop/fixture/'}])};
    let result;
    for(let i=1;i<=6;i++) {result=await runCheckout({...env,RUNNER_OUTPUT:path.join(root,'output-'+i)});assert.equal(result.exitCode,i===6?2:1);}
    assert.equal(result.reason,'browser_recovery_budget_exhausted');assert.equal(result.escalationRequired,true);
    assert.equal(readJson(result.ledgerPath).browserRecoveries,6);assert.equal(result.attemptsUsed,6);
    const seventh=await runCheckout({...env,RUNNER_OUTPUT:path.join(root,'output-7')});
    assert.equal(seventh.status,'terminal_stop');assert.equal(seventh.attemptsUsed,6);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('VAL-016/023 handoff rejects decoded blank, corrupt and mismatched originals before exact site validator',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'core-handoff-'));
  try {
    const site=path.join(root,'site');atomicJson(path.join(site,'public/api/current-record.json'),{code:'VIP10'});
    const capture=path.join(root,'capture');fs.mkdirSync(capture);const image=path.join(capture,'original.png');
    for(const [name,bytes,reason] of [['blank',testPng({blank:true}),'screenshot_blank'],['corrupt',Buffer.from('not PNG'),'screenshot_corrupt']]){
      fs.writeFileSync(image,bytes);
      atomicJson(path.join(capture,'checkout-package.json'),{profileId:'vip10',code:'VIP10',evidence:{path:'original.png',sha256:sha256(bytes),transformed:false}});
      const result=await prepareCheckoutHandoff({capturePackage:path.join(capture,'checkout-package.json'),profile:'vip10',siteSourceRoot:site,output:path.join(root,name)});
      assert.equal(result.reason,reason);assert.equal(result.ownerAccepted,false);assert.equal(result.publicationAuthorized,false);
      assert.deepEqual(fs.readFileSync(image),bytes);
    }
    const bytes=testPng();fs.writeFileSync(image,bytes);
    atomicJson(path.join(capture,'checkout-package.json'),{profileId:'vip10',code:'VIP10',evidence:{path:'original.png',sha256:'0'.repeat(64),transformed:false}});
    const result=await prepareCheckoutHandoff({capturePackage:path.join(capture,'checkout-package.json'),profile:'vip10',siteSourceRoot:site,output:path.join(root,'hash')});
    assert.equal(result.reason,'original_capture_integrity_mismatch');assert.equal(result.publicFilesChanged,false);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
