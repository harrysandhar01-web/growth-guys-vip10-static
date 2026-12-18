import fs from 'node:fs';
import path from 'node:path';
import { merchantBlocked } from '../lib/checkout-runner-integrity.mjs';
import { openBrowser } from '../lib/cloud-browser.mjs';
import { merchantAccess } from '../lib/checkout-merchant-access.mjs';
const profile=process.env.RUNNER_PROFILE;
if(!['vip10','growth10'].includes(profile))throw Error('unknown_site_profile');
const output=path.resolve(process.env.RUNNER_OUTPUT || `private-results/${profile}`);fs.mkdirSync(output,{recursive:true});
const receiptPath=path.join(output,'catalog-access-receipt.json');
if(fs.existsSync(receiptPath)||fs.existsSync(path.join(output,'catalog-original.html'))||fs.existsSync(path.join(output,'catalog-original.png')))throw Error('catalog_original_output_already_used');
const access=merchantAccess(process.env,profile,'https://growthguys.com');
if(!access.authorized){
 const receipt={profile,kind:'read_only_catalog_connectivity',status:'merchant_access_not_authorized',...access,merchantContact:false,attempts:[],cartCreated:false,couponApplied:false,checkoutReached:false,orderSubmitted:false,paymentSubmitted:false};
 fs.writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(receipt));process.exitCode=2;
}else{
 const {chromium}=await import('playwright');
 const browser=await openBrowser(chromium,process.env,profile,{merchantAccess:access});
 const context=await browser.newContext({locale:'en-CA',serviceWorkers:'block'});
 const page=await context.newPage();
 // This diagnostic permits same-origin catalog GET/HEAD only. No challenge solving.
 await context.route('**/*',r=>{const u=new URL(r.request().url());if(u.origin!=='https://growthguys.com'||!['GET','HEAD'].includes(r.request().method())||/\/cart\b|\/checkout\b|add-to-cart|wc-ajax|order-pay|btcpay|payment/i.test(u.pathname+u.search))return r.abort('blockedbyclient');return r.continue();});
 const receipt={profile,kind:'read_only_catalog_connectivity',merchantContact:true,merchantUrl:'https://growthguys.com/',startedAt:new Date().toISOString(),merchantAccess:access,cartCreated:false,couponApplied:false,checkoutReached:false,orderSubmitted:false,paymentSubmitted:false,attempts:[]};
 try{
  // One materially approved diagnostic; a timeout is not permission to repeat.
  const r=await page.goto(receipt.merchantUrl,{waitUntil:'domcontentloaded',timeout:30000});const body=await page.locator('body').innerText();const blocked=merchantBlocked(r?.status(),body);
  receipt.attempts.push({attempt:1,at:new Date().toISOString(),httpStatus:r?.status(),title:await page.title(),finalUrl:page.url(),blocked});
  fs.writeFileSync(path.join(output,'catalog-original.html'),await page.content(),{flag:'wx',mode:0o600});
  await page.screenshot({path:path.join(output,'catalog-original.png'),fullPage:true}).catch(e=>{receipt.captureError=String(e.message)});
  receipt.status=blocked?'merchant_security_restriction':r?.ok()?'catalog_access_confirmed':'catalog_http_failure';
 }catch(e){receipt.attempts.push({attempt:1,at:new Date().toISOString(),error:String(e.message)});receipt.status='catalog_transport_unavailable';}
 finally{receipt.completedAt=new Date().toISOString();fs.writeFileSync(receiptPath,JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});console.log(JSON.stringify(receipt));await browser.close();}
 if(receipt.status!=='catalog_access_confirmed')process.exitCode=1;
}
