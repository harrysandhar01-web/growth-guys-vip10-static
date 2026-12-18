import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const CONFIG = { vip10: { code: 'VIP10', repository: 'harrysandhar01-web/growth-guys-vip10-static' }, growth10: { code: 'GROWTH10', repository: 'harrysandhar01-web/growth-guys-growth10-static' } };
const ROUTE = 'GitHub Actions isolated anonymous Playwright context';
const CLOUD_ROUTE = 'GitHub Actions with isolated anonymous cloud Playwright browser';
const LOCAL_ROUTE = 'LOCALHOST CONTROLLED MERCHANT FIXTURE — NOT PRODUCTION';
const localFixture = raw => raw.fixture === true && raw.provenance?.observationContext === LOCAL_ROUTE;
function rehearsalOrigin(raw) {
  requireThat(process.env.CHECKOUT_REHEARSAL === 'isolated-fixture-only', 'fixture_not_allowed_in_production');
  const markerPath=path.join(process.cwd(),'ISOLATED_CHECKOUT_REHEARSAL.json');
  requireThat(fs.existsSync(markerPath), 'fixture_not_allowed_in_production');
  const marker=JSON.parse(fs.readFileSync(markerPath));
  requireThat(marker.fixtureOnly===true && marker.merchantVerification===false && marker.ownerAcceptance===false && marker.publicDeployment===false, 'explicit_isolated_fixture_marker_required');
  const origin=new URL(marker.merchantOrigin);
  requireThat(origin.origin===marker.merchantOrigin && origin.protocol==='http:' && ['127.0.0.1','localhost','[::1]'].includes(origin.hostname), 'fixture_must_be_localhost');
  return origin.origin;
}
const routeFor = raw => localFixture(raw) ? LOCAL_ROUTE : raw.provenance?.merchantAccess?.executionHost?.kind === 'cloud_playwright' ? CLOUD_ROUTE : ROUTE;
const eventFor = (raw, profile, date, observed) => localFixture(raw) ? `${profile}-${date}-isolated-localhost-${observed.getTime()}` : `${profile}-${date}-github-${raw.provenance?.runId}-${raw.provenance?.runAttempt}-${observed.getTime()}`;
const forbiddenActions = ['personal_details_entered', 'contact_details_entered', 'identity_entered', 'address_entered', 'payment_details_entered', 'order_submitted', 'payment_submitted'];
const requireThat = (ok, why) => { if (!ok) throw new Error('checkout_evidence_invalid:' + why); };
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const canonical = x => JSON.stringify(x);
const escapeHtml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const decode = value => String(value).replace(/&#x([0-9a-f]+);/gi, (_, x) => String.fromCodePoint(parseInt(x, 16))).replace(/&#(\d+);/g, (_, x) => String.fromCodePoint(Number(x))).replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&times;/g, '×').replace(/&minus;/g, '−').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const plain = value => decode(String(value).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const exactDate = value => { const d = new Date(value); requireThat(typeof value === 'string' && Number.isFinite(d.getTime()) && d.toISOString() === value && d <= new Date(), 'exact_observation_timestamp'); return d; };
// B.C.'s permanent UTC−7 rule is explicit, avoiding older hosted-runner ICU data.
export function captureDateKey(value) {
  const d = new Date(value); requireThat(Number.isFinite(d.getTime()), 'invalid_date');
  if (d.getTime() >= Date.parse('2026-03-08T10:00:00.000Z')) return new Date(d.getTime() - 7 * 3600000).toISOString().slice(0, 10);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
const money = (value, label) => {
  requireThat(typeof value === 'string' && /^\d+\.\d{2}$/.test(value), label + '_CAD_format');
  const parts = value.split('.'); const result = Number(parts[0]) * 100 + Number(parts[1]);
  requireThat(Number.isSafeInteger(result) && result >= 0, label + '_invalid'); return result;
};
const readSource = (root, source, label) => {
  requireThat(source && typeof source.path === 'string' && /^[a-zA-Z0-9_.-]+$/.test(source.path) && !['.', '..'].includes(source.path), label + '_safe_local_path');
  requireThat(/^[a-f0-9]{64}$/.test(source.sha256), label + '_digest_required');
  const file = path.join(root, source.path);
  requireThat(fs.existsSync(file) && fs.lstatSync(file).isFile() && !fs.lstatSync(file).isSymbolicLink() && fs.realpathSync(file) === file, label + '_original_file_required');
  const bytes = fs.readFileSync(file);
  requireThat(bytes.length > 0 && bytes.length < 8 * 1024 * 1024 && digest(bytes) === source.sha256, label + '_hash_mismatch');
  return bytes;
};
function originalImage(bytes) {
  const png = bytes.length >= 33 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.readUInt32BE(16) > 0 && bytes.readUInt32BE(20) > 0;
  const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  requireThat(bytes.length >= 1000 && (png || webp), 'original_PNG_or_WebP_required');
}
const amountFromVisible = (value, label) => {
  requireThat(typeof value === 'string' && value.trim(), 'visible_' + label + '_missing');
  const normalized = decode(value).replace(/,/g, '');
  const matches = [...normalized.matchAll(/(?:CAD\s*)?\$\s*([−-]?\d+\.\d{2})(?!\d)/g)];
  requireThat(matches.length === 1, 'unique_visible_' + label + '_amount_required');
  return matches[0][1].replace(/^[−-]/, '');
};
function validateSafety(raw, originalHtml) {
  requireThat(raw.scope?.reached_checkout_payment_screen === true, 'checkout_boundary_required');
  for (const key of forbiddenActions) requireThat(raw.scope[key] === false, 'prohibited_or_unproven_action:' + key);
  const audit = raw.form_value_audit;
  requireThat(audit && !Array.isArray(audit) && Object.keys(audit).length > 0 && Object.values(audit).every(v => v === ''), 'explicit_blank_personal_and_payment_fields_required');
  requireThat(['billing_email', 'billing_phone', 'billing_first_name', 'billing_last_name', 'billing_address_1', 'billing_postcode'].every(k => Object.hasOwn(audit, k)), 'complete_personal_field_audit_required');
  for (const input of originalHtml.match(/<input\b[^>]*>/gi) || []) {
    const name = input.match(/\bname\s*=\s*["']([^"']+)["']/i)?.[1];
    if (!name || !/^(?:billing_|shipping_|gg_nmi_|card_|payment_card)/i.test(name)) continue;
    const value = decode(input.match(/\bvalue\s*=\s*["']([^"']*)["']/i)?.[1] || '');
    requireThat(Object.hasOwn(audit, name) && audit[name] === '' && value === '', 'source_form_value_audit_mismatch:' + name);
  }
  requireThat(raw.payment_method_selected === true && typeof raw.payment_method_changed === 'boolean', 'observed_payment_selection_required');
  requireThat((raw.payment_method === 'Credit or Visa Debit' && raw.gateway === 'gg_nmi') || (raw.payment_method === 'Interac e-Transfer' && raw.gateway === 'gg_interac'), 'payment_method_gateway_mismatch');
  const selected = (originalHtml.match(/<input\b[^>]*>/gi) || []).filter(x => /\bname=["']payment_method["']/i.test(x) && /\bchecked(?:\s|=|\/?>)/i.test(x));
  requireThat(selected.length === 1 && selected[0].match(/\bvalue=["']([^"']+)["']/i)?.[1] === raw.gateway, 'source_selected_payment_method_required');
}
function validateApplication(raw, observed, code) {
  const a = raw.code_application;
  requireThat(a && a.code_entered === code && a.final_visible_code === code.toLowerCase(), 'exact_applied_code');
  requireThat(Number.isSafeInteger(a.input_capture_timestamp_ms) && Number.isSafeInteger(a.apply_capture_timestamp_ms) && a.input_capture_timestamp_ms < a.apply_capture_timestamp_ms && a.apply_capture_timestamp_ms <= observed.getTime(), 'application_precedes_final_evidence');
  requireThat(a.session_mode === 'independent' && a.clean_cart_confirmed === true && a.no_prior_coupon_confirmed === true, 'independent_clean_cart_required');
  requireThat(Number.isSafeInteger(a.clean_cart_capture_timestamp_ms) && a.clean_cart_capture_timestamp_ms < a.input_capture_timestamp_ms && observed.getTime() - a.clean_cart_capture_timestamp_ms <= 15 * 60 * 1000, 'independent_clean_cart_timestamp');
  if (raw.payment_method_changed) requireThat(a.reapplied_after_payment_change === true, 'coupon_reapplication_after_payment_change');
}
function validateProvenance(raw) {
  const p = raw.provenance;
  if(localFixture(raw)) {
    rehearsalOrigin(raw);
    requireThat(p.source==='browser-runner' && p.fixture===true && p.anonymous===true && p.isolatedContext===true && p.githubActions===false && ['repository','workflow','runId','runAttempt','sourceRevision'].every(k=>p[k]===null), 'honest_local_fixture_provenance_required');
    return;
  }
  if (routeFor(raw) === CLOUD_ROUTE) {
    const access = p.merchantAccess;
    requireThat(raw.fixture === false && p.fixture === false && access.authorized === true
      && access.transport === 'anonymous_playwright' && access.merchantNetworkEnabled === true
      && p.repository === CONFIG[raw.profileId]?.repository && p.workflow === '.github/workflows/automated-checkout-accept.yml'
      && /^[a-f0-9]{64}$/.test(access.approvalSha256 || '') && /^[a-f0-9]{64}$/.test(access.executionHost.endpointSha256 || ''),
      'cloud_browser_authorization_binding_required');
  }
  requireThat(p?.source === 'browser-runner' && p.observationContext === routeFor(raw) && p.anonymous === true && p.isolatedContext === true && p.githubActions === true, 'explicit_GitHub_anonymous_runner_provenance_required');
  requireThat(/^harrysandhar01-web\/[a-zA-Z0-9_.-]+$/.test(p.repository || '') && /^\.github\/workflows\/[a-zA-Z0-9_.-]+\.ya?ml$/.test(p.workflow || '') && /^\d+$/.test(String(p.runId || '')) && /^\d+$/.test(String(p.runAttempt || '')) && /^[a-f0-9]{40}$/.test(p.sourceRevision || ''), 'GitHub_run_provenance_required');
  requireThat(!raw.fixture || (process.env.CHECKOUT_REHEARSAL === 'isolated-fixture-only' && fs.existsSync(path.join(process.cwd(), 'ISOLATED_CHECKOUT_REHEARSAL.json'))), 'fixture_not_allowed_in_production');
}
function validateProductSource(raw, originalHtml, root, observed, product) {
  const origin=localFixture(raw) ? rehearsalOrigin(raw) : 'https://growthguys.com';
  const u=new URL(raw.productUrl || 'about:blank');
  requireThat(u.origin===origin && /^\/shop\/[a-z0-9-]+\/$/.test(u.pathname) && !u.search && !u.hash && !u.username && !u.password, 'source_merchant_product_URL_required');
  if(!raw.productSourceHtml) {
    requireThat(originalHtml.includes(raw.productUrl), 'source_merchant_product_URL_required');
    return;
  }
  const p=raw.productSourceHtml, html=readSource(root,p,'original_product_HTML').toString('utf8');
  const at=exactDate(p.capturedAt), add=exactDate(p.addStartedAt);
  requireThat(p.url===raw.productUrl && at<=add && add.getTime()<raw.code_application.input_capture_timestamp_ms && at.getTime()>=raw.code_application.clean_cart_capture_timestamp_ms && observed-at<15*60*1000, 'product_source_URL_time_binding');
  const canonicals=(html.match(/<link\b[^>]*>/gi) || []).filter(x=>/\brel=["']canonical["']/i.test(x));
  requireThat(canonicals.length===1 && decode(canonicals[0].match(/\bhref=["']([^"']+)["']/i)?.[1] || '')===p.url, 'product_source_exact_canonical_required');
  const titles=(html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi) || []).filter(x=>/\bclass=["'][^"']*\bproduct_title\b/i.test(x));
  requireThat(titles.length===1 && plain(titles[0])===product && p.productName===product, 'product_source_checkout_name_binding');
}
function factsFromCapture(raw, originalHtml, root, observed) {
  const visible = raw.visibleFacts;
  requireThat(visible?.scope === 'checkout' && visible.visibleText, 'visible_checkout_source_required');
  const v = visible.visibleText;
  const source = plain(originalHtml);
  for (const key of ['product', 'subtotal', 'codeDiscount', 'shipping', 'total', 'paymentAdjustment']) {
    requireThat(typeof v[key] === 'string' && v[key].trim(), 'visible_' + key + '_missing');
    requireThat(source.includes(plain(v[key])), 'original_HTML_visible_' + key + '_mismatch');
  }
  const item = plain(v.product).match(/^(.+?)\s*(?:×|x|quantity\s*:)\s*(\d+)\s*$/i);
  requireThat(item && item[1].length <= 250 && Number.isSafeInteger(Number(item[2])) && Number(item[2]) >= 1, 'visible_product_and_quantity_required');
  validateProductSource(raw, originalHtml, root, observed, item[1].trim());
  const code = CONFIG[raw.profileId].code;
  requireThat(new RegExp('\\bCoupon:\\s*' + code + '\\b', 'i').test(v.codeDiscount), 'exact_visible_coupon_required');
  const couponRows = (originalHtml.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || []).filter(x => /\bcart-discount\b/.test(x));
  requireThat(couponRows.length === 1 && new RegExp('\\bcoupon-' + code.toLowerCase() + '\\b').test(couponRows[0]), 'single_matching_source_coupon');
  requireThat(v.tax === null && !(originalHtml.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || []).some(x => /\b(?:tax-total|tax-rate)\b|Bitcoin\s+Discount/i.test(x)), 'unsupported_visible_tax_or_bitcoin_adjustment');
  requireThat(/Currency fee discount|Interac e-Transfer discount/.test(v.paymentAdjustment), 'recognized_visible_payment_adjustment_required');
  for (const [key, label] of [['codeDiscount', 'coupon'], ['paymentAdjustment', 'payment_adjustment']]) requireThat(/(?:[-−]\s*(?:CAD\s*)?\$|\$\s*[-−]|\(\s*(?:CAD\s*)?\$)/.test(decode(v[key])), 'visible_' + label + '_must_be_discount_reduction');
  const result = { product: item[1].trim(), quantity: Number(item[2]), subtotal: amountFromVisible(v.subtotal, 'subtotal'), discount: amountFromVisible(v.codeDiscount, 'discount'), shipping: amountFromVisible(v.shipping, 'shipping'), currency_fee_discount: amountFromVisible(v.paymentAdjustment, 'currency_fee'), total: amountFromVisible(v.total, 'total'), charge_usd: null };
  if (raw.payment_method === 'Credit or Visa Debit') {
    const charge = v.chargeUsd ?? v.cardCharge;
    requireThat(typeof charge === 'string' && /USD/.test(charge) && source.includes(plain(charge)), 'visible_USD_charge_required');
    result.charge_usd = amountFromVisible(charge, 'USD_charge');
  } else requireThat(v.chargeUsd == null && v.cardCharge == null, 'interac_must_not_publish_USD_charge');
  const subtotal = money(result.subtotal, 'subtotal'), discount = money(result.discount, 'discount');
  requireThat(subtotal > 0 && discount === Math.floor((subtotal + 5) / 10), 'ten_percent_code_discount');
  requireThat(subtotal - discount + money(result.shipping, 'shipping') - money(result.currency_fee_discount, 'currency_fee_discount') === money(result.total, 'total'), 'checkout_total_components_do_not_reconcile');
  return result;
}
function captureIntegrity(capturePath, profile) {
  const cfg = CONFIG[profile]; requireThat(cfg, 'unknown_site_profile');
  const absolute = path.resolve(capturePath), root = path.dirname(absolute);
  const raw = JSON.parse(fs.readFileSync(absolute));
  requireThat(raw.schemaVersion === 2 && raw.profileId === profile && raw.code === cfg.code, 'site_or_code_identity');
  requireThat(raw.observationType === 'checkout' && raw.checkoutVerified === true && raw.checkoutUrl === (localFixture(raw) ? rehearsalOrigin(raw) : 'https://growthguys.com')+'/checkout/' && (localFixture(raw) || raw.finalUrl === undefined || raw.finalUrl===raw.checkoutUrl), 'successful_exact_checkout_required');
  const observed = exactDate(raw.observedAt);
  if(localFixture(raw)) requireThat(raw.finalUrl===raw.checkoutUrl, 'exact_fixture_checkout_required');
  validateProvenance(raw);
  requireThat(raw.evidence?.kind === 'original-screenshot' && raw.evidence.transformed === false && raw.evidence.capturedAt === raw.observedAt, 'original_screenshot_exact_capture');
  originalImage(readSource(root, raw.evidence, 'original_screenshot'));
  const htmlBytes = readSource(root, raw.sourceHtml, 'original_HTML');
  const htmlAt = exactDate(raw.sourceHtml.capturedAt);
  requireThat(htmlAt >= observed && htmlAt - observed < 15000, 'HTML_capture_continuity');
  const structured = JSON.parse(readSource(root, raw.structuredObservation, 'structured_observation'));
  requireThat(structured.profileId === profile && structured.code === cfg.code && structured.checkoutVerified === true && structured.observedAt === raw.observedAt && canonical(structured.visibleFacts) === canonical(raw.visibleFacts), 'structured_observation_binding_mismatch');
  const html = htmlBytes.toString('utf8');
  validateSafety(raw, html); validateApplication(raw, observed, cfg.code);
  return { raw, facts: factsFromCapture(raw, html, root, observed), root, observed };
}
function excerptFor(raw, facts) {
  const code = raw.code.toLowerCase();
  const row = (cls, label, amount, negative = false) => `<tr class="${cls}"><th>${escapeHtml(label)}</th><td>${negative ? '-' : ''}$${amount}</td></tr>`;
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Privacy-safe checkout source excerpt</title></head><body><p>Derivative from retained visible checkout source; not an original screenshot.</p><p>' + escapeHtml(facts.product) + '; quantity: ' + facts.quantity + '; <a href="' + raw.productUrl + '">' + raw.productUrl + '</a></p><table>' + row('cart-subtotal', 'Subtotal', facts.subtotal) + row('cart-discount coupon-' + code, 'Coupon: ' + code, facts.discount, true) + row('woocommerce-shipping-totals', 'Shipping', facts.shipping) + row('fee', raw.payment_method === 'Interac e-Transfer' ? 'Interac e-Transfer discount' : 'Currency fee discount', facts.currency_fee_discount, true) + row('order-total', 'Total', facts.total) + '</table>' + (facts.charge_usd !== null ? '<p>Displayed card charge USD $' + facts.charge_usd + '</p>' : '') + '</body></html>\n';
}
/** Converts authentic retained capture only. Does not infer unknown amounts/safety/provenance. */
export function prepareRunnerCapture(capturePath, output, profile) {
  const { raw, facts, root, observed } = captureIntegrity(capturePath, profile);
  const out = path.resolve(output), privateRoot = path.join(out, 'private-capture');
  requireThat(!out.split(path.sep).some(x => ['public', '.pages-deploy', 'owner-records'].includes(x)), 'private_output_required');
  fs.mkdirSync(privateRoot, { recursive: true });
  for (const source of [raw.evidence, raw.sourceHtml, raw.structuredObservation, ...(raw.productSourceHtml ? [raw.productSourceHtml] : [])]) fs.copyFileSync(path.join(root, source.path), path.join(privateRoot, source.path));
  fs.copyFileSync(capturePath, path.join(privateRoot, 'runner-receipt.json'));
  const publicRoot = path.join(out, 'candidate'); fs.mkdirSync(publicRoot, { recursive: true });
  fs.copyFileSync(path.join(root, raw.evidence.path), path.join(publicRoot, raw.evidence.path));
  const excerpt = excerptFor(raw, facts), excerptPath = profile + '-checkout-summary-excerpt.html';
  fs.writeFileSync(path.join(publicRoot, excerptPath), excerpt);
  const p = { schemaVersion: 2, profile, site: raw.code, code: raw.code, status: localFixture(raw)?'isolated_fixture_observation':'successful_merchant_observation', run_type: 'automated', browser_route: routeFor(raw),
    merchant_url: raw.checkoutUrl, event_key: eventFor(raw,profile,captureDateKey(raw.observedAt),observed), evidence_date: captureDateKey(raw.observedAt), evidence_timezone: 'America/Vancouver', observed_at: raw.observedAt,
    previous_record_reference: raw.previous_record_reference ?? null, ...facts, product_url: raw.productUrl, currency: 'CAD', bitcoin_adjustment: '0.00', tax: null, tax_scope: 'no separate tax line displayed; no address entered',
    scope: raw.scope, payment_method: raw.payment_method, gateway: raw.gateway, payment_method_selected: raw.payment_method_selected, payment_method_changed: raw.payment_method_changed, code_application: raw.code_application, form_value_audit: raw.form_value_audit,
    original_screenshot: { path: raw.evidence.path, sha256: raw.evidence.sha256, capture_timestamp_ms: observed.getTime(), transformed: false },
    source_excerpt: { path: excerptPath, sha256: digest(excerpt), derivative: true, original_html_retained_privately: true, original_html_sha256: raw.sourceHtml.sha256, original_html_capture_timestamp_ms: Date.parse(raw.sourceHtml.capturedAt) },
    private_capture_receipt: { path: 'runner-receipt.json', sha256: digest(fs.readFileSync(capturePath)) }, provenance: raw.provenance,
    timestamp_precision: 'milliseconds', timestamp_uncertainty: 'Exact original browser capture timestamp retained privately; not visibly embedded in screenshot.', ...(raw.fixture ? { fixture: raw.fixture } : {}) };
  const packagePath = path.join(publicRoot, 'checkout-package.json'); fs.writeFileSync(packagePath, JSON.stringify(p, null, 2) + '\n');
  return { packagePath, privateRoot };
}
/** Current validator dispatches here only for schema two. Owner acceptance stays separate. */
export function validateCheckoutPackageV2(packagePath, profile) {
  const cfg = CONFIG[profile]; requireThat(cfg, 'unknown_site_profile');
  const absolute = path.resolve(packagePath), dir = path.dirname(absolute), bytes = fs.readFileSync(absolute), p = JSON.parse(bytes);
  requireThat(p.schemaVersion === 2 && p.profile === profile && p.site === cfg.code && p.code === cfg.code, 'site_or_code_identity');
  requireThat(p.status === (localFixture(p)?'isolated_fixture_observation':'successful_merchant_observation') && p.run_type === 'automated' && p.browser_route === routeFor(p), 'GitHub_checkout_provenance_required');
  requireThat(p.merchant_url === (localFixture(p)?rehearsalOrigin(p):'https://growthguys.com')+'/checkout/' && p.currency === 'CAD' && Number.isSafeInteger(p.quantity) && p.quantity >= 1, 'merchant_currency_or_quantity');
  const observed = exactDate(p.observed_at);
  requireThat(p.evidence_timezone === 'America/Vancouver' && captureDateKey(p.observed_at) === p.evidence_date, 'Vancouver_evidence_date');
  requireThat(p.event_key === eventFor(p,profile,p.evidence_date,observed), 'event_identity');
  const privateRoot = process.env.PRIVATE_CAPTURE_ROOT;
  requireThat(privateRoot && path.isAbsolute(privateRoot) && !privateRoot.split(path.sep).includes('public'), 'private_capture_root_required');
  const receiptBytes = readSource(path.resolve(privateRoot), p.private_capture_receipt, 'private_capture_receipt');
  const original = captureIntegrity(path.join(path.resolve(privateRoot), p.private_capture_receipt.path), profile);
  const { raw, facts } = original;
  requireThat(raw.observedAt === p.observed_at && canonical(raw.provenance) === canonical(p.provenance) && canonical(raw.scope) === canonical(p.scope) && canonical(raw.form_value_audit) === canonical(p.form_value_audit) && canonical(raw.code_application) === canonical(p.code_application), 'raw_capture_provenance_safety_binding');
  for (const key of [...Object.keys(facts), 'payment_method', 'gateway', 'payment_method_selected', 'payment_method_changed']) requireThat(p[key] === (Object.hasOwn(facts, key) ? facts[key] : raw[key]), 'raw_visible_source_mismatch:' + key);
  requireThat(p.product_url === raw.productUrl && p.bitcoin_adjustment === '0.00' && p.tax === null && p.tax_scope === 'no separate tax line displayed; no address entered', 'no_invented_adjustment_or_tax');
  const screenshot = readSource(dir, p.original_screenshot, 'original_screenshot'); originalImage(screenshot);
  requireThat(p.original_screenshot.sha256 === raw.evidence.sha256 && p.original_screenshot.transformed === false && p.original_screenshot.capture_timestamp_ms === observed.getTime(), 'original_screenshot_exact_capture');
  const excerpt = readSource(dir, p.source_excerpt, 'source_excerpt').toString('utf8');
  requireThat(excerpt === excerptFor(raw, facts), 'exact_privacy_safe_visible_source_excerpt_required');
  requireThat(p.source_excerpt.derivative === true && p.source_excerpt.original_html_retained_privately === true && p.source_excerpt.original_html_sha256 === raw.sourceHtml.sha256 && p.source_excerpt.original_html_capture_timestamp_ms === Date.parse(raw.sourceHtml.capturedAt), 'private_original_HTML_binding_required');
  requireThat(digest(receiptBytes) === p.private_capture_receipt.sha256, 'private_receipt_digest');
  const previous = JSON.parse(fs.readFileSync('public/api/current-record.json'));
  requireThat(previous.code === cfg.code, 'previous_authoritative_site_record_mismatch');
  const alreadyCurrent = previous.evidence_event_key === p.event_key;
  if (alreadyCurrent) {
    requireThat(previous.run_type === 'automated' && previous.observed_at === p.observed_at && previous.evidence_sha256 === p.original_screenshot.sha256 && previous.product_name === p.product && previous.product_url === p.product_url && previous.quantity === p.quantity && previous.subtotal_cad === p.subtotal && previous.discount_cad === p.discount && previous.shipping_cad === p.shipping && previous.currency_fee_discount_cad === p.currency_fee_discount && previous.total_cad === p.total && previous.charge_usd === p.charge_usd && ['owner_accepted', 'published'].includes(previous.publication_phase), 'already_current_evidence_mismatch');
  } else requireThat(typeof previous.record_reference === 'string' && previous.record_reference.length > 0 && observed > new Date(previous.observed_at), 'new_observation_must_follow_authoritative_current_record');
  return { status: localFixture(raw)?'validated_isolated_fixture_candidate':alreadyCurrent ? 'validated_existing_checkout_record' : 'validated_checkout_candidate', profile, code: cfg.code, event_key: p.event_key, observed_at: p.observed_at, authoritative_previous_record_reference: previous.record_reference, supplied_previous_record_reference: p.previous_record_reference ?? null, lineage_reconciled: !alreadyCurrent && p.previous_record_reference !== previous.record_reference, package_sha256: digest(bytes), screenshot_sha256: p.original_screenshot.sha256, subtotal: p.subtotal, discount: p.discount, shipping: p.shipping, currency_fee_discount: p.currency_fee_discount, total: p.total, schemaVersion: 2, original_html_sha256: raw.sourceHtml.sha256, private_capture_receipt_sha256: p.private_capture_receipt.sha256, owner_accepted: false, publication_authorized: false, validated_at: new Date().toISOString() };
}
