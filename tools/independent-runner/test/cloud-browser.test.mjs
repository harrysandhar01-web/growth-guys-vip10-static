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
