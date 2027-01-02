import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';

const money = value => typeof value === 'string' && /^\d{1,9}\.\d{2}$/.test(value);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

// Supplement only a full current checkout from its exact retained observation.
// Never borrow another product, infer an unknown amount, or rewrite the original.
export function currentCheckoutFacts(publicRoot, record) {
  if (!record?.observed_at || record.observation_type !== 'checkout') return {};
  const directory = path.join(path.dirname(path.resolve(publicRoot)), 'operations/manual-checkout');
  if (!fs.existsSync(directory)) return {};
  const matches = [];
  for (const entry of fs.readdirSync(directory, {withFileTypes:true})) {
    if (!entry.isDirectory()) continue;
    const file = path.join(directory, entry.name, 'observation.json');
    if (!fs.existsSync(file)) continue;
    const request = JSON.parse(fs.readFileSync(file));
    if (request.code !== record.code || request.observed_at !== record.observed_at ||
        request.source_image_sha256 !== record.evidence_sha256) continue;
    const image = path.join(directory, entry.name, request.image || '');
    if (!fs.statSync(image).isFile() || digest(fs.readFileSync(image)) !== record.evidence_sha256)
      throw Error('current_projection_original_evidence_mismatch');
    for (const [input, field] of Object.entries({product:'product_name',quantity:'quantity',subtotal:'subtotal_cad',discount:'discount_cad',shipping:'shipping_cad',total:'total_cad',payment_method:'payment_method'})) {
      if ((request[input] ?? null) !== (record[field] ?? null)) throw Error('current_projection_observation_conflict:' + field);
    }
    // Legacy observations may omit this private flag. Never derive it from the gateway.
    if (Object.hasOwn(request, 'payment_method_changed') &&
        (typeof request.payment_method_changed !== 'boolean' ||
         request.payment_method_changed !== record.payment_method_changed)) {
      throw Error('current_projection_observation_conflict:payment_method_changed');
    }
    const adjustment = request.payment_method === 'Bitcoin' ? 'bitcoin_adjustment_cad' : 'currency_fee_discount_cad';
    if ((request.payment_discount ?? null) !== (record[adjustment] ?? null)) throw Error('current_projection_observation_conflict:' + adjustment);
    const facts = {};
    if (request.product_url != null) {
      const url = new URL(request.product_url);
      if (url.origin !== 'https://growthguys.com' || !url.pathname.startsWith('/shop/') || url.username || url.password) throw Error('invalid_current_product_url');
      facts.product_url = request.product_url;
    }
    if (request.payment_adjustment_label != null) {
      if (typeof request.payment_adjustment_label !== 'string' || !request.payment_adjustment_label.trim() || /[<>\r\n]/.test(request.payment_adjustment_label)) throw Error('invalid_current_payment_adjustment_label');
      facts.payment_adjustment_label = request.payment_adjustment_label;
    }
    if (request.displayed_card_amount_usd != null) {
      if (!money(request.displayed_card_amount_usd) || request.card_amount_is_display_only !== true || request.payment_method !== 'Card') throw Error('invalid_current_displayed_card_amount');
      facts.displayed_card_amount_usd = request.displayed_card_amount_usd;
      facts.card_amount_is_display_only = true;
    }
    for (const [field, value] of Object.entries(facts)) {
      if (record[field] != null && record[field] !== value) throw Error('current_projection_known_field_conflict:' + field);
    }
    matches.push(facts);
  }
  if (matches.length > 1) throw Error('current_projection_observation_not_unique');
  return matches[0] || {};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(process.argv[2] || 'public');
  const record = JSON.parse(fs.readFileSync(path.join(root, 'api/current-record.json')));
  console.log(JSON.stringify({...record, ...currentCheckoutFacts(root, record)}));
}
