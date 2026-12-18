// Resolve retained owner cart submission only; no checkout promotion or merchant actions.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
export function resolveManualCartRequest(filename = 'operations/manual-cart-observation.json') {
  const request = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (request.site !== 'VIP10' || request.owner_confirmed !== true) throw new Error('cart_request_site_or_approval_mismatch');
  let source = request;
  if (request.source_observation) {
    if (!/^operations\/manual-relay\/cart-\d{8}\.json$/.test(request.source_observation)) throw new Error('invalid_retained_cart_source_path');
    source = JSON.parse(fs.readFileSync(request.source_observation, 'utf8'));
    if (source.site !== 'VIP10' || source.owner_confirmed !== true || source.observation_scope !== 'cart-only' || source.preserve_current_checkout_record !== true || source.observed_at !== null || source.timestamp_precision !== 'date' || source.submission_timestamp_is_not_capture_timestamp !== true) throw new Error('retained_cart_scope_or_original_precision_mismatch');
    if (request.original_sha256 !== source.original_sha256 || !/^[a-f0-9]{64}$/.test(source.original_sha256 || '') || !/^\/evidence\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp)$/.test(source.evidence_url || '')) throw new Error('retained_cart_original_identity_mismatch');
    const image = path.resolve('public', '.' + source.evidence_url);
    if (fs.realpathSync(image) !== image || !fs.lstatSync(image).isFile() || createHash('sha256').update(fs.readFileSync(image)).digest('hex') !== source.original_sha256) throw new Error('retained_cart_original_hash_mismatch');
    const id = 'vip10-cart-' + source.original_sha256.slice(0, 24);
    const existing = path.join('public/owner-records', id, 'record.json');
    if (fs.existsSync(existing)) {
      const record = JSON.parse(fs.readFileSync(existing));
      for (const [field, expected] of Object.entries({ code:'VIP10', observation_type:'cart', observed_on:source.customer_date, observed_at:null, observed_timezone:source.observation_timezone, timestamp_precision:'date', product_name:source.product, quantity:source.quantity, subtotal_cad:source.subtotal_cad, discount_cad:source.discount_cad, total_cad:source.estimated_total_cad, shipping_display:source.shipping_display, evidence_url:source.evidence_url, evidence_sha256:source.original_sha256 })) if (record[field] !== expected) throw new Error('retained_cart_record_mismatch:' + field);
    }
  }
  const fields = {
    OBSERVED_EASTERN: source.customer_date ?? source.observed_on_or_minute,
    OBSERVATION_TIMEZONE: source.observation_timezone || 'America/Vancouver',
    EVIDENCE_URL: source.evidence_url, PRODUCT_NAME: source.product,
    QUANTITY: source.quantity == null ? null : String(source.quantity),
    CART_SUBTOTAL: source.subtotal_cad ?? source.subtotal,
    DISCOUNT_AMOUNT: source.discount_cad ?? source.discount,
    DISPLAYED_TOTAL: source.estimated_total_cad ?? source.estimated_total,
    DISPLAYED_SHIPPING: source.shipping_display,
    PAYMENT_ADJUSTMENT: source.payment_adjustment, PAYMENT_ADJUSTMENT_LABEL: source.payment_adjustment_label,
  };
  for (const [name, value] of Object.entries(fields)) if (value != null && (typeof value !== 'string' || /[\r\n]/.test(value))) throw new Error('invalid_cart_request_' + name);
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null));
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const fields = resolveManualCartRequest();
  if (process.env.GITHUB_ENV) for (const [name, value] of Object.entries(fields)) fs.appendFileSync(process.env.GITHUB_ENV, 'CART_' + name + '=' + value + '\n');
  console.log(JSON.stringify({ status:'retained_cart_request_resolved', observation_scope:'cart-only', fields }));
}
