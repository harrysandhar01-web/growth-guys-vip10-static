import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { validateCheckoutPackage } from './validate-checkout-evidence.mjs';
import { readManualCheckout } from './read-manual-checkout.mjs';
import { verifyAutomatedSource } from './verify-automated-source.mjs';

const configs = { vip10: { code: 'VIP10', domain: 'growthguysvip10.ca', route: 'vip10' }, growth10: { code: 'GROWTH10', domain: 'growthguysgrowth10.ca', route: 'growth10' } };
const profile = process.env.SITE_PROFILE, cfg = configs[profile];
if (!cfg) throw new Error('unknown_site_profile');
const previewIndex = process.argv.indexOf('--preview');
const preview = previewIndex !== -1;
const sourceRoot = process.cwd();
let root = sourceRoot;
let automatedSource = null;
if (preview) {
  root = path.resolve(process.argv[previewIndex + 1] || '');
  if (root === sourceRoot || root.startsWith(path.join(sourceRoot, 'public'))) throw new Error('preview_must_use_separate_private_directory');
} else {
  if (process.env.AUTOMATED_CHECKOUT_SOURCE === 'true') {
    automatedSource = verifyAutomatedSource();
  } else {
    if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_ACTOR !== 'harrysandhar01-web' || process.env.OWNER_CONFIRMED !== 'true' || !/^\d+$/.test(process.env.GITHUB_RUN_ID || '')) throw new Error('real_GitHub_owner_confirmation_required');
    if (!String(process.env.OWNER_REASON || '').trim()) throw new Error('owner_reason_required');
  }
}
const packageInput = process.env.EVIDENCE_PACKAGE;
const previous = JSON.parse(fs.readFileSync('public/api/current-record.json', 'utf8'));
const manual = packageInput?.startsWith('operations/manual-checkout/');
const validation = manual ? null : validateCheckoutPackage(packageInput, profile);
const candidate = manual
  ? readManualCheckout(packageInput, cfg.code, previous)
  : JSON.parse(fs.readFileSync(packageInput, 'utf8'));
const syncAliases = () => execFileSync('node', [path.join(root, 'scripts', 'sync-api-aliases.mjs'), path.join(root, 'public')], { cwd: root, stdio: 'inherit' });
if (candidate.reused === true || validation?.status === 'validated_existing_checkout_record') {
  if (preview) throw new Error('already_current_record_needs_no_preview');
  syncAliases();
  execFileSync('python3', [path.join(root, 'scripts/project-existing-current-record.py')], { cwd: root, stdio: 'inherit' });
  if (profile === 'vip10') execFileSync('python3', [path.join(root, 'scripts/repair-static-root-runtime.py'), path.join(root, 'public')], { cwd: root, stdio: 'inherit' });
  const checks = ['validate-current-record-projection.mjs', profile === 'vip10' ? 'validate-current-facing-projection.mjs' : 'validate-customer-facing-site.mjs', 'validate-canonical-snapshot.mjs'];
  for (const check of checks) execFileSync('node', [path.join(sourceRoot, 'scripts', check), 'public'], { cwd: sourceRoot, stdio: 'inherit' });
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'record_reference=' + previous.record_reference + '\nreused=true\n');
  console.log(JSON.stringify({status:'existing_accepted_record_reused', profile, record_reference:previous.record_reference, observed_at:previous.observed_at}));
  process.exit(0);
}
const now = new Date().toISOString();
const runId = preview ? '0' : process.env.GITHUB_RUN_ID;
const id = `${profile}-checkout-${candidate.observed_at.replace(/[-:TZ.]/g, '').slice(0,14)}-${runId}`;
const recordUrl = `/owner-records/${id}/`;
const candidateFolder = manual ? 'evidence/' + id : path.relative(path.resolve('public'), path.dirname(path.resolve(packageInput)));
if (candidateFolder.startsWith('..') || path.isAbsolute(candidateFolder) || !/^evidence\/[a-zA-Z0-9_.\/-]+$/.test(candidateFolder)) throw new Error('candidate_must_be_same_site_evidence');
const evidenceUrl = '/' + candidateFolder + '/' + candidate.original_screenshot.path;
const excerptUrl = manual ? null : '/' + candidateFolder + '/' + candidate.source_excerpt.path;
// Accepted checkout packages are automated even when they arrive through the
// evidence/ package lane rather than operations/manual-checkout/. Keeping this
// distinction aligned with the package contract ensures VIP10's code-only
// confirmation advances with the accepted checkout observation.
const explicitAutomated = candidate.run_type === 'automated';
const independent = (!manual && candidate.schemaVersion === 2) || explicitAutomated;
const publicUtc = profile === 'vip10' && explicitAutomated && candidate.public_date_convention === 'UTC';
const publicVerificationDate = publicUtc
  ? candidate.public_verification_date
  : candidate.verification_date || candidate.evidence_date || candidate.observed_at.slice(0, 10);
const record = {
  version: '1.1', status: publicUtc ? 'Verified at Checkout' : 'Verified at checkout', code: cfg.code,
  record_reference: id, record_url: recordUrl,
  canonical_url: `https://${cfg.domain}/${cfg.route}/#current-record`,
  observed_at: candidate.observed_at, observed_timezone: publicUtc ? 'UTC' : independent ? 'America/Vancouver' : 'America/Toronto',
  observed_time_precision: manual && !explicitAutomated ? 'minute' : 'milliseconds', timestamp_precision: manual && !explicitAutomated ? 'minute' : 'milliseconds',
  ...(publicUtc ? {} : { timestamp_uncertainty: candidate.timestamp_uncertainty }),
  ...(publicUtc ? { public_date_convention: 'UTC', public_verification_date: publicVerificationDate } : explicitAutomated ? { time_source: candidate.time_source } : {}),
  published_at: now, method: manual || independent ? 'Verified at checkout' : 'Automated laptop checkout verification',
  run_type: explicitAutomated ? 'automated' : manual ? 'checkout' : 'automated', ...(publicUtc ? {} : { browser_route: candidate.browser_route }), observation_type: 'checkout',
  scope: 'The discount was verified on the merchant checkout screen.',
  product: candidate.product, product_name: candidate.product, product_url: candidate.product_url,
  quantity: candidate.quantity ?? 1, currency: 'CAD', cart_subtotal: candidate.subtotal, subtotal_cad: candidate.subtotal,
  discount_amount: candidate.discount, discount_cad: candidate.discount, discount_percent: 10,
  shipping_cad: candidate.shipping, currency_fee_discount_cad: candidate.currency_fee_discount,
  bitcoin_adjustment_cad: manual ? candidate.bitcoin_adjustment : '0.00', observed_total: candidate.total, total_cad: candidate.total,
  ...(manual ? { estimated_total: candidate.estimated_total, payment_adjustment_label: candidate.payment_adjustment_label || (candidate.payment_method === 'Interac e-Transfer' ? 'Interac e-Transfer discount' : null) } : {}),
  ...(candidate.displayed_card_amount_usd != null ? {displayed_card_amount_usd:candidate.displayed_card_amount_usd, card_amount_is_display_only:true} : {}),
  charge_usd: candidate.charge_usd, tax_cad: null, tax_scope: candidate.tax_scope,
  payment_method_selected: manual ? Boolean(candidate.payment_method) : true, payment_method_changed: candidate.payment_method_changed,
  payment_method: candidate.payment_method, payment_details_entered: manual ? null : false, order_submitted: manual ? null : false,
  evidence_url: evidenceUrl, source_excerpt_url: excerptUrl, evidence_sha256: candidate.original_screenshot.sha256,
  evidence_event_key: candidate.event_key, source_record_reference: manual ? null : previous.record_reference,
  ...(publicUtc ? {} : { source_task: candidate.source_task }),
  // The checkout subtotal is aggregate evidence, never an observed unit price.
  line_items: [{ name: candidate.product, quantity: candidate.quantity ?? 1 }],
  publication_phase: preview ? 'local_validation_only' : 'published',
};
const observed = new Date(record.observed_at);
// B.C. remains UTC−07 after March 8, 2026; do not depend on stale hosted ICU data.
const permanentVancouver = !publicUtc && independent && observed >= new Date('2026-03-08T10:00:00.000Z');
const displayObserved = permanentVancouver ? new Date(observed.getTime() - 7 * 3600000) : observed;
const displayZone = permanentVancouver ? 'UTC' : record.observed_timezone;
const date = new Intl.DateTimeFormat('en-US', { timeZone: displayZone, month: 'long', day: 'numeric', year: 'numeric' }).format(displayObserved);
const time = (manual && !explicitAutomated ? 'Approximately ' : '') + new Intl.DateTimeFormat('en-US', { timeZone: displayZone, month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', ...(manual && !explicitAutomated ? {} : { second: '2-digit' }), ...(permanentVancouver ? {} : { timeZoneName: 'short' }) }).format(displayObserved) + (permanentVancouver ? ' Vancouver (UTC−07:00)' : '');
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const offerText = `${cfg.code} applied a 10% code discount: CAD $${record.discount_cad} off the CAD $${record.subtotal_cad} ${record.product_name}.`;
const interac = record.payment_method === 'Interac e-Transfer';
  const amounts = [
  record.shipping_cad !== null ? 'CAD $' + record.shipping_cad + ' shipping' : null,
  record.currency_fee_discount_cad !== null ? 'a separate CAD $' + record.currency_fee_discount_cad + ' ' + (record.payment_adjustment_label || (interac ? 'Interac e-Transfer discount' : 'payment discount')) : null,
  manual && record.bitcoin_adjustment_cad !== null ? 'a separate CAD $' + record.bitcoin_adjustment_cad + ' Bitcoin discount' : null,
].filter(Boolean);
const manualTotal = 'The merchant displayed ' + (record.estimated_total ? 'an estimated total of ' : 'a total of ') +
  'CAD $' + record.total_cad + (amounts.length ? ', including ' + amounts.join(' and ') : '') + '.';
const totalText = manual ? manualTotal : interac
    ? `The merchant displayed CAD $${record.total_cad} including CAD $${record.shipping_cad} shipping and a separate CAD $${record.currency_fee_discount_cad} Interac e-Transfer discount.`
    : `The merchant displayed CAD $${record.total_cad} including CAD $${record.shipping_cad} shipping and a separate CAD $${record.currency_fee_discount_cad} currency-fee discount. The selected card option displayed USD $${record.charge_usd}.`;
  const paymentSummary = interac
    ? 'Interac e-Transfer was selected.'
    : `Credit or Visa Debit was selected. The displayed charge was USD $${record.charge_usd}.`;
  const chargeDefinition = interac ? '' : `<dt>Displayed card charge</dt><dd>USD $${record.charge_usd}</dd>`;
  const badge = `<section class="current-record-refresh" id="current-record" aria-label="Current verified ${cfg.code} offer" style="margin:${profile === 'growth10' ? '88px' : '12px'} auto 12px;padding:16px;max-width:1200px;background:#f0f8ed;color:#16391c;border:2px solid #248044;font:16px/1.5 Arial,sans-serif"><h2 style="margin:0">${cfg.code}: 10% code savings verified at checkout</h2><p><strong>Verified ${esc(date)}</strong> · ${esc(offerText)}</p><p>${esc(totalText)}</p><p><a href="${recordUrl}">See the verified record and original evidence</a>. Verified on the merchant checkout screen. Customer shipping and tax conditions may vary.</p></section>`;
const recordTitle = `${cfg.code} checkout verification — ${date} — ${record.product_name}`;
  const summary = manual ? `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(recordTitle)}</title><link rel="canonical" href="https://${cfg.domain}${recordUrl}"></head><body><p><a href="/">Home</a></p><h1>${cfg.code} — Verified at checkout</h1><p>Observed <time datetime="${record.observed_at}">${esc(time)}</time>.</p><p>${esc(offerText)} ${esc(totalText)}</p><p><a href="${evidenceUrl}">View checkout evidence</a></p><img src="${evidenceUrl}" alt="${cfg.code} checkout evidence" style="max-width:100%;height:auto"></body></html>\n` : `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(recordTitle)}</title><meta name="description" content="${esc(cfg.code + ': CAD $' + record.discount_cad + ' code discount verified on ' + date + '. See the item, checkout totals and original evidence.')}"/><link rel="canonical" href="https://${cfg.domain}${recordUrl}"></head><body style="font:18px/1.6 Arial,sans-serif;max-width:820px;margin:auto;padding:20px"><p><a href="/">Home</a></p><h1>${cfg.code}: ${independent ? 'Verified at checkout' : 'verified 10% code discount'}</h1><p><strong>Observed:</strong> <time datetime="${record.observed_at}">${esc(time)}</time></p><p>${esc(offerText)}</p><dl><dt>Product subtotal</dt><dd>CAD $${record.subtotal_cad}</dd><dt>${cfg.code} code discount</dt><dd>CAD $${record.discount_cad}</dd><dt>Displayed shipping</dt><dd>CAD $${record.shipping_cad}</dd><dt>Separate currency-fee discount</dt><dd>CAD $${record.currency_fee_discount_cad}</dd><dt>Final displayed total</dt><dd>CAD $${record.total_cad}</dd>${chargeDefinition}</dl><p><a href="${esc(record.product_url)}">View the merchant product</a> · <a href="${evidenceUrl}">Original checkout screenshot</a> · <a href="${excerptUrl}">Privacy-safe checkout summary excerpt</a></p><img src="${evidenceUrl}" alt="Original ${cfg.code} checkout screenshot showing the applied coupon, item price, discount and final total" style="width:100%;height:auto"/><p>Checkout verification. ${paymentSummary} No separate tax line was displayed; other customer checkout totals may vary.</p><p>The exact browser capture time is retained as ${record.observed_at}; it is not visibly embedded in the screenshot. Products are for research use only, not human consumption.</p></body></html>\n`;
const read = relative => fs.readFileSync(path.join(sourceRoot, 'public', relative), 'utf8');
const out = new Map();
const put = (file, value) => out.set(file, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value, null, 2) + '\n');
const state = { latest: id, profile, code: cfg.code, observedAt: record.observed_at, submittedAt: now, mode: 'new', previousReference: previous.record_reference, evidenceEventKey: candidate.event_key, publicationPhase: record.publication_phase };
const audit = { schemaVersion: 2, profile, code: cfg.code, mode: 'new', observationType: 'checkout', runType: record.run_type, browserRoute: candidate.browser_route, recordReference: id, sourceRecordReference: previous.record_reference, observedAt: record.observed_at, originalEvidence: evidenceUrl, originalEvidenceSha256: record.evidence_sha256, sourceHtmlSha256: candidate.source_excerpt?.original_html_sha256, validation, owner: preview ? null : process.env.GITHUB_ACTOR, ownerConfirmed: !preview, reason: preview ? 'Local validation preview; not owner acceptance or publication.' : process.env.OWNER_REASON, publishedByRun: preview ? null : runId, submittedAt: now, publicationPhase: record.publication_phase };
if (automatedSource) { audit.automatedSource = automatedSource; audit.owner = automatedSource.owner; audit.reason = 'Exact authenticated owner acceptance source and artifact independently verified.'; }
// Genuine final checkout refreshes the code-only date, never a personal owner attestation.
// Exact capture time remains in commercial facts; date was independently validated at intake.
// Manual owner evidence is a genuine checkout observation too, so it must refresh
// the same date-only confirmation or Pages sanitization will reject the new record
// as older than the stale confirmation marker.
if (profile === 'vip10' && (explicitAutomated || manual)) {
  if (candidate.estimated_total === true) throw new Error('checkout_confirmation_requires_final_total');
  const confirmation = { code: cfg.code, verification_date: publicVerificationDate, status: 'Verified at Checkout' };
  record.checkout_confirmation = confirmation;
  put('api/checkout-confirmation.json', confirmation);
  // Project current metadata without rewriting evergreen SEO or historical records.
  if (fs.existsSync(path.join(sourceRoot, 'public/llms.txt'))) {
    let llms = read('llms.txt');
    llms = llms.replace(/## Latest cart observation\n([\s\S]*?)(?=\n## |$)/, (_section, text) =>
      '## Historical cart observation\n' + text.replace(/ This cart observation is newer than[^\n]*/g, '').trim() + '\n');
    llms = llms.replace(/## Latest verified checkout\n[\s\S]*?(?=\n## |$)/g, '');
    const payment = record.currency_fee_discount_cad != null ? `, ${record.payment_adjustment_label || 'payment discount'} CAD ${record.currency_fee_discount_cad}` : record.bitcoin_adjustment_cad != null ? `, Bitcoin discount CAD ${record.bitcoin_adjustment_cad}` : '';
    const latest = `## Latest verified checkout\nVIP10 was Verified at Checkout on ${confirmation.verification_date}${publicUtc ? ' (UTC)' : ''}. ${record.product_name}, quantity ${record.quantity}; subtotal CAD ${record.subtotal_cad}, VIP10 coupon CAD ${record.discount_cad}, shipping CAD ${record.shipping_cad}${payment}, final total CAD ${record.total_cad}. Read: https://${cfg.domain}${recordUrl}.\n\n`;
    llms = llms.replace(/^(# [^\n]*\n\n)/, '$1' + latest);
    put('llms.txt', llms);
  }

  for (const relative of ['api/verification-history.json']) {
    if (fs.existsSync(path.join(sourceRoot, 'public', relative))) {
      const value = JSON.parse(read(relative)); value.checkout_confirmation = confirmation; put(relative, value);
    }
  }
}
for (const alias of ['api/current-record.json', 'api/current-record', 'owner-records/current.json']) put(alias, record);
put(`owner-records/${id}/record.json`, record);
if (manual) put(evidenceUrl.slice(1), candidate.original_screenshot.bytes);
else put(`owner-records/${id}/audit.json`, audit); put(`owner-records/${id}/index.html`, summary);
put('owner-publication-state.json', state);
const feed = JSON.parse(read('verification-feed.json'));
if (profile === 'vip10') {
  if (!Array.isArray(feed.records)) throw new Error('VIP10_feed_contract');
  feed.records.push({ recordReference: id, recordUrl, checkedAt: record.observed_at, status: preview ? 'local_validation_only' : 'accepted', recordType: manual || independent ? 'Verified at checkout' : 'Automated checkout verification', productName: record.product_name, currency: 'CAD', code: cfg.code, cartSubtotal: record.subtotal_cad, discountAmount: record.discount_cad, displayedTotal: record.total_cad, shipping: record.shipping_cad, currencyFeeDiscount: record.currency_fee_discount_cad, paymentAdjustmentLabel: record.payment_adjustment_label || (record.payment_method === 'Interac e-Transfer' ? 'Interac e-Transfer discount' : null), bitcoinAdjustment: record.bitcoin_adjustment_cad ?? null, paymentMethod: record.payment_method || null, ...(explicitAutomated ? { quantity: record.quantity } : {}), evidenceUrl });
} else {
  if (!Array.isArray(feed.items)) throw new Error('GROWTH10_feed_contract');
  feed.items.unshift({ id, url: `https://${cfg.domain}${recordUrl}`, title: `${cfg.code}: 10% code discount verified ${date}`, date_published: record.observed_at, date_modified: now, content_text: offerText + ' ' + totalText + (manual ? ' Checked before payment.' : ' Confirmed before payment; no order submitted.'), attachments: [{ url: `https://${cfg.domain}${evidenceUrl}`, title: 'Original checkout evidence' }] });
}
if (profile === 'vip10' && explicitAutomated) feed.checkout_confirmation = record.checkout_confirmation;
put('verification-feed.json', feed); put('api/verification-feed.json', feed);
const item = `<item><guid>https://${cfg.domain}${recordUrl}</guid><title>${esc(cfg.code + ': 10% code discount verified ' + date)}</title><link>https://${cfg.domain}${recordUrl}</link><pubDate>${observed.toUTCString()}</pubDate><description>${esc(offerText + ' ' + totalText)}</description></item>`;
put('feed.xml', read('feed.xml').replace('<channel>', '<channel>' + item).replace(/<lastBuildDate>[^<]*<\/lastBuildDate>/, '<lastBuildDate>' + new Date(now).toUTCString() + '</lastBuildDate>'));
const pages = profile === 'vip10' ? ['index.html','vip10/index.html','growth-guys-discount-code/index.html','does-vip10-work/index.html','verification-archive/index.html','verification-history/index.html','how-we-verify/index.html'] : ['index.html','growth10/index.html','discount-codes/index.html','verification-archive/index.html','verification-history/index.html','how-we-verify/index.html','growth10-offer-status-and-checkout-help/index.html','guides/growth-guys-growth10-promo-code-savings/index.html'];
for (const file of pages) {
  if (!fs.existsSync(path.join(sourceRoot, 'public', file))) continue;
  let html = read(file).replace(/<!-- OWNER_RECORD_START -->[\s\S]*?<!-- OWNER_RECORD_END -->/g, '');
  if (!/<body(?:\s[^>]*)?>/i.test(html)) throw new Error('missing_body:' + file);
  html = html.replace(/(<body(?:\s[^>]*)?>)/i, (_match, opening) => opening + badge);
  put(file, html);
}
let sitemap = read('sitemap.xml');
if (!sitemap.includes('</urlset>')) throw new Error('invalid_sitemap');
const currentUrls = new Set(pages.map(f => `https://${cfg.domain}/` + f.replace(/index\.html$/, '')));
sitemap = sitemap.replace(/<url\b[^>]*>[\s\S]*?<\/url>/g, block => {
  const loc = block.match(/<loc>([^<]+)<\/loc>/)?.[1];
  if (!currentUrls.has(loc)) return block;
  return /<lastmod>/.test(block) ? block.replace(/<lastmod>[^<]*<\/lastmod>/, `<lastmod>${now}</lastmod>`) : block.replace('</url>', `<lastmod>${now}</lastmod></url>`);
});
const publishedSitemap = sitemap.replace('</urlset>', `<url><loc>https://${cfg.domain}${recordUrl}</loc><lastmod>${now}</lastmod></url></urlset>`);
put('sitemap.xml', publishedSitemap);
const map = JSON.parse(read('static-route-map.json')); map[recordUrl] = `${recordUrl}index.html`; put('static-route-map.json', map);
const manifest = JSON.parse(read('deployment-manifest.json'));
manifest.canonicalSnapshot.publicRouteCount = (publishedSitemap.match(/<loc>/g) ?? []).length; manifest.eventKey = id; manifest.recordPublishedAt = now; manifest.generatedAt = now; manifest.ownerControlled = !preview;
if (manifest.staticRoutes) manifest.staticRoutes[recordUrl] = `${recordUrl}index.html`;
put('deployment-manifest.json', manifest);
if (preview) {
  fs.mkdirSync(root, { recursive: true });
  fs.cpSync(path.join(sourceRoot, 'public'), path.join(root, 'public'), { recursive: true });
  fs.cpSync(path.join(sourceRoot, 'scripts'), path.join(root, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'LOCAL_VALIDATION_ONLY.json'), JSON.stringify({ phase: 'local-validation-only', ownerAccepted: false, published: false, sourceEvidenceEvent: candidate.event_key }, null, 2) + '\n');
}
for (const [relative, content] of out) {
  const file = path.join(root, 'public', relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content);
}
syncAliases();
execFileSync('python3', [path.join(root, 'scripts/project-existing-current-record.py')], { cwd: root, stdio: 'inherit' });
if (profile === 'vip10') execFileSync('python3', [path.join(root, 'scripts/repair-static-root-runtime.py'), path.join(root, 'public')], { cwd: root, stdio: 'inherit' });
if (profile === 'vip10' && explicitAutomated) {
  const variantsPath = path.join(root, 'public/api/variants/index.html');
  const variants = JSON.parse(fs.readFileSync(variantsPath, 'utf8'));
  variants.checkout_confirmation = record.checkout_confirmation;
  fs.writeFileSync(variantsPath, JSON.stringify(variants, null, 2) + '\n');
  execFileSync('python3', ['-B', path.join(root, 'scripts/project-existing-current-record.py'), '--public-dir', path.join(root, 'public'), '--checkout-confirmation-dir', path.join(root, 'public')], { cwd: root, stdio: 'inherit' });
  execFileSync('python3', ['-B', path.join(root, 'scripts/project-existing-current-record.py'), '--public-dir', path.join(root, 'public'), '--validate-public-confirmation'], { cwd: root, stdio: 'inherit' });
}
const checks = ['validate-current-record-projection.mjs', profile === 'vip10' ? 'validate-current-facing-projection.mjs' : 'validate-customer-facing-site.mjs', 'validate-canonical-snapshot.mjs'];
for (const check of checks) execFileSync('node', [path.join(root, 'scripts', check), 'public'], { cwd: root, stdio: 'inherit' });
if (!preview && process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'record_reference=' + id + '\n');
console.log(JSON.stringify({ status: preview ? 'local_preview_validated_not_accepted' : 'owner_checkout_record_staged', profile, record_reference: id, observed_at: record.observed_at, total_cad: record.total_cad, output: root }));
