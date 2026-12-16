import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { localDate, merchantBlocked, assessCouponRow, retainScreenshot, readVisibleFacts } from '../lib/checkout-runner-integrity.mjs';
import { SITE_PROFILES } from '../lib/control-core.mjs';
import { SUPERVISOR_POLICY, siteAttemptAllowed, captureAttemptAllowed } from '../lib/supervisor-policy.mjs';
import { openState, atomicJson, readJson, fileHash, recordRows, verifyLaneRows, recordAccepted, rotationOrder, eligiblePackage, receiptAccepted } from '../lib/checkout-runner-state.mjs';
import { runnerConfig } from '../lib/checkout-runner-config.mjs';
import { installSafety } from '../lib/checkout-runner-safety.mjs';
import { auditCheckout, cleanCartAudit } from '../lib/checkout-runner-audit.mjs';

const now = () => new Date().toISOString();
const limit = (value, ceiling) => { const n=Number(value ?? ceiling); if (!Number.isInteger(n) || n<1) throw Error('runner_attempt_limit_invalid'); return Math.min(n,ceiling); };
async function loadSource(env, key) {
  const file=env[key+'_PATH']; const url=env[key+'_URL'];
  if (file) return readJson(path.resolve(file));
  if (!url) throw Error(key.toLowerCase()+'_source_required');
  const response=await fetch(url,{cache:'no-store',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw Error(key.toLowerCase()+'_http_'+response.status);
  return response.json();
}
export async function runCheckout(env=process.env) {
  const profileId=env.RUNNER_PROFILE || process.argv[2];
  const profile=SITE_PROFILES[profileId]; if (!profile) throw Error('unknown_site_profile');
  const dateKey=env.RUNNER_DATE || localDate(new Date());
  const outputRoot=path.resolve(env.RUNNER_OUTPUT || `private-results/${profileId}/${dateKey}`);
  fs.mkdirSync(outputRoot,{recursive:true});
  const log=(event, fields={})=>{const row={at:now(),profile:profileId,dateKey,event,...fields}; fs.appendFileSync(path.join(outputRoot,'runner-log.jsonl'),JSON.stringify(row)+'\n'); console.log(JSON.stringify(row));};
  const maxSiteAttempts=limit(env.SITE_ATTEMPT_LIMIT,SUPERVISOR_POLICY.verificationWindow.maxSiteAttempts);
  const maxCaptureAttempts=limit(env.SCREENSHOT_RETRIES,SUPERVISOR_POLICY.imageCapture.maxAttemptsPerObservation);
  if (env.RUNNER_LIVE !== 'true') {
    atomicJson(path.join(outputRoot,'RUNNER_PREFLIGHT_ONLY.json'),{profile:profileId,code:profile.requiredCode,dateKey,live:false,publication:'handoff_only',noOrderOrPayment:true,maxSiteAttempts,maxCaptureAttempts});
    log('preflight_only',{merchantNetworkEnabled:false,screenshotCaptureEnabled:false}); return {exitCode:0,status:'preflight_only'};
  }
  // Stable state is independent of job/run output; the parent restores this whole directory.
  const state=openState(path.resolve(env.RUNNER_STATE_DIR || 'private-runner-state'),profileId,dateKey);
  const ledger=state.ledger;
  let browser, context, config;
  const receipt=(status, extra={})=>{
    const value={schemaVersion:2,profileId,code:profile.requiredCode,dateKey,status,stage:ledger.stage,ledgerPath:state.ledgerPath,
      stateDirectory:state.directory,attemptsUsed:ledger.attempts.length,maxSiteAttempts,publicationEligible:false,accepted:false,noOrderOrPayment:true,...extra};
    atomicJson(path.join(outputRoot,'runner-receipt.json'),value); return value;
  };
  const exportEvidence=()=>{
    fs.mkdirSync(outputRoot,{recursive:true});
    for (const file of fs.readdirSync(state.evidenceRoot)) if(fs.statSync(path.join(state.evidenceRoot,file)).isFile()) fs.copyFileSync(path.join(state.evidenceRoot,file),path.join(outputRoot,file));
    return receipt('handoff_ready',{handoffEligible:true,checkoutVerified:true,packagePath:path.join(outputRoot,'checkout-package.json'),
      packageSha256:ledger.packageSha256,observedAt:ledger.observedAt,evidenceRoot:state.evidenceRoot});
  };
  const checkpoint=async(stage,extra={})=>{
    if(context) await context.storageState({path:path.join(state.directory,'browser-storage.json')});
    ledger.stage=stage;Object.assign(ledger,extra);if(ledger.attempts.length) ledger.attempts.at(-1).stage=stage;state.save();log('stage_checkpoint',{stage});
  };
  const waitSettled=async()=>{
    await page.waitForLoadState('domcontentloaded').catch(()=>{});
    await page.waitForTimeout(300);
    const busy=page.locator(config.selectors.busy);
    for(let i=0;i<30;i++){ if(!(await busy.count()) || !(await busy.first().isVisible())) return; await page.waitForTimeout(200); }
    throw Error('merchant_state_update_timeout');
  };
  let page;
  try {
    // Current accepted guard always precedes browser import/launch and attempt reservation.
    const currentRows=recordRows(await loadSource(env,'CURRENT_RECORD'));
    verifyLaneRows(currentRows,profileId,profile.requiredCode);
    if(currentRows.some(r=>recordAccepted(r,profile.requiredCode,dateKey))) {
      ledger.terminal=true;ledger.terminalReason='same_date_accepted_record';ledger.stage='accepted';state.save();
      log('duplicate_prevented_accepted_record');return {exitCode:0,...receipt('already_accepted')};
    }
    if(env.RUNNER_ACCEPTANCE_RECEIPT_PATH && ledger.packageSha256 && receiptAccepted(readJson(env.RUNNER_ACCEPTANCE_RECEIPT_PATH),ledger,profile.requiredCode)) {
      ledger.stage='accepted';ledger.terminal=true;ledger.terminalReason='parent_acceptance_receipt';state.save();
      return {exitCode:0,...receipt('already_accepted')};
    }
    if(ledger.stage==='accepted') return {exitCode:0,...receipt('already_accepted')};
    if(ledger.stage==='handoff_ready') {
      const pkg=readJson(path.join(state.evidenceRoot,'checkout-package.json'));
      if(!eligiblePackage(pkg,state.evidenceRoot)||fileHash(path.join(state.evidenceRoot,'checkout-package.json'))!==ledger.packageSha256) throw Error('durable_handoff_integrity_failed');
      log('durable_handoff_resumed_without_browser');return {exitCode:0,...exportEvidence()};
    }
    if(ledger.terminal) return {exitCode:2,...receipt('terminal_stop',{reason:ledger.terminalReason})};
    if(ledger.stage==='capture_in_progress') {
      ledger.terminal=true;ledger.stage='terminal';ledger.terminalReason='interrupted_capture_original_observation_requires_review';state.save();
      return {exitCode:2,...receipt('terminal_stop',{reason:ledger.terminalReason,handoffEligible:false})};
    }
    config=runnerConfig(env,profileId);
    let historyRows=[];
    if(env.HISTORY_RECORD_URL || env.HISTORY_RECORD_PATH) { historyRows=recordRows(await loadSource(env,'HISTORY_RECORD'));verifyLaneRows(historyRows,profileId,profile.requiredCode); }
    if(ledger.productUrl && !config.products.some(p=>p.url===ledger.productUrl)) {
      const saved=new URL(ledger.productUrl);
      if(saved.origin!==config.merchantOrigin || !/^\/shop\/[a-z0-9-]+\/$/i.test(saved.pathname) || saved.username || saved.password) throw Error('durable_product_origin_or_route_mismatch');
      config.products.push({url:ledger.productUrl});
    }
    let candidates=rotationOrder(config.products,[...currentRows,...historyRows]);
    const storageFile=path.join(state.directory,'browser-storage.json');
    const resumable=['product_selected','cart_ready','cart_coupon_applied','checkout_ready','checkout_coupon_applied'].includes(ledger.stage)
      && fs.existsSync(storageFile) && ledger.productUrl;
    if(!resumable) {
      const gate=siteAttemptAllowed(ledger,profileId,dateKey);
      if(!gate.allowed || gate.attemptNumber>maxSiteAttempts) {ledger.terminal=true;ledger.stage='terminal';ledger.terminalReason='site_attempt_budget_exhausted';state.save();return {exitCode:2,...receipt('terminal_stop',{reason:ledger.terminalReason})};}
      ledger.attempts.push({attempt:gate.attemptNumber,startedAt:now(),stage:'attempt_started'});
      ledger.stage='attempt_started';ledger.captureAttempts=0;ledger.productUrl=null;state.save();
    }
    let chromium;
    if(env.RUNNER_PLAYWRIGHT_MODULE) {
      if(!config.fixture) throw Error('playwright_module_override_fixture_only');
      ({chromium}=await import(pathToFileURL(path.resolve(env.RUNNER_PLAYWRIGHT_MODULE)).href));
    } else { ({chromium}=await import('playwright')); }
    browser=await chromium.launch({headless:true});
    context=await browser.newContext({locale:'en-CA',timezoneId:'America/Vancouver',serviceWorkers:'block',...(resumable?{storageState:storageFile}:{})});
    await installSafety(context,config,profile.requiredCode,log);page=await context.newPage();
    log('browser_opened',{resumed:resumable});
    const visit=async(url)=>{
      const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
      const body=await page.locator('body').innerText().catch(()=>'');
      if(merchantBlocked(response?.status(),body)) throw Error('merchant_security_or_access_challenge');
      if(new URL(page.url()).origin!==config.merchantOrigin || !response?.ok()) throw Error('merchant_route_http_'+response?.status());
      await waitSettled();
    };
    const applyCoupon=async(scope)=>{
      if(scope==='checkout') {
        const input=page.locator(config.selectors.coupon).first();
        if(!(await input.count()) || !(await input.isVisible())) {
          const toggle=page.locator(config.selectors.checkoutCouponToggle).first();
          if(await toggle.count()) await toggle.click();
        }
      }
      const coupon=page.locator(config.selectors.coupon).first();
      if(!(await coupon.count()) || !(await coupon.isVisible())) throw Error(scope+'_coupon_control_missing');
      await coupon.fill(profile.requiredCode);
      const inputAt=Date.now();
      const apply=page.locator(config.selectors.apply).first();if(!(await apply.count())) throw Error(scope+'_coupon_apply_control_missing');
      await apply.click();await waitSettled();
      const facts=await readVisibleFacts(page,profile.requiredCode,scope,config.selectors[scope+'Facts']);
      const body=await page.locator('body').innerText();
      if(merchantBlocked(null,body)) throw Error('merchant_security_or_access_challenge');
      if(!assessCouponRow({code:profile.requiredCode,rowText:facts.visibleText.codeDiscount,bodyText:body})) throw Error(scope+'_exact_coupon_discount_unconfirmed');
      ledger.code_application={...ledger.code_application,code_entered:profile.requiredCode,final_visible_code:profile.requiredCode.toLowerCase(),
        input_capture_timestamp_ms:inputAt,apply_capture_timestamp_ms:Date.now(),session_mode:'independent',
        clean_cart_confirmed:ledger.cleanCart?.itemCount===0 && ledger.cleanCart?.emptyVisible===true,
        no_prior_coupon_confirmed:ledger.cleanCart?.couponCount===0,clean_cart_capture_timestamp_ms:ledger.cleanCartAt};state.save();
      return facts;
    };
    if(!resumable) {
      await visit(config.cartUrl);
      const clean=await cleanCartAudit(page);
      if(clean.itemCount!==0 || !clean.emptyVisible || clean.couponCount!==0) throw Error('independent_clean_cart_unconfirmed');
      ledger.cleanCart=clean;ledger.cleanCartAt=Date.now();state.save();
      for(const catalogUrl of config.catalogUrls) {
        await visit(catalogUrl);
        const discovered=await page.locator('a[href]').evaluateAll(links=>links.map(a=>({url:a.href,name:(a.textContent || '').trim()})));
        for(const product of discovered) {
          const u=new URL(product.url);
          if(u.origin!==config.merchantOrigin || !/^\/shop\/[a-z0-9-]+\/$/i.test(u.pathname) || u.search || u.hash) continue;
          if(!config.products.some(p=>p.url===product.url) && config.products.length<30) config.products.push(product);
        }
      }
      candidates=rotationOrder(config.products,[...currentRows,...historyRows]);
      let selected;
      for(const candidate of candidates) {
        await visit(candidate.url);
        const out=page.locator(config.selectors.outOfStock).first();
        if(await out.count() && await out.isVisible()) {log('inventory_skip',{productUrl:candidate.url,reason:'out_of_stock'});continue;}
        const variation=page.locator(config.selectors.variation).first();
        if(await variation.count()) { await variation.selectOption('single-vial'); await waitSettled(); }
        const add=page.locator(config.selectors.add).first();
        if(!(await add.count()) || !(await add.isVisible()) || !(await add.isEnabled())) {log('inventory_skip',{productUrl:candidate.url,reason:'single_item_add_unavailable'});continue;}
        selected=candidate;break;
      }
      if(!selected) throw Error('no_supported_in_stock_single_item');
      await checkpoint('product_selected',{productUrl:selected.url,merchantOrigin:config.merchantOrigin});
    }
    if(ledger.stage==='product_selected') {
      if(resumable) await visit(ledger.productUrl);
      const qty=page.locator(config.selectors.quantity).first();if(await qty.count()) await qty.fill('1');
      // Checkpoint before cart mutation: interrupted ambiguous add must start a fresh anonymous attempt, never add twice.
      await checkpoint('add_in_progress');await page.locator(config.selectors.add).first().click();await waitSettled();
      await visit(config.cartUrl);await checkpoint('cart_ready');
    }
    if(ledger.stage==='cart_ready') {if(resumable) await visit(config.cartUrl);const facts=await applyCoupon('cart');
      atomicJson(path.join(state.directory,'cart-observation.json'),{profileId,code:profile.requiredCode,observedAt:now(),observationType:'cart',checkoutVerified:false,visibleFacts:facts});
      await checkpoint('cart_coupon_applied');}
    if(ledger.stage==='cart_coupon_applied') {await visit(config.checkoutUrl);await checkpoint('checkout_ready');}
    if(ledger.stage==='checkout_ready') {if(resumable) await visit(config.checkoutUrl);ledger.checkoutPaymentBefore=await auditCheckout(page);state.save();await applyCoupon('checkout');await checkpoint('checkout_coupon_applied');}
    if(ledger.stage==='checkout_coupon_applied' && resumable) {
      await visit(config.checkoutUrl);
      // A restored checkout is a new merchant state, so reapply exact lane coupon before final capture.
      await applyCoupon('checkout');
    }
    const actualCheckout=new URL(page.url()).pathname.replace(/\/+$/,'')===new URL(config.checkoutUrl).pathname.replace(/\/+$/,'');
    let visibleFacts=await readVisibleFacts(page,profile.requiredCode,'checkout',config.selectors.checkoutFacts);
    let safetyAudit=await auditCheckout(page);
    if(!safetyAudit.allSensitiveBlank) throw Error('personal_payment_form_not_blank');
    const paymentChanged=ledger.checkoutPaymentBefore?.gateway!==safetyAudit.gateway;
    if(paymentChanged){visibleFacts=await applyCoupon('checkout');ledger.code_application.reapplied_after_payment_change=true;safetyAudit=await auditCheckout(page);state.save();}
    if(!safetyAudit.allSensitiveBlank) throw Error('personal_payment_form_not_blank');
    if(!actualCheckout || !visibleFacts.complete) throw Error('final_checkout_facts_incomplete:'+visibleFacts.requiredMissing.join(','));
    fs.mkdirSync(state.evidenceRoot,{recursive:true,mode:0o700});
    await checkpoint('capture_in_progress');
    const captured=await retainScreenshot({page,outputRoot:state.evidenceRoot,maxAttempts:maxCaptureAttempts,startAttempt:(ledger.captureAttempts||0)+1,
      allowed:captureAttemptAllowed,onAttempt:attempt=>{ledger.captureAttempts=attempt;state.save();},log,delay:()=>page.waitForTimeout(300)});
    if(!captured) {ledger.stage='terminal';ledger.terminal=true;ledger.terminalReason='original_screenshot_unavailable';state.save();return {exitCode:2,...receipt('terminal_stop',{reason:ledger.terminalReason,handoffEligible:false})};}
    const observedAt=now();ledger.observedAt=observedAt;state.save();
    const sourceHtml=path.join(state.evidenceRoot,'checkout.html');fs.writeFileSync(sourceHtml,await page.content());const htmlCapturedAt=now();
    atomicJson(path.join(state.evidenceRoot,'observation.json'),{schemaVersion:2,profileId,code:profile.requiredCode,observedAt,observationType:'checkout',checkoutVerified:true,finalUrl:page.url(),visibleFacts,publicationEligible:false});
    // Capture cannot silently span a merchant state change. This compares explicit source facts, not invented arithmetic.
    const after=await readVisibleFacts(page,profile.requiredCode,'checkout',config.selectors.checkoutFacts);
    if(JSON.stringify(after)!==JSON.stringify(visibleFacts)) throw Error('merchant_state_changed_during_capture');
    const afterAudit=await auditCheckout(page);
    if(!afterAudit.allSensitiveBlank || afterAudit.gateway!==safetyAudit.gateway) throw Error('merchant_state_changed_during_capture');
    const entry=file=>({path:path.basename(file),sha256:fileHash(file)});
    const packagePath=path.join(state.evidenceRoot,'checkout-package.json');
    const pkg={schemaVersion:2,profileId,code:profile.requiredCode,dateKey,observedAt,observationType:'checkout',checkoutVerified:true,handoffEligible:true,
      visibleFacts,lineItems:visibleFacts.lineItems,totals:visibleFacts.totals,productUrl:ledger.productUrl,cartUrl:config.cartUrl,checkoutUrl:config.checkoutUrl,finalUrl:page.url(),
      evidence:{kind:'original-screenshot',path:path.basename(captured.path),sha256:captured.sha256,capturedAt:observedAt,transformed:false},
      structuredObservation:entry(path.join(state.evidenceRoot,'observation.json')),sourceHtml:{...entry(sourceHtml),capturedAt:htmlCapturedAt},
      scope:{reached_checkout_payment_screen:actualCheckout,personal_details_entered:false,contact_details_entered:false,identity_entered:false,address_entered:false,payment_details_entered:false,order_submitted:false,payment_submitted:false},
      form_value_audit:safetyAudit.form_value_audit,form_field_observations:safetyAudit.form_field_observations,
      payment_method_selected:safetyAudit.payment_method_selected,payment_method:safetyAudit.payment_method,gateway:safetyAudit.gateway,payment_method_changed:paymentChanged,
      code_application:ledger.code_application,fixture:config.fixture,
      provenance:{source:'browser-runner',observationContext:config.fixture?'LOCALHOST CONTROLLED MERCHANT FIXTURE — NOT PRODUCTION':'GitHub Actions isolated anonymous Playwright context',fixture:config.fixture,
        anonymous:true,isolatedContext:true,githubActions:env.GITHUB_ACTIONS==='true',repository:env.GITHUB_REPOSITORY || null,
        workflow:env.GITHUB_WORKFLOW_REF?.split('@')[0]?.replace(/^.*\/\.github\//,'.github/') || null,runId:env.GITHUB_RUN_ID || null,runAttempt:env.GITHUB_RUN_ATTEMPT || null,sourceRevision:env.GITHUB_SHA || null},
      publication:{state:'handoff_required',noOrderOrPayment:true,accepted:false,publicationEligible:false}};
    atomicJson(packagePath,pkg);ledger.packageSha256=fileHash(packagePath);await checkpoint('handoff_ready');
    log('evidence_retained_publication_handoff',{checkoutVerified:true,packageSha256:ledger.packageSha256,screenshotSha256:captured.sha256});
    return {exitCode:0,...exportEvidence()};
  } catch(error) {
    const reason=String(error.message || error);log('run_failed',{stage:ledger.stage,error:reason});
    const terminal=/security_or_access_challenge|site_mismatch|origin_or_route_mismatch|durable_handoff_integrity|exact_coupon_discount_unconfirmed|facts_incomplete|state_changed_during_capture|personal_payment_form_not_blank|independent_clean_cart_unconfirmed/.test(reason);
    if(terminal){ledger.terminal=true;ledger.stage='terminal';ledger.terminalReason=reason;}
    else if(['add_in_progress','attempt_started'].includes(ledger.stage)){ledger.stage='retryable';ledger.lastFailure=reason;}
    ledger.lastFailure=reason;state.save();return {exitCode:terminal?2:1,...receipt(terminal?'terminal_stop':'resume_required',{reason,handoffEligible:false})};
  } finally {await browser?.close().catch(()=>{});state.close();}
}
if(process.argv[1] && path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname)) {
  runCheckout().then(result=>{process.exitCode=result.exitCode;}).catch(error=>{console.error(error.stack || error);process.exitCode=1;});
}
