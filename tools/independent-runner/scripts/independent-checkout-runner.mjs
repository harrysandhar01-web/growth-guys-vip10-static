import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { localDate, merchantBlocked, assessCouponRow, retainScreenshot, readVisibleFacts, auditRequiredVisualFacts } from '../lib/checkout-runner-integrity.mjs';
import { SITE_PROFILES } from '../lib/control-core.mjs';
import { SUPERVISOR_POLICY, siteAttemptAllowed, captureAttemptAllowed } from '../lib/supervisor-policy.mjs';
import { openState, atomicJson, readJson, fileHash, recordRows, verifyLaneRows, recordAccepted, rotationOrder, eligiblePackage, receiptAccepted } from '../lib/checkout-runner-state.mjs';
import { runnerConfig } from '../lib/checkout-runner-config.mjs';
import { installRunnerSafety } from '../lib/checkout-runner-safety.mjs';
import { auditCheckout, cleanCartAudit } from '../lib/checkout-runner-audit.mjs';
import { RunnerFailure, classifyBrowserFailure, observeBrowserHealth, waitPageReady } from '../lib/checkout-browser-health.mjs';
import { planProductRotation } from '../lib/checkout-observation-policy.mjs';
import { openBrowser, cloudContext, cloudKind } from '../lib/cloud-browser.mjs';
import { merchantAccess } from '../lib/checkout-merchant-access.mjs';
import { sealGuest, storageBinding, verifyStoredBrowserState } from '../lib/checkout-browser-storage.mjs';

const now = () => new Date().toISOString();
const limit = (value, ceiling) => { const n=Number(value ?? ceiling); if (!Number.isInteger(n) || n<1) throw Error('runner_attempt_limit_invalid'); return Math.min(n,ceiling); };
async function loadSource(env, key, profileId) {
  const file=env[key+'_PATH']; const url=env[key+'_URL'];
  if (file) return readJson(path.resolve(file));
  if (!url) throw Error(key.toLowerCase()+'_source_required');
  const source=new URL(url), fixture=env.RUNNER_FIXTURE==='true';
  const allowed=fixture ? source.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(source.hostname)
    : source.origin===`https://growthguys${profileId}.ca` && /^\/api\/[a-z0-9-]+\.json$/.test(source.pathname);
  if(!allowed || source.username || source.password || source.search || source.hash) throw new RunnerFailure(key.toLowerCase()+'_source_origin_or_route_mismatch','record_source',false);
  const response=await fetch(url,{cache:'no-store',redirect:'error',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(15000)});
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
    let readiness;
    try {
      const config=runnerConfig(env,profileId);
      const access=config.fixture ? {authorized:false,reason:'fixture_only_not_merchant_permission'} : merchantAccess(env,profileId,config.merchantOrigin);
      readiness={configurationValid:true,approvedExecutionHost:access.authorized,approvalReason:access.reason || null,
        merchantOrigin:config.merchantOrigin,fixture:config.fixture,...(access.approvalSha256?{approvalSha256:access.approvalSha256}:{}),
        currentRecordGuardChecked:false,browserDependencyChecked:false,merchantReachabilityChecked:false};
    } catch(error) { readiness={configurationValid:false,approvedExecutionHost:false,reason:String(error.message || error)}; }
    atomicJson(path.join(outputRoot,'RUNNER_PREFLIGHT_ONLY.json'),{profile:profileId,code:profile.requiredCode,dateKey,live:false,merchantNetworkEnabled:false,screenshotCaptureEnabled:false,readiness,publication:'handoff_only',noOrderOrPayment:true,maxSiteAttempts,maxCaptureAttempts});
    log('preflight_only',{merchantNetworkEnabled:false,screenshotCaptureEnabled:false}); return {exitCode:0,status:'preflight_only'};
  }
  // Stable state is independent of job/run output; the parent restores this whole directory.
  const state=openState(path.resolve(env.RUNNER_STATE_DIR || 'private-runner-state'),profileId,dateKey);
  const ledger=state.ledger;
  let browser, context, config, health, safety, restoredStorage, operationStage='initialization';
  const encryption=()=>config?.merchantAccess?.executionHost.kind===cloudKind ? {
    secret:env.CHECKOUT_BROWSER_TOKEN,identity:[profileId,dateKey,env.GITHUB_RUN_ID,ledger.approvalSha256].join('/')
  } : null;
  const receipt=(status, extra={})=>{
    const value={schemaVersion:2,profileId,code:profile.requiredCode,dateKey,status,stage:ledger.stage,ledgerPath:state.ledgerPath,
      stateDirectory:state.directory,attemptsUsed:ledger.attempts.length,maxSiteAttempts,publicationEligible:false,accepted:false,noOrderOrPayment:true,...extra};
    atomicJson(path.join(outputRoot,'runner-receipt.json'),value); return value;
  };
  const exportEvidence=()=>{
    fs.mkdirSync(outputRoot,{recursive:true});
    for (const file of fs.readdirSync(state.evidenceRoot)) {
      const source=path.join(state.evidenceRoot,file),destination=path.join(outputRoot,file);
      if(!fs.lstatSync(source).isFile()) throw new RunnerFailure('durable_handoff_integrity_failed','evidence_export',false);
      if(fs.existsSync(destination)) {
        if(!fs.lstatSync(destination).isFile() || fileHash(source)!==fileHash(destination)) throw new RunnerFailure('durable_handoff_export_collision','evidence_export',false);
      } else fs.copyFileSync(source,destination,fs.constants.COPYFILE_EXCL);
    }
    return receipt('handoff_ready',{handoffEligible:true,checkoutVerified:true,packagePath:path.join(outputRoot,'checkout-package.json'),
      packageSha256:ledger.packageSha256,observedAt:ledger.observedAt,evidenceRoot:state.evidenceRoot});
  };
  const checkpoint=async(stage,extra={})=>{
    safety?.assert(stage);
    if(context) {
      const bytes=Buffer.from(JSON.stringify(await context.storageState()));
      ledger.browserStorage=storageBinding(bytes,config);
      const key=encryption(), file=path.join(state.directory,'browser-storage.json');
      atomicJson(file,key?sealGuest(JSON.parse(bytes),key.secret,key.identity):JSON.parse(bytes));
      if(!key) ledger.browserStorage=storageBinding(fs.readFileSync(file),config);
    }
    ledger.stage=stage;Object.assign(ledger,extra);if(ledger.attempts.length) ledger.attempts.at(-1).stage=stage;state.save();log('stage_checkpoint',{stage});
  };
  const waitSettled=async()=>{
    safety?.assert('merchant_state_update');
    health?.assert('merchant_state_update');
    await page.waitForLoadState('domcontentloaded',{timeout:10000});
    await page.waitForTimeout(300);
    const busy=page.locator(config.selectors.busy);
    for(let i=0;i<30;i++){ safety?.assert('merchant_state_update');if(!(await busy.count()) || !(await busy.first().isVisible())) return; await page.waitForTimeout(200); }
    throw Error('merchant_state_update_timeout');
  };
  let page;
  try {
    // Current accepted guard always precedes browser import/launch and attempt reservation.
    const currentRows=recordRows(await loadSource(env,'CURRENT_RECORD',profileId));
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
    // A recovered ledger may carry the stop before its terminal flag is set.
    // Leave accepted results and browser-free evidence handoff above untouched.
    const retainedStop = [ledger.lastFailure, ledger.terminalReason].find(reason =>
      ['merchant_authorization_lost', 'merchant_security_or_access_challenge', 'merchant_access_not_authorized'].includes(reason));
    if (!ledger.terminal && retainedStop) {
      ledger.terminalReason = retainedStop;
      ledger.terminal = true;
      state.save();
    }
    if(ledger.terminal) return {exitCode:2,...receipt('terminal_stop',{reason:ledger.terminalReason})};
    if(ledger.stage==='capture_in_progress') {
      ledger.terminal=true;ledger.stage='terminal';ledger.terminalReason='interrupted_capture_original_observation_requires_review';state.save();
      return {exitCode:2,...receipt('terminal_stop',{reason:ledger.terminalReason,handoffEligible:false})};
    }
    const storageFile=path.join(state.directory,'browser-storage.json');
    const resumable=['product_selected','cart_ready','cart_coupon_applied','checkout_ready','checkout_coupon_applied'].includes(ledger.stage);
    if(resumable) {
      if(!ledger.productUrl) throw new RunnerFailure('durable_product_state_required','durable_resume',false);
      if(!fs.existsSync(storageFile)) throw new RunnerFailure('durable_browser_storage_required','durable_resume',false);
      let stored;
      try { stored=readJson(storageFile); } catch { throw new RunnerFailure('durable_browser_storage_invalid','durable_resume',false); }
      if(stored?.version!==1 && (!Array.isArray(stored?.cookies) || !Array.isArray(stored?.origins))) throw new RunnerFailure('durable_browser_storage_invalid','durable_resume',false);
    }
    config=runnerConfig(env,profileId);
    if (resumable && (config.fixture || readJson(storageFile).version!==1)) restoredStorage=verifyStoredBrowserState(storageFile,ledger.browserStorage,config);
    let historyRows=[];
    if(env.HISTORY_RECORD_URL || env.HISTORY_RECORD_PATH) { historyRows=recordRows(await loadSource(env,'HISTORY_RECORD',profileId));verifyLaneRows(historyRows,profileId,profile.requiredCode); }
    if(ledger.productUrl && !config.products.some(p=>p.url===ledger.productUrl)) {
      const saved=new URL(ledger.productUrl);
      if(saved.origin!==config.merchantOrigin || !/^\/shop\/[a-z0-9-]+\/$/i.test(saved.pathname) || saved.username || saved.password) throw Error('durable_product_origin_or_route_mismatch');
      config.products.push({url:ledger.productUrl});
    }
    let candidates=rotationOrder(config.products,[...currentRows,...historyRows]);
    if(!resumable) {
      const gate=siteAttemptAllowed(ledger,profileId,dateKey);
      if(!gate.allowed || gate.attemptNumber>maxSiteAttempts) {ledger.terminal=true;ledger.stage='terminal';ledger.terminalReason='site_attempt_budget_exhausted';state.save();return {exitCode:2,...receipt('terminal_stop',{reason:ledger.terminalReason})};}
    }
    if(!config.fixture) {
      const access=merchantAccess(env,profileId,config.merchantOrigin);
      if(!access.authorized) return {exitCode:2,...receipt('merchant_access_not_authorized',{...access,handoffEligible:false})};
      log('merchant_access_authorized',{approvalSha256:access.approvalSha256,executionHost:access.executionHost});
      if(ledger.approvalSha256 && ledger.approvalSha256!==access.approvalSha256)
        throw new RunnerFailure('durable_browser_approval_mismatch','durable_resume');
      ledger.approvalSha256=access.approvalSha256;
      config.merchantAccess=access;
      if(resumable) restoredStorage=verifyStoredBrowserState(storageFile,ledger.browserStorage,config,encryption());
      if(resumable && !restoredStorage) throw new RunnerFailure('durable_browser_storage_integrity_failed','durable_resume');
    }
    if(!resumable) {
      const gate=siteAttemptAllowed(ledger,profileId,dateKey);
      ledger.attempts.push({attempt:gate.attemptNumber,startedAt:now(),stage:'attempt_started'});
      ledger.stage='attempt_started';ledger.captureAttempts=0;ledger.productUrl=null;ledger.productSourceHtml=null;state.save();
    }
    let chromium;
    if(env.RUNNER_PLAYWRIGHT_MODULE) {
      if(!config.fixture) throw Error('playwright_module_override_fixture_only');
      ({chromium}=await import(pathToFileURL(path.resolve(env.RUNNER_PLAYWRIGHT_MODULE)).href));
    } else { ({chromium}=await import('playwright')); }
    operationStage='browser_startup';
    browser=await openBrowser(chromium,env,profileId,config);
    operationStage='context_creation';
    context=await browser.newContext({locale:'en-CA',timezoneId:'America/Vancouver',serviceWorkers:'block',...(resumable?{storageState:restoredStorage}:{})});
    safety=await installRunnerSafety(context,config,profile.requiredCode,log,env);operationStage='page_creation';page=await context.newPage();
    page.setDefaultTimeout(10000);page.setDefaultNavigationTimeout(30000);
    health=observeBrowserHealth(browser,context,page,log);
    log('browser_opened',{resumed:resumable,browserVersion:browser.version(),platform:process.platform,nodeVersion:process.version,githubActions:env.GITHUB_ACTIONS==='true'});
    const visit=async(url)=>{
      operationStage='authorized_navigation';safety.assert(operationStage);health.assert(operationStage);
      const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
      safety.assert(operationStage);
      const body=await page.locator('body').innerText().catch(()=>'');
      if(merchantBlocked(response?.status(),body)) throw Error('merchant_security_or_access_challenge');
      if(!response?.ok()) throw new RunnerFailure('merchant_route_http_'+response?.status(),operationStage,response?.status()>=500);
      operationStage='page_readiness';
      const route=new URL(url).pathname;
      const essentialSelector=route===new URL(config.cartUrl).pathname ? '.woocommerce-cart-form, .cart-empty, .wc-block-cart__empty-cart__title'
        : route===new URL(config.checkoutUrl).pathname ? '.woocommerce-checkout-review-order-table'
        : route.startsWith('/shop/') ? config.selectors.add+', '+config.selectors.outOfStock : 'body';
      await waitPageReady({page,expectedUrl:url,fixture:config.fixture,essentialSelector,health,log});
      await waitSettled();
    };
    const applyCoupon=async(scope)=>{
      operationStage=scope+'_code_application';health.assert(operationStage);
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
      const rotation=planProductRotation(config.products,[...currentRows,...historyRows]);candidates=rotation.candidates;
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
      const rotationExceptions=rotation.exceptionFor(selected);
      log('product_selected',{productUrl:selected.url,rotationExceptions,eligibleCandidateLimit:rotation.boundedCandidates});
      await checkpoint('product_selected',{productUrl:selected.url,merchantOrigin:config.merchantOrigin,rotationExceptions});
    }
    if(ledger.stage==='product_selected') {
      if(resumable) await visit(ledger.productUrl);
      const qty=page.locator(config.selectors.quantity).first();if(await qty.count()) await qty.fill('1');
      // Retain the actual selected product page before add; never insert its URL into checkout HTML.
      if(page.url()!==ledger.productUrl) throw Error('product_source_origin_or_route_mismatch');
      const canonical=page.locator('link[rel="canonical"]');
      if(await canonical.count()!==1 || await canonical.getAttribute('href')!==ledger.productUrl) throw Error('product_source_origin_or_route_mismatch');
      const productTitle=page.locator('.product_title').first();
      const productName=(await productTitle.innerText()).trim();
      if(!productName || !(await productTitle.isVisible())) throw Error('product_source_facts_incomplete');
      fs.mkdirSync(state.evidenceRoot,{recursive:true,mode:0o700});
      const productFile=path.join(state.evidenceRoot,`product-${ledger.attempts.length}.html`);
      if(fs.existsSync(productFile)) throw Error('original_product_source_collision');
      const productHtml=await page.content(), productCapturedAt=now();
      fs.writeFileSync(productFile,productHtml,{flag:'wx',mode:0o600});
      ledger.productSourceHtml={path:path.basename(productFile),sha256:fileHash(productFile),url:page.url(),capturedAt:productCapturedAt,productName};
      // Checkpoint before cart mutation: interrupted ambiguous add must start a fresh anonymous attempt, never add twice.
      ledger.productSourceHtml.addStartedAt=now();await checkpoint('add_in_progress');await page.locator(config.selectors.add).first().click();await waitSettled();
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
    const actualCheckout=page.url()===config.checkoutUrl;
    let visibleFacts=await readVisibleFacts(page,profile.requiredCode,'checkout',config.selectors.checkoutFacts);
    let safetyAudit=await auditCheckout(page);
    if(!safetyAudit.allSensitiveBlank) throw Error('personal_payment_form_not_blank');
    const paymentChanged=ledger.checkoutPaymentBefore?.gateway!==safetyAudit.gateway;
    if(paymentChanged){visibleFacts=await applyCoupon('checkout');ledger.code_application.reapplied_after_payment_change=true;safetyAudit=await auditCheckout(page);state.save();}
    if(!safetyAudit.allSensitiveBlank) throw Error('personal_payment_form_not_blank');
    if(!actualCheckout || !visibleFacts.complete) throw Error('final_checkout_facts_incomplete:'+visibleFacts.requiredMissing.join(','));
    if(!ledger.productSourceHtml || ledger.productSourceHtml.url!==ledger.productUrl || ledger.productSourceHtml.productName!==visibleFacts.lineItems[0]?.name || fileHash(path.join(state.evidenceRoot,ledger.productSourceHtml.path))!==ledger.productSourceHtml.sha256) throw Error('product_source_facts_incomplete');
    // Two equal explicit merchant reads are required; missing totals are never calculated.
    operationStage='checkout_totals_stability';
    let stable=false;
    for(let poll=1;poll<=5;poll++) {
      await page.waitForTimeout(Math.min(250*poll,1000));health.assert(operationStage);
      const next=await readVisibleFacts(page,profile.requiredCode,'checkout',config.selectors.checkoutFacts);
      if(next.complete && JSON.stringify(next)===JSON.stringify(visibleFacts)){stable=true;break;}
      visibleFacts=next;
    }
    if(!stable) throw Error('merchant_state_update_timeout');
    fs.mkdirSync(state.evidenceRoot,{recursive:true,mode:0o700});
    await checkpoint('capture_in_progress');
    operationStage='original_screenshot_capture';
    let visualFactAudit;
    const validateCaptureFacts=async()=>{
      safety.assert(operationStage);
      health.assert(operationStage);
      if(page.url()!==config.checkoutUrl) throw new RunnerFailure('merchant_checkout_url_changed_during_capture',operationStage,false);
      if(merchantBlocked(null,await page.locator('body').innerText())) throw new RunnerFailure('merchant_security_or_access_challenge',operationStage,false);
      const facts=await readVisibleFacts(page,profile.requiredCode,'checkout',config.selectors.checkoutFacts);
      const audit=await auditCheckout(page);
      if(!facts.complete || JSON.stringify(facts)!==JSON.stringify(visibleFacts) || audit.gateway!==safetyAudit.gateway) throw Error('merchant_state_changed_during_capture');
      if(!audit.allSensitiveBlank) throw Error('personal_payment_form_not_blank');
      visualFactAudit=await auditRequiredVisualFacts(page,profile.requiredCode,config.selectors.checkoutFacts,safetyAudit.gateway);
      if(!visualFactAudit.complete) throw Error('final_checkout_facts_incomplete:required_visual_facts_occluded');
    };
    const captured=await retainScreenshot({page,outputRoot:state.evidenceRoot,maxAttempts:maxCaptureAttempts,startAttempt:(ledger.captureAttempts||0)+1,
      allowed:captureAttemptAllowed,onAttempt:attempt=>{ledger.captureAttempts=attempt;state.save();},validateFacts:validateCaptureFacts,log,delay:()=>page.waitForTimeout(300)});
    if(!captured) {ledger.stage='terminal';ledger.terminal=true;ledger.terminalReason='original_screenshot_unavailable';state.save();return {exitCode:2,...receipt('terminal_stop',{reason:ledger.terminalReason,handoffEligible:false})};}
    const observedAt=now();ledger.observedAt=observedAt;state.save();
    const sourceHtml=path.join(state.evidenceRoot,'checkout.html');fs.writeFileSync(sourceHtml,await page.content());const htmlCapturedAt=now();
    atomicJson(path.join(state.evidenceRoot,'observation.json'),{schemaVersion:2,profileId,code:profile.requiredCode,observedAt,observationType:'checkout',checkoutVerified:true,finalUrl:page.url(),visibleFacts,publicationEligible:false});
    // Capture cannot silently span a merchant state change. This compares explicit source facts, not invented arithmetic.
    const after=await readVisibleFacts(page,profile.requiredCode,'checkout',config.selectors.checkoutFacts);
    if(JSON.stringify(after)!==JSON.stringify(visibleFacts)) throw Error('merchant_state_changed_during_capture');
    const afterAudit=await auditCheckout(page);
    if(!afterAudit.allSensitiveBlank || afterAudit.gateway!==safetyAudit.gateway) throw Error('merchant_state_changed_during_capture');
    safety.assert('evidence_package');
    const entry=file=>({path:path.basename(file),sha256:fileHash(file)});
    const packagePath=path.join(state.evidenceRoot,'checkout-package.json');
    const pkg={schemaVersion:2,profileId,code:profile.requiredCode,dateKey,observedAt,observationType:'checkout',checkoutVerified:true,handoffEligible:true,
      visibleFacts,lineItems:visibleFacts.lineItems,totals:visibleFacts.totals,productUrl:ledger.productUrl,cartUrl:config.cartUrl,checkoutUrl:config.checkoutUrl,finalUrl:page.url(),
      evidence:{kind:'original-screenshot',path:path.basename(captured.path),sha256:captured.sha256,capturedAt:observedAt,transformed:false,imageInspection:captured.imageInspection,visualFactAudit},
      structuredObservation:entry(path.join(state.evidenceRoot,'observation.json')),sourceHtml:{...entry(sourceHtml),capturedAt:htmlCapturedAt},productSourceHtml:ledger.productSourceHtml,
      scope:{reached_checkout_payment_screen:actualCheckout,personal_details_entered:false,contact_details_entered:false,identity_entered:false,address_entered:false,payment_details_entered:false,order_submitted:false,payment_submitted:false},
      form_value_audit:safetyAudit.form_value_audit,form_field_observations:safetyAudit.form_field_observations,
      payment_method_selected:safetyAudit.payment_method_selected,payment_method:safetyAudit.payment_method,gateway:safetyAudit.gateway,payment_method_changed:paymentChanged,
      code_application:ledger.code_application,fixture:config.fixture,
      provenance:{source:'browser-runner',observationContext:config.fixture?'LOCALHOST CONTROLLED MERCHANT FIXTURE — NOT PRODUCTION':config.merchantAccess?.executionHost.kind===cloudKind?cloudContext:'GitHub Actions isolated anonymous Playwright context',fixture:config.fixture,
        ...(config.merchantAccess ? {merchantAccess:config.merchantAccess} : {}),
        anonymous:true,isolatedContext:true,githubActions:!config.fixture && env.GITHUB_ACTIONS==='true',repository:!config.fixture ? env.GITHUB_REPOSITORY || null : null,
        workflow:!config.fixture ? env.GITHUB_WORKFLOW_REF?.split('@')[0]?.replace(/^.*\/\.github\//,'.github/') || null : null,runId:!config.fixture ? env.GITHUB_RUN_ID || null : null,runAttempt:!config.fixture ? env.GITHUB_RUN_ATTEMPT || null : null,sourceRevision:!config.fixture ? env.GITHUB_SHA || null : null},
      publication:{state:'handoff_required',noOrderOrPayment:true,accepted:false,publicationEligible:false}};
    atomicJson(packagePath,pkg);ledger.packageSha256=fileHash(packagePath);await checkpoint('handoff_ready');
    log('evidence_retained_publication_handoff',{checkoutVerified:true,packageSha256:ledger.packageSha256,screenshotSha256:captured.sha256});
    return {exitCode:0,...exportEvidence()};
  } catch(error) {
    // A received merchant denial outranks secondary timeouts/aborted requests.
    try { safety?.assert(operationStage); } catch(stop) { error=stop; }
    const classified=health?.classify(error,operationStage) || classifyBrowserFailure(error,operationStage);
    const reason=classified?.code || String(error.message || error);
    const failureStage=classified?.failureStage || operationStage;
    log('run_failed',{stage:ledger.stage,failureStage,error:reason,retryable:classified?.retryable ?? null});
    const captureInterrupted=ledger.stage==='capture_in_progress';
    const terminal=captureInterrupted || (classified && !classified.retryable) || /security_or_access_challenge|site_mismatch|origin_or_route_mismatch|durable_handoff_integrity|exact_coupon_discount_unconfirmed|facts_incomplete|state_changed_during_capture|personal_payment_form_not_blank|independent_clean_cart_unconfirmed|original_screenshot_collision|original_product_source_collision/.test(reason);
    if(terminal){ledger.terminal=true;ledger.stage='terminal';ledger.terminalReason=reason;}
    else if(['add_in_progress','attempt_started'].includes(ledger.stage)){ledger.stage='retryable';ledger.lastFailure=reason;}
    if(classified?.retryable && !terminal) {
      ledger.browserRecoveries=(ledger.browserRecoveries || 0)+1;
      if(ledger.browserRecoveries>=6){ledger.terminal=true;ledger.stage='terminal';ledger.terminalReason='browser_recovery_budget_exhausted';}
    }
    if(ledger.terminal && !terminal){ledger.lastFailure=reason;state.save();return {exitCode:2,...receipt('terminal_stop',{reason:ledger.terminalReason,failureStage,errorCode:classified?.code,escalationRequired:true,handoffEligible:false})};}
    ledger.lastFailure=reason;ledger.failureStage=failureStage;state.save();return {exitCode:terminal?2:1,...receipt(terminal?'terminal_stop':'resume_required',{reason,failureStage,...(classified?{retryable:terminal?false:classified.retryable,errorCode:classified.code}:{}),...(captureInterrupted?{originalObservationRequiresReview:true}:{}),handoffEligible:false})};
  } finally {safety?.cleanup();health?.cleanup();await context?.close().catch(()=>{});await browser?.close().catch(()=>{});state.close();}
}
if(process.argv[1] && path.resolve(process.argv[1])===path.resolve(new URL(import.meta.url).pathname)) {
  runCheckout().then(result=>{process.exitCode=result.exitCode;}).catch(error=>{console.error(error.stack || error);process.exitCode=1;});
}
