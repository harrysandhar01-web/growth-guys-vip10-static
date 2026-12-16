import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { merchantBlocked } from '../lib/checkout-runner-integrity.mjs';
const profile=process.env.RUNNER_PROFILE;
if(!['vip10','growth10'].includes(profile))throw Error('unknown_site_profile');
const output=path.resolve(process.env.RUNNER_OUTPUT || `private-results/${profile}`);fs.mkdirSync(output,{recursive:true});
const browser=await chromium.launch({headless:true});
const context=await browser.newContext({locale:'en-CA'});
const page=await context.newPage();
// A catalog diagnostic permits only GET/HEAD and never cart, checkout or
// payment mutation. Security challenges are retained, not evaded or solved.
await page.route('**/*',r=>{ const u=new URL(r.request().url());if(!['GET','HEAD'].includes(r.request().method())||/\/cart\b|\/checkout\b|add-to-cart|wc-ajax|order-pay|btcpay/i.test(u.pathname+u.search))return r.abort('blockedbyclient');return r.continue(); });
const receipt={profile,kind:'read_only_catalog_connectivity',merchantContact:true,merchantUrl:'https://growthguys.com/',startedAt:new Date().toISOString(),cartCreated:false,couponApplied:false,checkoutReached:false,orderSubmitted:false,paymentSubmitted:false,attempts:[]};
try{
 for(let i=1;i<=3;i++){
  try{const r=await page.goto(receipt.merchantUrl,{waitUntil:'domcontentloaded',timeout:30000});const body=await page.locator('body').innerText();const blocked=merchantBlocked(r?.status(),body);receipt.attempts.push({attempt:i,at:new Date().toISOString(),httpStatus:r?.status(),title:await page.title(),finalUrl:page.url(),blocked});fs.writeFileSync(path.join(output,'catalog-original.html'),await page.content());await page.screenshot({path:path.join(output,'catalog-original.png'),fullPage:true}).catch(e=>{receipt.captureError=String(e.message)});receipt.status=blocked?'merchant_security_restriction':r?.ok()?'catalog_access_confirmed':'catalog_http_failure';break;}catch(e){receipt.attempts.push({attempt:i,at:new Date().toISOString(),error:String(e.message)});if(i===3)receipt.status='catalog_transport_unavailable';else await page.waitForTimeout(1000);}
 }
}finally{receipt.completedAt=new Date().toISOString();fs.writeFileSync(path.join(output,'catalog-access-receipt.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));await browser.close();}
if(receipt.status!=='catalog_access_confirmed')process.exitCode=1;
