import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {localDate,alreadyVerified,merchantBlocked,assessCouponRow,retainScreenshot,readVisibleFacts} from '../lib/checkout-runner-integrity.mjs';

test('Vancouver date crosses UTC midnight without allowing another same-day record',()=>{
  assert.equal(localDate('2026-12-12T05:01:00Z'),'2026-12-11');
  assert.equal(localDate('2026-07-12T04:01:00Z'),'2026-07-11');
  const r={code:'VIP10',status:'Verified at checkout',observed_at:'2026-12-12T05:01:00Z'};
  assert.equal(alreadyVerified(r,'VIP10','2026-12-11'),true);
  assert.equal(alreadyVerified(r,'GROWTH10','2026-12-11'),false);
  assert.equal(alreadyVerified({...r,status:'cart'},'VIP10','2026-12-11'),false);
  assert.equal(localDate('not-a-date'),null);
});
test('a coupon mention, zero reduction, wrong code, or rejection is not acceptance',()=>{
  const ok={code:'VIP10',rowText:'Coupon: VIP10 -$5.00',bodyText:'Coupon code applied successfully'};
  assert.equal(assessCouponRow(ok),true);
  for(const rowText of ['VIP10','VIP10 $0.00','VIP10 -$0.00','GROWTH10 -$5.00','VIP100 -$5.00']) assert.equal(assessCouponRow({...ok,rowText}),false,rowText);
  assert.equal(assessCouponRow({...ok,bodyText:'Coupon is invalid'}),false);
});
test('merchant restrictions are terminal signals',()=>{
  for(const n of [401,403,429]) assert.equal(merchantBlocked(n,''),true);
  assert.equal(merchantBlocked(200,'Verify you are human'),true);
  assert.equal(merchantBlocked(200,'Normal page'),false);
});
test('five screenshot failures do not create evidence or return a bogus path',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'capture-'));
  let calls=0;
  try {
    const r=await retainScreenshot({page:{screenshot:async({path:p})=>{calls++;fs.writeFileSync(p,'bad');throw Error('failed');}},outputRoot:dir,maxAttempts:5,allowed:()=>true,log:()=>{},delay:async()=>{}});
    assert.equal(calls,5);assert.equal(r,null);assert.deepEqual(fs.readdirSync(dir),[]);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test('same-page retry retains only a valid original and its hash',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'capture-'));
  let calls=0;
  try {
    const r=await retainScreenshot({page:{screenshot:async({path:p})=>{calls++;fs.writeFileSync(p,calls===1?Buffer.from('bad'):Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(1200)]));}},outputRoot:dir,maxAttempts:5,allowed:()=>true,log:()=>{},delay:async()=>{}});
    assert.equal(calls,2);assert.match(r.sha256,/^[a-f0-9]{64}$/);assert.equal(fs.readdirSync(dir).length,1);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test('both real runner preflights exit successfully without any configured network',()=>{
  const script=fileURLToPath(new URL('../scripts/independent-checkout-runner.mjs',import.meta.url));
  for(const profile of ['vip10','growth10']){
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'preflight-'));
    try{
      const r=spawnSync(process.execPath,[script],{env:{...process.env,RUNNER_PROFILE:profile,RUNNER_OUTPUT:dir,RUNNER_LIVE:'false',CURRENT_RECORD_URL:'http://127.0.0.1:1/fail'},encoding:'utf8',timeout:5000});
      assert.equal(r.status,0,r.stderr);const p=JSON.parse(fs.readFileSync(path.join(dir,'RUNNER_PREFLIGHT_ONLY.json')));
      assert.equal(p.profile,profile);assert.equal(p.live,false);
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
  }
});

test('visible checkout fields retain merchant text and leave missing amounts unknown',async()=>{
  const page={locator:sel=>({first:()=>({
    count:async()=>sel.includes('.tax-total')||sel.includes('.fee')?0:1,
    isVisible:async()=>!sel.includes('.woocommerce-shipping-totals'),
    innerText:async()=>sel.includes('.order-total')?'Total CAD $54.00':sel.includes('.cart-subtotal')?'Subtotal CAD $60.00':sel.includes('.cart-discount')?'Coupon VIP10 -$6.00':'Example product'
  })})};
  const result=await readVisibleFacts(page,'VIP10','checkout');
  assert.equal(result.visibleText.total,'Total CAD $54.00');
  assert.equal(result.visibleText.codeDiscount,'Coupon VIP10 -$6.00');
  assert.equal(result.visibleText.tax,null);
  assert.equal(result.visibleText.shipping,null);
  assert.equal(result.visibleText.paymentAdjustment,null);
  assert.deepEqual(result.missingFields,['shipping','tax','paymentAdjustment']);
});
