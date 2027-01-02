import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { merchantFixture } from './fixtures/checkout-merchant-fixture.mjs';
import { runCheckout } from '../scripts/independent-checkout-runner.mjs';
import { prepareCheckoutHandoff, sha256 } from '../lib/checkout-capture-package.mjs';
import { atomicJson, readJson, eligiblePackage } from '../lib/checkout-runner-state.mjs';

let playwrightModule=process.env.RUNNER_TEST_PLAYWRIGHT_MODULE;
if(!playwrightModule){try{playwrightModule=fileURLToPath(import.meta.resolve('playwright'));}catch{}}
const roots={vip10:process.env.VIP10_SOURCE_ROOT,growth10:process.env.GROWTH10_SOURCE_ROOT};
const receipts=[];
const envFor=(root,fixture,profile)=>({RUNNER_PROFILE:profile,RUNNER_DATE:'2026-12-16',RUNNER_LIVE:'true',RUNNER_FIXTURE:'true',
  RUNNER_STATE_DIR:path.join(root,'state'),RUNNER_OUTPUT:path.join(root,'original'),RUNNER_PLAYWRIGHT_MODULE:playwrightModule,
  CURRENT_RECORD_URL:fixture.origin+'/current',MERCHANT_CART_URL:fixture.origin+'/cart/',MERCHANT_CHECKOUT_URL:fixture.origin+'/checkout/',
  MERCHANT_PRODUCTS_JSON:JSON.stringify([{url:fixture.origin+'/shop/alternative/'}]),
  // Even if hosted metadata exists, an actual local fixture must never claim GitHub evidence.
  GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'harrysandhar01-web/fixture-do-not-claim',GITHUB_RUN_ID:'999',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:'a'.repeat(40)});
function isolatedSite(root, profile, origin) {
  assert.ok(roots[profile], profile+' source root must be supplied for exact validator tests');
  const site=path.join(root,'site');fs.mkdirSync(site);
  for(const name of ['scripts','public','.github']) fs.cpSync(path.join(roots[profile],name),path.join(site,name),{recursive:true});
  atomicJson(path.join(site,'ISOLATED_CHECKOUT_REHEARSAL.json'),{fixtureOnly:true,merchantVerification:false,ownerAcceptance:false,publicDeployment:false,merchantOrigin:origin});
  return site;
}
async function inRehearsal(site, action) {
  const cwd=process.cwd(), old=process.env.CHECKOUT_REHEARSAL;
  process.chdir(site);process.env.CHECKOUT_REHEARSAL='isolated-fixture-only';
  try{return await action();}finally{process.chdir(cwd);if(old===undefined)delete process.env.CHECKOUT_REHEARSAL;else process.env.CHECKOUT_REHEARSAL=old;}
}
async function validator(site) {return import(pathToFileURL(path.join(site,'scripts/validate-checkout-evidence-v2.mjs')).href);}
function cloneCapture(root, original, label, mutate, mutateHtml) {
  const dir=path.join(root,'negative-'+label);fs.cpSync(path.dirname(original),dir,{recursive:true});
  const file=path.join(dir,'checkout-package.json'), raw=readJson(file);mutate?.(raw);
  if(mutateHtml){const src=path.join(dir,raw.productSourceHtml.path);fs.writeFileSync(src,mutateHtml(fs.readFileSync(src,'utf8'),raw));raw.productSourceHtml.sha256=sha256(fs.readFileSync(src));}
  const structuredFile=path.join(dir,raw.structuredObservation.path), structured=readJson(structuredFile);
  structured.visibleFacts=raw.visibleFacts;structured.observedAt=raw.observedAt;atomicJson(structuredFile,structured);raw.structuredObservation.sha256=sha256(fs.readFileSync(structuredFile));
  atomicJson(file,raw);return file;
}
for(const profile of ['vip10','growth10']) for(const gateway of ['gg_interac','gg_nmi']) {
  test(`${profile}/${gateway}: genuine localhost runner output passes exact site validator without forged URLs or GitHub provenance`,{skip:!playwrightModule ? 'Playwright module required' : !roots[profile] ? 'Exact site source root required' : false},async t=>{
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'runner-site-'+profile+'-')), fixture=await merchantFixture({code:profile.toUpperCase(),gateway,paymentChange:gateway==='gg_nmi'});
    try {
      const env=envFor(root,fixture,profile), result=await runCheckout(env);assert.equal(result.status,'handoff_ready',JSON.stringify(result));
      const raw=readJson(result.packagePath), originalHash=sha256(fs.readFileSync(result.packagePath));
      const html=fs.readFileSync(path.join(env.RUNNER_OUTPUT,raw.sourceHtml.path),'utf8');
      assert.equal(html.includes(raw.productUrl),false,'ordinary checkout has no product URL/link; source is not edited');
      assert.equal(raw.provenance.githubActions,false);assert.equal(raw.provenance.repository,null);assert.equal(raw.provenance.runId,null);
      assert.equal(raw.visibleFacts.complete,true);assert.equal(raw.totals.shipping,2);assert.equal(raw.totals.paymentAdjustment,2);
      assert.equal(raw.totals.chargeUsd,gateway==='gg_nmi'?39.24:null);
      assert.ok(raw.evidence.visualFactAudit.facts.shipping.visible);assert.ok(raw.evidence.visualFactAudit.facts.paymentAdjustment.visible);
      if(gateway==='gg_nmi') {assert.ok(raw.evidence.visualFactAudit.facts.chargeUsd.visible);assert.equal(raw.payment_method_changed,true);assert.equal(raw.code_application.reapplied_after_payment_change,true);}
      assert.ok(raw.productSourceHtml.capturedAt<=raw.productSourceHtml.addStartedAt);assert.equal(raw.productSourceHtml.url,raw.productUrl);
      assert.equal(fs.readdirSync(env.RUNNER_OUTPUT).filter(x=>x.endsWith('.png')).length,1,'one genuine original is sufficient');
      assert.equal(fixture.calls.add,1);assert.equal(fixture.calls.orders,0);assert.equal(fixture.calls.payments,0);
      assert.ok(fixture.calls.coupon.every(x=>x.code===profile.toUpperCase()));assert.ok(fixture.calls.coupon.some(x=>x.scope==='cart'));assert.ok(fixture.calls.coupon.some(x=>x.scope==='checkout'));
      const site=isolatedSite(root,profile,fixture.origin), currentHash=sha256(fs.readFileSync(path.join(site,'public/api/current-record.json')));
      const handoff=await inRehearsal(site,()=>prepareCheckoutHandoff({capturePackage:result.packagePath,profile,siteSourceRoot:site,output:path.join(root,'handoff')}));
      assert.equal(handoff.captureValidated,true,handoff.reason);assert.equal(handoff.status,'isolated_fixture_only');assert.equal(fs.existsSync(path.join(root,'handoff/owner-acceptance-request.json')),false);assert.equal(handoff.publicationAuthorized,false);assert.equal(handoff.ownerAccepted,false);
      const candidate=readJson(handoff.packagePath), official=readJson(handoff.validationReceipt);
      assert.equal(candidate.status,'isolated_fixture_observation');assert.equal(official.status,'validated_isolated_fixture_candidate');
      assert.equal(candidate.observed_at,raw.observedAt);assert.equal(candidate.original_screenshot.sha256,raw.evidence.sha256);assert.equal(candidate.source_excerpt.original_html_sha256,raw.sourceHtml.sha256);
      assert.equal(candidate.shipping,'2.00');assert.equal(candidate.currency_fee_discount,'2.00');assert.equal(candidate.charge_usd,gateway==='gg_nmi'?'39.24':null);
      assert.equal(sha256(fs.readFileSync(path.join(handoff.privateCaptureRoot,raw.productSourceHtml.path))),raw.productSourceHtml.sha256);
      assert.equal(sha256(fs.readFileSync(path.join(site,'public/api/current-record.json'))),currentHash);
      assert.equal(sha256(fs.readFileSync(result.packagePath)),originalHash);
      const v=await validator(site);
      const negatives=[
        ['missing-product-source',x=>{delete x.productSourceHtml;},null,/source_merchant_product_URL_required/],
        ['wrong-product-hash',x=>{x.productSourceHtml.sha256='0'.repeat(64);},null,/original_product_HTML_hash_mismatch/],
        ['wrong-product-url',x=>{x.productSourceHtml.url=fixture.origin+'/shop/unrelated/';},null,/product_source_URL_time_binding/],
        ['product-query-url',x=>{x.productUrl+='?borrowed=1';},null,/source_merchant_product_URL_required/],
        ['product-after-add',x=>{x.productSourceHtml.capturedAt=x.observedAt;},null,/product_source_URL_time_binding/],
        ['product-before-clean-cart',x=>{x.productSourceHtml.capturedAt='2026-12-01T00:00:00.000Z';},null,/product_source_URL_time_binding/],
        ['product-name-binding',x=>{x.productSourceHtml.productName='Borrowed item';},null,/product_source_checkout_name_binding/],
        ['wrong-canonical',null,(html,x)=>html.replace(x.productUrl,fixture.origin+'/shop/borrowed/'),/product_source_exact_canonical_required/],
        ['missing-canonical',null,html=>html.replace(/<link\b[^>]*>/g,''),/product_source_exact_canonical_required/],
        ['source-title-mismatch',null,html=>html.replace(/<h1 class="product_title">[^<]+/,'<h1 class="product_title">Borrowed item'),/product_source_checkout_name_binding/],
        ['nonblank-audit',x=>{x.form_value_audit.billing_email='UNSAFE TEST DATA';},null,/explicit_blank_personal_and_payment_fields/],
        ['wrong-coupon',x=>{x.code_application.code_entered=profile==='vip10'?'GROWTH10':'VIP10';},null,/exact_applied_code/],
        ['missing-shipping',x=>{x.visibleFacts.visibleText.shipping=null;},null,/visible_shipping_missing/],
        ['missing-payment-adjustment',x=>{x.visibleFacts.visibleText.paymentAdjustment=null;},null,/visible_paymentAdjustment_missing/],
        ['invented-visible-total',x=>{x.visibleFacts.visibleText.total='Total CAD $999.00';},null,/original_HTML_visible_total_mismatch/],
        ['fixture-github-claim',x=>{x.provenance.githubActions=true;x.provenance.runId='123';},null,/honest_local_fixture_provenance_required/],
        ['fixture-disguised-as-production',x=>{x.fixture=false;x.provenance.fixture=false;x.provenance.observationContext='GitHub Actions isolated anonymous Playwright context';},null,/successful_exact_checkout_required/],
        ['bitcoin',x=>{x.gateway='bitcoin';x.payment_method='Bitcoin';},null,/payment_method_gateway_mismatch/],
        ['wrong-lane',x=>{x.profileId=profile==='vip10'?'growth10':'vip10';},null,/site_or_code_identity/],
        ['unknown-shipping-amount',x=>{x.visibleFacts.visibleText.shipping='Shipping';},null,/unique_visible_shipping_amount_required/],
        ['checkout-hash',x=>{x.sourceHtml.sha256='0'.repeat(64);},null,/original_HTML_hash_mismatch/],
        ['screenshot-timestamp',x=>{x.evidence.capturedAt=new Date(Date.parse(x.observedAt)+1).toISOString();},null,/original_screenshot_exact_capture/],
        ...(gateway==='gg_nmi'?[
          ['missing-usd-charge',x=>{x.visibleFacts.visibleText.chargeUsd=null;},null,/visible_USD_charge_required/],
          ['unreapplied-change',x=>{x.code_application.reapplied_after_payment_change=false;},null,/coupon_reapplication_after_payment_change/]
        ]:[])
      ];
      for(const [label,change,htmlChange,expected] of negatives) await t.test(label,async()=>{
        const bad=cloneCapture(root,result.packagePath,label,change,htmlChange);
        await inRehearsal(site,()=>assert.throws(()=>v.prepareRunnerCapture(bad,path.join(root,'rejected-'+label),profile),expected));
      });
      await t.test('exact validator rechecks candidate, screenshot, receipt and private product source',async()=>{
        const bytes=fs.readFileSync(handoff.packagePath);
        const check=()=>spawnSync(process.execPath,[path.join(site,'scripts/validate-checkout-evidence.mjs'),handoff.packagePath],{cwd:site,encoding:'utf8',env:{...process.env,CHECKOUT_REHEARSAL:'isolated-fixture-only',SITE_PROFILE:profile,PRIVATE_CAPTURE_ROOT:handoff.privateCaptureRoot}});
        for(const [label,change] of [['invented shipping',x=>{x.shipping='0.00';}],['invented discount',x=>{x.currency_fee_discount='99.00';}],['invented total',x=>{x.total='99.00';}],['wrong lane',x=>{x.profile=profile==='vip10'?'growth10':'vip10';}],['lost fixture marker',x=>{delete x.fixture;}],['wrong original timestamp',x=>{x.original_screenshot.capture_timestamp_ms+=1;}],['wrong source hash',x=>{x.source_excerpt.original_html_sha256='0'.repeat(64);}],['wrong private receipt',x=>{x.private_capture_receipt.sha256='0'.repeat(64);}]]) {const x=JSON.parse(bytes);change(x);atomicJson(handoff.packagePath,x);assert.notEqual(check().status,0,label);}
        fs.writeFileSync(handoff.packagePath,bytes);assert.equal(check().status,0);
        const productFile=path.join(handoff.privateCaptureRoot,raw.productSourceHtml.path),productBytes=fs.readFileSync(productFile);fs.appendFileSync(productFile,'SOURCE TAMPER TEST');assert.notEqual(check().status,0);fs.writeFileSync(productFile,productBytes);
        const shotFile=path.join(path.dirname(handoff.packagePath),raw.evidence.path),shotBytes=fs.readFileSync(shotFile);fs.appendFileSync(shotFile,'SOURCE TAMPER TEST');assert.notEqual(check().status,0);fs.writeFileSync(shotFile,shotBytes);assert.equal(check().status,0);
        // Existing owner script requires validated_checkout_candidate and must not accept this fixture status. No owner input or GitHub identity is supplied.
        const accepted=spawnSync(process.execPath,[path.join(site,'scripts/accept-checkout-evidence.mjs')],{cwd:site,encoding:'utf8',env:{...process.env,CHECKOUT_REHEARSAL:'isolated-fixture-only',SITE_PROFILE:profile,EVIDENCE_PACKAGE:handoff.packagePath,VALIDATION_RECEIPT:handoff.validationReceipt,PRIVATE_CAPTURE_ROOT:handoff.privateCaptureRoot,OWNER_CONFIRMED:'false'}});assert.notEqual(accepted.status,0);
      });
      await t.test('unchanged substantive HTML checks reject false totals, duplicate coupon, tax, Bitcoin and private field values',async()=>{
        for(const [label,change,expected] of [
          ['total-reconciliation',html=>html.replace('CAD $54.00','CAD $53.00'),/checkout_total_components_do_not_reconcile/],
          ['code-not-ten-percent',html=>html.replace('−CAD $6.00','−CAD $5.00'),/ten_percent_code_discount/],
          ['duplicate-coupon',html=>html.replace('</tfoot>',`<tr class="cart-discount coupon-${profile}"><td>Coupon: ${profile.toUpperCase()} −CAD $6.00</td></tr></tfoot>`),/single_matching_source_coupon/],
          ['tax',html=>html.replace('</tfoot>','<tr class="tax-total"><td>Tax CAD $1.00</td></tr></tfoot>'),/unsupported_visible_tax_or_bitcoin_adjustment/],
          ['bitcoin-adjustment',html=>html.replace('</tfoot>','<tr class="fee"><td>Bitcoin Discount −CAD $1.00</td></tr></tfoot>'),/unsupported_visible_tax_or_bitcoin_adjustment/],
          ['private-source-field',html=>html.replace('name="billing_email" value=""','name="billing_email" value="UNSAFE FIXTURE DATA"'),/source_form_value_audit_mismatch/],
        ]) {
          const bad=cloneCapture(root,result.packagePath,label),x=readJson(bad),htmlFile=path.join(path.dirname(bad),x.sourceHtml.path);
          fs.writeFileSync(htmlFile,change(fs.readFileSync(htmlFile,'utf8')));x.sourceHtml.sha256=sha256(fs.readFileSync(htmlFile));
          if(label==='total-reconciliation') x.visibleFacts.visibleText.total=x.visibleFacts.visibleText.total.replace('54.00','53.00');
          if(label==='code-not-ten-percent') x.visibleFacts.visibleText.codeDiscount=x.visibleFacts.visibleText.codeDiscount.replace('6.00','5.00');
          const structuredFile=path.join(path.dirname(bad),x.structuredObservation.path),structured=readJson(structuredFile);structured.visibleFacts=x.visibleFacts;atomicJson(structuredFile,structured);x.structuredObservation.sha256=sha256(fs.readFileSync(structuredFile));atomicJson(bad,x);
          await inRehearsal(site,()=>assert.throws(()=>v.prepareRunnerCapture(bad,path.join(root,'substantive-'+label),profile),expected));
        }
      });
      await t.test('explicit marker and environment required; fixture cannot pass production',async()=>{
        assert.throws(()=>v.prepareRunnerCapture(result.packagePath,path.join(root,'no-rehearsal'),profile),/fixture_not_allowed_in_production/);
        const marker=path.join(site,'ISOLATED_CHECKOUT_REHEARSAL.json'), saved=fs.readFileSync(marker);fs.unlinkSync(marker);
        try{await inRehearsal(site,()=>assert.throws(()=>v.prepareRunnerCapture(result.packagePath,path.join(root,'no-marker'),profile),/fixture_not_allowed_in_production/));}finally{fs.writeFileSync(marker,saved);}
        atomicJson(marker,{fixtureOnly:true,merchantVerification:true,ownerAcceptance:false,publicDeployment:false,merchantOrigin:fixture.origin});
        await inRehearsal(site,()=>assert.throws(()=>v.prepareRunnerCapture(result.packagePath,path.join(root,'bad-marker'),profile),/explicit_isolated_fixture_marker_required/));fs.writeFileSync(marker,saved);
      });
      await t.test('durable resume retains exact timestamp/hash without new browser observation',async()=>{
        const calls=JSON.stringify(fixture.calls);const resumed=await runCheckout({...env,RUNNER_OUTPUT:path.join(root,'resumed')});
        assert.equal(resumed.status,'handoff_ready');assert.equal(resumed.packageSha256,result.packageSha256);assert.equal(resumed.observedAt,result.observedAt);assert.equal(JSON.stringify(fixture.calls),calls);
        const tampered=structuredClone(raw);tampered.productSourceHtml.sha256='0'.repeat(64);assert.equal(eligiblePackage(tampered,env.RUNNER_OUTPUT),false);
      });
      receipts.push({profile,gateway,fixtureOnly:true,merchantObservation:false,githubEvidence:false,runnerStatus:result.status,exactSiteValidatorStatus:official.status,observedAt:raw.observedAt,packageSha256:originalHash,screenshotSha256:raw.evidence.sha256,sourceHtmlSha256:raw.sourceHtml.sha256,productSourceHtmlSha256:raw.productSourceHtml.sha256,negativeCases:negatives.length+19,orders:fixture.calls.orders,payments:fixture.calls.payments});
      if(process.env.ENGINE_HANDOFF_EVIDENCE_DIR) {const dir=path.join(process.env.ENGINE_HANDOFF_EVIDENCE_DIR,profile+'-'+gateway);fs.cpSync(env.RUNNER_OUTPUT,path.join(dir,'original'),{recursive:true});fs.cpSync(path.join(root,'handoff'),path.join(dir,'handoff'),{recursive:true});}
    } finally {await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
  });
}
for(const [label,options,expected] of [
  ['missing shipping',{missingShipping:true},/shipping/],['unknown shipping',{unknownShipping:true},/shipping/],['hidden shipping',{hiddenShipping:true},/shipping/],
  ['missing adjustment',{missingAdjustment:true},/paymentAdjustment/],['unknown adjustment',{unknownAdjustment:true},/paymentAdjustment/],['hidden adjustment',{hiddenAdjustment:true},/paymentAdjustment/],
  ['missing card USD',{gateway:'gg_nmi',missingCharge:true},/chargeUsd/],['ambiguous card USD',{gateway:'gg_nmi',ambiguousCharge:true},/chargeUsd/],['hidden card USD',{gateway:'gg_nmi',hiddenCharge:true},/chargeUsd/],
  ['nonblank personal fields',{nonblank:true},/personal_payment_form_not_blank/],['Bitcoin unsupported',{gateway:'bitcoin'},/supported_selected_payment_method/],
  ['occluded shipping',{occlude:'.woocommerce-shipping-totals'},/required_visual_facts_occluded/],['occluded adjustment',{occlude:'.fee'},/required_visual_facts_occluded/],['occluded card USD',{gateway:'gg_nmi',occlude:'.charge-usd'},/required_visual_facts_occluded/],
  ['missing product canonical',{missingProductCanonical:true},/product_source_origin_or_route_mismatch/],['wrong product canonical',{badProductCanonical:true},/product_source_origin_or_route_mismatch/],
  ['mismatched selected product',{mismatchedProductName:true},/product_source_facts_incomplete/]
]) test('actual runner fails closed: '+label,{skip:!playwrightModule},async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'runner-incomplete-')),fixture=await merchantFixture(options);
  try{const env=envFor(root,fixture,'vip10'),result=await runCheckout(env);assert.equal(result.status,'terminal_stop',JSON.stringify(result));assert.match(result.reason,expected);assert.equal(result.handoffEligible,false);assert.equal(fs.existsSync(path.join(env.RUNNER_OUTPUT,'checkout-package.json')),false);assert.equal(fixture.calls.orders,0);assert.equal(fixture.calls.payments,0);}
  finally{await fixture.close();fs.rmSync(root,{recursive:true,force:true});}
});
test.after(()=>{if(process.env.ENGINE_HANDOFF_RECEIPT) atomicJson(process.env.ENGINE_HANDOFF_RECEIPT,{fixtureOnly:true,merchantContacted:false,realGitHubEvidence:false,deployed:false,results:receipts});});
