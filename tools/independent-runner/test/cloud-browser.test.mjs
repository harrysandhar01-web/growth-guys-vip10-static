import test from 'node:test';
import assert from 'node:assert/strict';
import {digest,openBrowser,browserConnection} from '../lib/cloud-browser.mjs';
import {sealGuest,unsealGuest} from '../lib/checkout-browser-storage.mjs';
const token='3'.repeat(64);
for (const profile of ['growth10','vip10']) {
  const endpoint='wss://desktop.example.invalid/'+profile;
  const host={kind:'cloud_playwright',endpointSha256:digest(endpoint)};
  const env={CHECKOUT_BROWSER_ENDPOINT:endpoint,CHECKOUT_BROWSER_TOKEN:token};
  const config={merchantAccess:{authorized:true,executionHost:host}};
  test(profile+' connects only to the declared endpoint and never falls back locally', async()=>{
    let calls=0;
    const chromium={connect:async(url,opts)=>{
      calls++; assert.equal(url,endpoint); assert.equal(opts.headers.Authorization,'Bearer '+token);
      throw Error('403 '+token);
    }};
    await assert.rejects(openBrowser(chromium,env,profile,config),{message:'cloud_browser_connection_denied',retryable:false});
    assert.equal(calls,1);
    for(const url of [endpoint+'?debug=true',endpoint+'#fragment',endpoint.replace('wss:', 'ws:'),endpoint.replace(profile,'other'),endpoint.replace('desktop','other'),endpoint.replace('desktop','user@desktop')]) {
      assert.throws(()=>browserConnection({...env,CHECKOUT_BROWSER_ENDPOINT:url},profile,host),/binding_invalid/);
    }
    await assert.rejects(openBrowser(chromium,{},profile,config),/binding_invalid/);
    await assert.rejects(openBrowser(chromium,env,profile,{}),/approval_required/);
    assert.equal(calls,1);
  });
  test(profile+' guest state is confidential and bound to one lane and original run',()=>{
    const guest={cookies:[{value:'private-cookie'}],origins:[]};
    const enc=sealGuest(guest,token,profile);
    assert.ok(!JSON.stringify(enc).includes('private-cookie'));
    assert.deepEqual(unsealGuest(enc,token,profile),guest);
    assert.throws(()=>unsealGuest(enc,token,profile+'2'),/integrity/);
    assert.throws(()=>unsealGuest({...enc,data:'aaaa'},token,profile),/integrity/);
  });
}

import {assertRecordRoutes} from '../lib/checkout-readback.mjs';
test('readback binds automated evidence to its original event and manual evidence to its publication',()=>{
  const ref='vip10-checkout-20261216052600-49727167244';
  const record={record_reference:ref,record_url:'/owner-records/'+ref+'/',evidence_url:'/evidence/'+ref+'/checkout.jpg'};
  assertRecordRoutes(record,'vip10',{});
  const event='vip10-2026-12-17-github-123-1-1234567890000';
  record.evidence_url='/evidence/'+event+'/checkout.png';
  assertRecordRoutes(record,'vip10',{evidence_event_key:event});
  for (const wrong of ['growth10-other','vip10-unrelated','../'+event]) {
    assert.throws(()=>assertRecordRoutes(record,'vip10',{evidence_event_key:wrong}),/binding_invalid/);
  }
  assert.throws(()=>assertRecordRoutes(record,'growth10',{}),/binding_invalid/);
});

for (const profile of ['growth10','vip10']) {
  const endpoint='wss://desktop.example.invalid/'+profile;
  const executionHost={kind:'cloud_playwright',endpointSha256:digest(endpoint)};
  const env={CHECKOUT_BROWSER_ENDPOINT:endpoint,CHECKOUT_BROWSER_TOKEN:token};
  const merchantAccess={authorized:true,executionHost};
  test(profile+' requires literal authorization and separates fixture credentials',async()=>{
    let connects=0;
    const client={connect:async()=>{ connects++; },launch:async()=>42};
    for(const authorized of ['false',1,{}]) {
      await assert.rejects(openBrowser(client,env,profile,{merchantAccess:{...merchantAccess,authorized}}),/approval_required/);
    }
    assert.equal(await openBrowser(client,env,profile,{fixture:true,merchantAccess}),42);
    assert.equal(connects,0);
  });
  test(profile+' denial wins over connection retry signals',async()=>{
    for(const failure of [Error('403 ECONNRESET'),{message:'ETIMEDOUT',cause:{status:429}},
      {message:'ECONNREFUSED',response:{status:401}},Error('captcha Timeout 20000ms exceeded'),
      {message:'ECONNRESET',accessDenied:true},null]) {
      await assert.rejects(openBrowser({connect:async()=>{throw failure;}},env,profile,{merchantAccess}),
        {message:'cloud_browser_connection_denied',retryable:false});
    }
    await assert.rejects(openBrowser({connect:async()=>{throw Error('ECONNRESET');}},env,profile,{merchantAccess}),
      {message:'cloud_browser_temporarily_unavailable',retryable:true});
  });
}
