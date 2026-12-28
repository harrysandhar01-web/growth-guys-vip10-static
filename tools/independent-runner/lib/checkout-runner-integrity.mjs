import { classifyBrowserFailure } from './checkout-browser-health.mjs';
export { merchantBlocked } from './checkout-browser-health.mjs';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { vancouverDateKey } from './supervisor-window.mjs';
import { inspectOriginalPng } from './screenshot-image.mjs';

export function localDate(value) { try { return vancouverDateKey(value); } catch { return null; } }
export function alreadyVerified(record, code, dateKey) {
  return record?.code === code && ['Verified at Checkout', 'Verified at checkout', 'accepted'].includes(record.status)
    && localDate(record.observed_at || record.observedAt || record.checkedAt) === dateKey;
}
export function assessCouponRow({code, rowText, bodyText}) {
  if (!/^[A-Z0-9]+$/.test(code)) return false;
  if (/coupon[^\n]*(?:invalid|expired|not valid|not applicable)|invalid[^\n]*coupon/i.test(bodyText || '')) return false;
  const text = String(rowText || '');
  const exact = new RegExp('\\b'+code+'\\b','i').test(text);
  return exact && /(?:[-−]\s*(?:CAD\s*)?\$?\s*[1-9]\d*(?:[.,]\d+)?|[-−]\s*(?:CAD\s*)?\$?\s*0[.,]\d*[1-9]\d*|\(\s*\$\s*[1-9]\d*(?:[.,]\d+)?\s*\))/.test(text);
}
export async function retainScreenshot({page, outputRoot, maxAttempts, allowed, log, delay, startAttempt = 1, onAttempt = () => {}, validateFacts = async () => {}}) {
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 7 || !Number.isInteger(startAttempt) || startAttempt < 1) throw Error('capture_attempt_policy_violation');
  fs.mkdirSync(outputRoot, { recursive: true, mode: 0o700 });
  for (let attempt=startAttempt; attempt<=maxAttempts; attempt++) {
    if (!allowed(attempt)) throw new Error('capture_attempt_policy_violation');
    await onAttempt(attempt); // Persist before capture so interruption cannot reset the capture budget.
    const file = outputRoot + '/checkout-' + attempt + '.png';
    if (fs.existsSync(file)) throw Error('original_screenshot_collision');
    try {
      await validateFacts();
      // Another writer can finish while facts are being checked. Reserve the
      // attempt exclusively before giving Playwright a writable pathname.
      try {
        fs.closeSync(fs.openSync(file, 'wx', 0o600));
      } catch (error) {
        if (error.code === 'EEXIST') throw Error('original_screenshot_collision');
        throw error;
      }
      await page.screenshot({path:file,fullPage:true});
      // Flush the bytes and directory entry before the next browser operation.
      const image = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      let data;
      try {
        fs.fsyncSync(image);
        data = fs.readFileSync(image);
      } finally { fs.closeSync(image); }
      const directory = fs.openSync(outputRoot, 'r');
      try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
      const imageInspection = inspectOriginalPng(data);
      await validateFacts();
      if (!fs.readFileSync(file).equals(data)) throw Error('original_screenshot_collision');
      const sha256=crypto.createHash('sha256').update(data).digest('hex');
      log('evidence_capture_succeeded',{attempt,sha256,imageInspection});
      return {path:file,sha256,imageInspection};
    } catch(error) {
      const failure = classifyBrowserFailure(error, 'original_screenshot_capture');
      const reason = failure?.code || String(error?.message || error);
      const stopped = error?.retryable === false || failure?.retryable === false ||
        /security|challenge|state_changed|url_changed|facts_incomplete|not_blank|collision|browser_(?:process_crash|disconnected|context_closed|page_closed)/i.test(String(error?.message || error));
      const retry = !stopped && attempt < maxAttempts;
      log(retry ? 'evidence_capture_retry' : 'evidence_capture_stopped',
        {attempt,error:reason,originalPreserved:fs.existsSync(file)});
      if (stopped) throw failure?.retryable === false ? failure : error;
      if (retry) await delay();
    }
  }
  return null;
}
/** Read only explicit merchant money, never derive missing totals. */
export function visibleAmount(text) {
  const amounts = [...String(text || '').matchAll(/(?:CAD\s*)?\$\s*([−-]?\d[\d,]*\.\d{2})(?!\d)/g)];
  if (amounts.length !== 1) return null;
  const value = Number(amounts[0][1].replaceAll(',', '').replace(/^[−-]/, ''));
  return Number.isFinite(value) ? value : null;
}
/** DOM visibility/occlusion evidence, not OCR or a fabricated screenshot interpretation. */
export async function auditRequiredVisualFacts(page, code, custom = {}, gateway = null) {
  const root='.woocommerce-checkout-review-order-table';
  const selectors={product:custom.product || `${root} .cart_item .product-name`,subtotal:custom.subtotal || `${root} .cart-subtotal`,
    codeDiscount:custom.codeDiscount || `${root} .cart-discount.coupon-${code.toLowerCase()}`,total:custom.total || `${root} .order-total`,
    shipping:custom.shipping || `${root} .woocommerce-shipping-totals`,paymentAdjustment:custom.paymentAdjustment || `${root} .fee`};
  if(gateway==='gg_nmi') selectors.chargeUsd=custom.chargeUsd || custom.cardCharge || '.payment_box.payment_method_gg_nmi .charge-usd, #gg_nmi_charge_usd';
  return page.evaluate(async selectors=>{
    const position={x:scrollX,y:scrollY}, facts={};
    try {
      for(const [key,selector] of Object.entries(selectors)) {
        const el=document.querySelector(selector);
        // Scroll only, never edit source; below-viewport rows must also pass a real hit-test.
        el?.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const rect=el?.getBoundingClientRect(), style=el && getComputedStyle(el);
        const visible=Boolean(rect?.width>0 && rect.height>0 && style.visibility!=='hidden' && Number(style.opacity)>0 && style.display!=='none');
        let unobscured=false;
        if(visible && rect.top<innerHeight && rect.bottom>0 && rect.left<innerWidth && rect.right>0) {
          const x=Math.max(0,Math.min(innerWidth-1,rect.left+rect.width/2)),y=Math.max(0,Math.min(innerHeight-1,rect.top+rect.height/2));
          const hit=document.elementFromPoint(x,y);unobscured=Boolean(hit && (el.contains(hit) || hit.contains(el)));
        }
        facts[key]={visible,unobscured};
      }
    } finally {scrollTo(position.x,position.y);}
    return {method:'DOM visibility and viewport hit-test — not OCR',facts,complete:Object.values(facts).every(f=>f.visible && f.unobscured)};
  },selectors);
}
/** Ordinary WooCommerce defaults, configurable for supported merchant themes. */
export async function readVisibleFacts(page, code, scope, custom = {}) {
  const root = scope === 'checkout' ? '.woocommerce-checkout-review-order-table' : '.cart_totals';
  const rowsSelector = custom.itemRows || (scope === 'checkout' ? `${root} .cart_item` : '.woocommerce-cart-form .cart_item');
  const text = async selector => {
    try { const l=page.locator(selector).first(); if (!(await l.count()) || !(await l.isVisible())) return null;
      return (await l.innerText({timeout:3000})).trim() || null; } catch { return null; }
  };
  const facts = {
    product:await text(custom.product || `${rowsSelector} .product-name`),
    subtotal:await text(custom.subtotal || `${root} .cart-subtotal`),
    codeDiscount:await text(custom.codeDiscount || `${root} .cart-discount.coupon-${code.toLowerCase()}`),
    shipping:await text(custom.shipping || `${root} .woocommerce-shipping-totals`),
    tax:await text(custom.tax || `${root} .tax-total, ${root} .tax-rate`),
    total:await text(custom.total || `${root} .order-total`),
    paymentAdjustment:await text(custom.paymentAdjustment || `${root} .fee`),
    chargeUsd:scope==='checkout' ? await text(custom.chargeUsd || custom.cardCharge || '.payment_box.payment_method_gg_nmi .charge-usd, #gg_nmi_charge_usd') : null,
  };
  let lineItems = [];
  try {
    const rows = page.locator(rowsSelector);
    for (let i = 0; i < await rows.count(); i++) {
      const row = rows.nth(i);
      if (!(await row.isVisible())) continue;
      const rawName = (await row.locator(custom.itemName || '.product-name').innerText()).trim();
      const qtyControl = row.locator(custom.itemQuantity || (scope === 'checkout' ? '.product-quantity' : 'input.qty')).first();
      let qtyText = '';
      if (await qtyControl.count()) qtyText = scope === 'checkout' ? await qtyControl.innerText() : await qtyControl.inputValue();
      const qtyMatch = String(qtyText).trim().match(/^(?:[×x]\s*)?(\d+)$/);
      const quantity = qtyMatch ? Number(qtyMatch[1]) : null;
      const amountText = await row.locator(custom.itemAmount || '.product-total, .product-subtotal').first().innerText().catch(() => null);
      const lineSubtotal = visibleAmount(amountText);
      const name = rawName.replace(/\s*[×x]\s*\d+\s*$/, '').trim();
      lineItems.push({ name, quantity, lineSubtotal, unitPrice: quantity === 1 ? lineSubtotal : null, visibleName: rawName, visibleQuantity: qtyText, visibleAmount: amountText });
    }
  } catch { lineItems = []; }
  let gateway=null;
  if(scope==='checkout') {
    try { gateway=await page.locator('input[name="payment_method"]:checked').inputValue(); } catch {}
  }
  const moneyText=[facts.subtotal,facts.codeDiscount,facts.total,facts.shipping,facts.paymentAdjustment].filter(Boolean).join(' ');
  const cad=/\bCAD\b|C\$/.test(moneyText), conflicting=/\b(?:USD|EUR|GBP|AUD)\b/.test(moneyText);
  const currency=cad && !conflicting ? 'CAD' : null;
  const totals = { currency, subtotal: visibleAmount(facts.subtotal), discount: visibleAmount(facts.codeDiscount),
    total: visibleAmount(facts.total), shipping: visibleAmount(facts.shipping), tax: visibleAmount(facts.tax), paymentAdjustment: visibleAmount(facts.paymentAdjustment), chargeUsd: visibleAmount(facts.chargeUsd) };
  const requiredMissing = [];
  for (const key of ['product','subtotal','codeDiscount','total']) if (!facts[key]) requiredMissing.push(key);
  if(scope==='checkout') {
    for(const key of ['shipping','paymentAdjustment']) if(!facts[key] || totals[key]===null) requiredMissing.push(key);
    if(!['gg_interac','gg_nmi'].includes(gateway)) requiredMissing.push('supported_selected_payment_method');
    if(gateway==='gg_nmi' && (!facts.chargeUsd || !/\bUSD\b/.test(facts.chargeUsd) || totals.chargeUsd===null)) requiredMissing.push('chargeUsd');
    if(gateway==='gg_interac' && facts.chargeUsd!==null) requiredMissing.push('unexpected_interac_USD_charge');
    if(facts.tax!==null) requiredMissing.push('unsupported_visible_tax');
    if(!/Currency fee discount|Interac e-Transfer discount/.test(facts.paymentAdjustment || '') || !/(?:[-−]\s*(?:CAD\s*)?\$|\$\s*[-−]|\(\s*(?:CAD\s*)?\$)/.test(facts.paymentAdjustment || '')) requiredMissing.push('supported_payment_discount_reduction');
  }
  if (lineItems.length !== 1 || !lineItems[0]?.name || lineItems[0]?.quantity !== 1 || !(lineItems[0]?.lineSubtotal > 0)) requiredMissing.push('single_item_products_quantity_amount');
  if(currency===null) requiredMissing.push('explicit_merchant_currency');
  if (!(totals.subtotal > 0) || !(totals.discount > 0) || totals.total === null) requiredMissing.push('explicit_merchant_amounts');
  if (!assessCouponRow({ code, rowText: facts.codeDiscount })) requiredMissing.push('exact_code_positive_discount');
  return {scope, visibleText:facts, missingFields:Object.keys(facts).filter(k=>facts[k]===null), requiredMissing, complete:requiredMissing.length===0, lineItems, totals,
    unknownFields:['shipping','tax','paymentAdjustment','chargeUsd'].filter(k => totals[k] === null)};
}
