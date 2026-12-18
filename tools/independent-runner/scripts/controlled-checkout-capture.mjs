import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { executeWithRecovery } from './execute-checkout-with-recovery.mjs';
import { localDate } from '../lib/checkout-runner-integrity.mjs';
import { merchantFixture } from '../test/fixtures/checkout-merchant-fixture.mjs';

export async function controlledCapture(env = process.env) {
  const profile=env.RUNNER_PROFILE || 'vip10';
  if(!['vip10','growth10'].includes(profile)) throw Error('unknown_site_profile');
  if(!env.RUNNER_OUTPUT) throw Error('explicit_private_runner_output_required');
  const dateKey=env.RUNNER_DATE || localDate(new Date());
  if(!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw Error('state_identity_invalid');
  const output=path.resolve(env.RUNNER_OUTPUT);
  if(output.split(path.sep).some(p=>['public','accepted','owner-records','.pages-deploy'].includes(p))) throw Error('fixture_private_output_required');
  fs.mkdirSync(output,{recursive:true,mode:0o700});
  // Check before starting even the local fixture. Originals are never a replaceable test cache.
  if(fs.readdirSync(output).length) throw Error('controlled_capture_output_already_used');
  try { fs.mkdirSync(path.join(output,'.controlled-capture-claim')); }
  catch(error) { if(error.code==='EEXIST') throw Error('controlled_capture_output_already_used'); throw error; }
  const fixture=await merchantFixture({code:profile.toUpperCase()});
  try {
    const result=await executeWithRecovery({RUNNER_PROFILE:profile,RUNNER_DATE:dateKey,RUNNER_LIVE:'true',RUNNER_FIXTURE:'true',
      RUNNER_OUTPUT:output,RUNNER_STATE_DIR:env.RUNNER_STATE_DIR || path.join(output,'fixture-state'),
      RUNNER_PLAYWRIGHT_MODULE:env.RUNNER_TEST_PLAYWRIGHT_MODULE,
      TEST_BROWSER_ENDPOINT:env.TEST_BROWSER_ENDPOINT,TEST_BROWSER_TOKEN:env.TEST_BROWSER_TOKEN,
      CURRENT_RECORD_URL:fixture.origin+'/current',HISTORY_RECORD_URL:fixture.origin+'/history',MERCHANT_CART_URL:fixture.origin+'/cart/',MERCHANT_CHECKOUT_URL:fixture.origin+'/checkout/',
      MERCHANT_PRODUCTS_JSON:JSON.stringify([{url:fixture.origin+'/shop/previous/',name:'Previous fixture item'},{url:fixture.origin+'/shop/alternative/',name:'Alternative fixture item'}])});
    const receipt={...result,fixture:true,productionMerchantContacted:false,publicFilesModified:false,ordersReceived:fixture.calls.orders,paymentsReceived:fixture.calls.payments,fixtureCalls:fixture.calls};
    fs.writeFileSync(path.join(output,'controlled-capture-receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
    console.log(JSON.stringify(receipt));return receipt;
  } finally { await fixture.close(); }
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  controlledCapture().then(result=>{process.exitCode=result.exitCode;}).catch(error=>{console.error(error.stack || error);process.exitCode=1;});
}
