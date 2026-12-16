import fs from 'node:fs';
import crypto from 'node:crypto';
import { vancouverDateKey } from './supervisor-window.mjs';

export function localDate(value) { try { return vancouverDateKey(value); } catch { return null; } }
export function alreadyVerified(record, code, dateKey) {
  return record?.code === code && ['Verified at checkout', 'accepted'].includes(record.status)
    && localDate(record.observed_at || record.observedAt || record.checkedAt) === dateKey;
}
export function merchantBlocked(status, text) {
  return [401,403,429].includes(status) || /captcha|access denied|security check|verify you are human|just a moment|cf-chl-|cloudflare ray id/i.test(String(text));
}
export function assessCouponRow({code, rowText, bodyText}) {
  if (!/^[A-Z0-9]+$/.test(code)) return false;
  if (/coupon[^\n]*(?:invalid|expired|not valid|not applicable)|invalid[^\n]*coupon/i.test(bodyText || '')) return false;
  const text = String(rowText || '');
  const exact = new RegExp('\\b'+code+'\\b','i').test(text);
  return exact && /(?:[-−]\s*(?:CAD\s*)?\$?\s*[1-9]\d*(?:[.,]\d+)?|[-−]\s*(?:CAD\s*)?\$?\s*0[.,]\d*[1-9]\d*|\(\s*\$\s*[1-9]\d*(?:[.,]\d+)?\s*\))/.test(text);
}
export async function retainScreenshot({page, outputRoot, maxAttempts, allowed, log, delay, startAttempt = 1, onAttempt = () => {}}) {
  fs.mkdirSync(outputRoot, { recursive: true });
  for (let attempt=startAttempt; attempt<=maxAttempts; attempt++) {
    if (!allowed(attempt)) throw new Error('capture_attempt_policy_violation');
    onAttempt(attempt); // Persist before capture so interruption cannot reset the five-attempt limit.
    const file = outputRoot + '/checkout-' + attempt + '.png';
    try {
      await page.screenshot({path:file,fullPage:true});
      const data = fs.readFileSync(file);
      if (data.length < 1000 || !data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('invalid_screenshot');
      const sha256=crypto.createHash('sha256').update(data).digest('hex');
      log('evidence_capture_succeeded',{attempt,sha256});
      return {path:file,sha256};
    } catch(error) {
      fs.rmSync(file,{force:true});
      log('evidence_capture_retry',{attempt,error:String(error.message || error)});
      if (attempt<maxAttempts) await delay();
    }
  }
  return null;
}
/** Read only explicit merchant money, never derive missing totals. */
export function visibleAmount(text) {
  const amounts = [...String(text || '').matchAll(/(?:CAD\s*)?\$\s*([\d,]+(?:\.\d{2})?)/g)];
  if (amounts.length !== 1) return null;
  const value = Number(amounts[0][1].replaceAll(',', ''));
  return Number.isFinite(value) ? value : null;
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
  const totals = { currency: 'CAD', subtotal: visibleAmount(facts.subtotal), discount: visibleAmount(facts.codeDiscount),
    total: visibleAmount(facts.total), shipping: visibleAmount(facts.shipping), tax: visibleAmount(facts.tax), paymentAdjustment: visibleAmount(facts.paymentAdjustment) };
  const requiredMissing = [];
  for (const key of ['product','subtotal','codeDiscount','total']) if (!facts[key]) requiredMissing.push(key);
  if (lineItems.length !== 1 || !lineItems[0]?.name || lineItems[0]?.quantity !== 1 || !(lineItems[0]?.lineSubtotal > 0)) requiredMissing.push('single_item_products_quantity_amount');
  if (!(totals.subtotal > 0) || !(totals.discount > 0) || totals.total === null) requiredMissing.push('explicit_merchant_amounts');
  if (!assessCouponRow({ code, rowText: facts.codeDiscount })) requiredMissing.push('exact_code_positive_discount');
  return {scope, visibleText:facts, missingFields:Object.keys(facts).filter(k=>facts[k]===null), requiredMissing, complete:requiredMissing.length===0, lineItems, totals,
    unknownFields:['shipping','tax','paymentAdjustment'].filter(k => totals[k] === null)};
}
