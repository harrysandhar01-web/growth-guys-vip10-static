import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const requestPath = /^operations\/manual-checkout\/[A-Za-z0-9_-]+\/observation\.json$/;
const imageName = /^[A-Za-z0-9_-]+\.(?:png|jpe?g|webp)$/i;
const checkoutMinute = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})([+-]\d{2}:\d{2}|Z)$/;
const money = /^\d{1,9}\.\d{2}$/;
const toronto = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', dateStyle: 'short' });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function readRegularFile(filename) {
  if (!fs.lstatSync(filename).isFile() || fs.realpathSync(filename) !== path.resolve(filename)) {
    throw new Error('manual_evidence_must_be_a_regular_repository_file');
  }
  return fs.readFileSync(filename);
}

export function readManualCheckout(filename, code, previous, now = new Date()) {
  if (!requestPath.test(filename)) throw new Error('invalid_manual_checkout_request_path');
  const request = JSON.parse(readRegularFile(filename));
  if (request.code !== code || previous.code !== code) throw new Error('manual_evidence_site_mismatch');
  if (request.checkout_code_applied !== true || request.public_safe_image !== true) {
    throw new Error('manual_checkout_requires_reviewed_checkout_evidence_safe_for_publication');
  }

  const minute = checkoutMinute.exec(request.notification_minute || '');
  if (!minute) throw new Error('use_notification_minute_with_timezone_offset');
  const observed = new Date(minute[1] + ':00' + minute[2]);
  const normalized = new Date(minute[1] + ':00Z');
  if (!Number.isFinite(observed.getTime()) || normalized.toISOString().slice(0, 16) !== minute[1] || observed > now) {
    throw new Error('invalid_manual_notification_minute');
  }

  if (!imageName.test(request.image || '')) throw new Error('choose_one_retained_checkout_image');
  const image = readRegularFile(path.join(path.dirname(filename), request.image));
  const isPng = image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const isJpeg = image.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
  const isWebp = image.subarray(0, 4).toString() === 'RIFF' && image.subarray(8, 12).toString() === 'WEBP';
  const extension = path.extname(request.image).toLowerCase();
  if (image.length > 10 * 1024 * 1024 || !(extension === '.png' ? isPng : extension === '.webp' ? isWebp : isJpeg)) {
    throw new Error('invalid_manual_checkout_image');
  }
  const evidenceHash = hash(image);
  if (request.source_image_sha256 !== undefined && request.source_image_sha256 !== evidenceHash) throw new Error('manual_original_image_hash_mismatch');
  const eventKey = 'manual-' + hash(code + ':' + evidenceHash);
  const reused = previous.evidence_event_key === eventKey;
  if (!reused && (observed <= new Date(previous.observed_at) || toronto.format(observed) === toronto.format(new Date(previous.observed_at)))) {
    throw new Error('manual_checkout_observation_must_advance_the_site_date');
  }

  if (typeof request.product !== 'string' || !request.product.trim() || /[\r\n<>]/.test(request.product) || request.product.length > 250 ||
      !Number.isSafeInteger(request.quantity) || request.quantity < 1) throw new Error('invalid_manual_checkout_product');
  for (const field of ['subtotal', 'discount', 'total']) {
    if (typeof request[field] !== 'string' || !money.test(request[field])) throw new Error('invalid_manual_checkout_' + field);
  }
  for (const field of ['shipping', 'payment_discount']) {
    if (request[field] != null && (typeof request[field] !== 'string' || !money.test(request[field]))) {
      throw new Error('invalid_manual_checkout_' + field);
    }
  }
  const cents = value => Math.round(Number(value) * 100);
  if (cents(request.subtotal) <= 0 || cents(request.discount) <= 0 || cents(request.discount) !== Math.round(cents(request.subtotal) / 10)) {
    throw new Error('manual_checkout_code_discount_must_match_the_10_percent_offer');
  }
  if (request.payment_method != null && !['Interac e-Transfer', 'Bitcoin', 'Card'].includes(request.payment_method)) {
    throw new Error('invalid_manual_checkout_payment_method');
  }
  if (request.estimated_total !== undefined && typeof request.estimated_total !== 'boolean') throw new Error('invalid_total_label');
  if (reused) {
    const expected = {
      observed_at: observed.toISOString(), evidence_sha256: evidenceHash, observation_type: 'checkout',
      product_name: request.product.trim(), quantity: request.quantity, subtotal_cad: request.subtotal,
      discount_cad: request.discount, total_cad: request.total, shipping_cad: request.shipping ?? null,
      payment_method: request.payment_method ?? null, estimated_total: request.estimated_total === true,
      currency_fee_discount_cad: request.payment_method === 'Bitcoin' ? null : request.payment_discount ?? null,
      bitcoin_adjustment_cad: request.payment_method === 'Bitcoin' ? request.payment_discount ?? null : null,
    };
    for (const [field, value] of Object.entries(expected)) if (previous[field] !== value) throw new Error('manual_already_current_evidence_mismatch:' + field);
  }
  return {
    observed_at: observed.toISOString(),
    timestamp_uncertainty: 'Approximate to the minute, based on the phone notification for this checkout observation.',
    product: request.product.trim(), product_url: null, quantity: request.quantity,
    subtotal: request.subtotal, discount: request.discount, total: request.total,
    shipping: request.shipping ?? null, currency_fee_discount: request.payment_method === 'Bitcoin' ? null : request.payment_discount ?? null,
    bitcoin_adjustment: request.payment_method === 'Bitcoin' ? request.payment_discount ?? null : null,
    payment_method: request.payment_method ?? null, payment_method_changed: null,
    charge_usd: null, tax_scope: null, estimated_total: request.estimated_total === true,
    original_screenshot: { path: 'checkout' + extension, sha256: evidenceHash, bytes: image },
    event_key: eventKey, reused,
  };
}
