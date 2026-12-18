import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {serve} from './cloud-browser-service.mjs';
import {controlledCapture} from './controlled-checkout-capture.mjs';
import {merchantFixture} from '../test/fixtures/checkout-merchant-fixture.mjs';
import {executeWithRecovery} from './execute-checkout-with-recovery.mjs';
import {openBrowser} from '../lib/cloud-browser.mjs';

const profile = process.env.RUNNER_PROFILE;
const root = path.resolve(process.env.REHEARSAL_OUTPUT);
const token = randomBytes(32).toString('hex');
const {server,backend} = await serve({chromium, profile, token, key:fs.readFileSync(process.env.BROWSER_KEY_FILE),
  cert:fs.readFileSync(process.env.BROWSER_CERT_FILE),host:'127.0.0.1',port:0,fixture:true});
try {
  const endpoint='wss://127.0.0.1:'+server.address().port+'/'+profile;
  const env={RUNNER_PROFILE:profile,TEST_BROWSER_ENDPOINT:endpoint,TEST_BROWSER_TOKEN:token};
  await assert.rejects(openBrowser(chromium,{...env,TEST_BROWSER_TOKEN:'0'.repeat(64)},profile,{fixture:true}),/connection_denied/);
  const result=await controlledCapture({...env,RUNNER_OUTPUT:path.join(root,'capture')});
  assert.equal(result.status,'handoff_ready');
  assert.equal(result.ordersReceived,0); assert.equal(result.paymentsReceived,0);
  const pkg=JSON.parse(fs.readFileSync(result.packagePath));
  assert.equal(pkg.fixture,true); assert.equal(pkg.code,profile.toUpperCase()); assert.equal(pkg.provenance.githubActions,false);
  for (const status of [403,429]) {
    const fixture=await merchantFixture({code:profile.toUpperCase(),couponStatus:status});
    try {
      const blocked=await executeWithRecovery({...env,RUNNER_FIXTURE:'true',RUNNER_LIVE:'true',
        RUNNER_STATE_DIR:path.join(root,'state-'+status),RUNNER_OUTPUT:path.join(root,'blocked-'+status),
        CURRENT_RECORD_URL:fixture.origin+'/current',MERCHANT_PRODUCTS_JSON:JSON.stringify([{url:fixture.origin+'/shop/alternative/'}])});
      assert.equal(blocked.status,'terminal_stop'); assert.equal(blocked.attemptsUsed,1);
      assert.equal(blocked.reason,'merchant_security_or_access_challenge');
      assert.equal(fixture.calls.coupon.length,1); assert.equal(fixture.calls.checkout,0);
      assert.equal(fixture.calls.orders+fixture.calls.payments,0);
    } finally { await fixture.close(); }
  }
  fs.writeFileSync(path.join(root,'desktop-receipt.json'),JSON.stringify({profile,checkedAt:new Date().toISOString(),
    fixture:true,merchantContacted:false,publication:false,transport:'Playwright over TLS',headed:true,
    screenshotSha256:pkg.evidence.sha256,deniedInvalidCredential:true,terminalStops:[403,429],orders:0,payments:0},null,2)+'\n',{flag:'wx'});
} finally { await backend.close(); }
