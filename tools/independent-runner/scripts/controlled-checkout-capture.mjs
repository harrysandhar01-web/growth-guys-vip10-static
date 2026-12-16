import fs from 'node:fs';
import path from 'node:path';
import { runCheckout } from './independent-checkout-runner.mjs';
import { merchantFixture } from '../test/fixtures/checkout-merchant-fixture.mjs';

const profile=process.env.RUNNER_PROFILE || 'vip10';
if(!['vip10','growth10'].includes(profile)) throw Error('unknown_site_profile');
if(!process.env.RUNNER_OUTPUT) throw Error('explicit_private_runner_output_required');
const output=path.resolve(process.env.RUNNER_OUTPUT);
if(output.split(path.sep).some(p=>['public','accepted','owner-records','.pages-deploy'].includes(p))) throw Error('fixture_private_output_required');
fs.mkdirSync(output,{recursive:true});
const fixture=await merchantFixture({code:profile.toUpperCase()});
try {
  const result=await runCheckout({RUNNER_PROFILE:profile,RUNNER_DATE:'2026-12-16',RUNNER_LIVE:'true',RUNNER_FIXTURE:'true',
    RUNNER_OUTPUT:output,RUNNER_STATE_DIR:process.env.RUNNER_STATE_DIR || path.join(output,'fixture-state'),
    RUNNER_PLAYWRIGHT_MODULE:process.env.RUNNER_TEST_PLAYWRIGHT_MODULE,
    CURRENT_RECORD_URL:fixture.origin+'/current',HISTORY_RECORD_URL:fixture.origin+'/history',MERCHANT_CART_URL:fixture.origin+'/cart/',MERCHANT_CHECKOUT_URL:fixture.origin+'/checkout/',
    MERCHANT_PRODUCTS_JSON:JSON.stringify([{url:fixture.origin+'/shop/previous/',name:'Previous fixture item'},{url:fixture.origin+'/shop/alternative/',name:'Alternative fixture item'}])});
  const receipt={...result,fixture:true,productionMerchantContacted:false,publicFilesModified:false,ordersReceived:fixture.calls.orders,paymentsReceived:fixture.calls.payments,fixtureCalls:fixture.calls};
  fs.writeFileSync(path.join(output,'controlled-capture-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt));process.exitCode=result.exitCode;
} finally { await fixture.close(); }
