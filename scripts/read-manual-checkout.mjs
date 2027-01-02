import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const requestPath = /^operations\/manual-checkout\/[A-Za-z0-9_-]+\/observation\.json$/;
const imageName = /^[A-Za-z0-9_-]+\.(?:png|jpe?g|webp)$/i;
const checkoutMinute = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})([+-]\d{2}:\d{2}|Z)$/;
const money = /^\d{1,9}\.\d{2}$/;
const zone = 'America/Toronto';
const toronto = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year:'numeric', month:'2-digit', day:'2-digit' });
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

  // Explicit automated provenance is opt-in; never infer it from a folder name.
  const automated = request.run_type === 'automated';
  if (request.run_type !== undefined && !['automated', 'manual', 'checkout'].includes(request.run_type)) throw new Error('invalid_explicit_checkout_run_type');
  const exactManual = request.run_type === 'manual' && request.observed_at !== undefined;
  const publicSafe = request.public_safe_provenance === true;
  if (request.public_safe_provenance !== undefined && !publicSafe) throw new Error('invalid_explicit_public_safe_provenance');
  if (publicSafe && !automated) throw new Error('public_safe_provenance_requires_automated_run_type');
  if (publicSafe && ['browser_route', 'time_source', 'source_task'].some(field => Object.hasOwn(request, field))) throw new Error('public_safe_provenance_forbids_private_fields');
  const publicDateOverride = request.public_date_convention !== undefined || request.public_verification_date !== undefined;
  if (publicDateOverride && !automated && !exactManual) throw new Error('public_date_override_requires_automated_run_type');
  if (!automated && ([request.time_source, request.browser_route, request.source_task].some(v => v !== undefined) ||
      (!exactManual && [request.observed_at, request.verification_date, request.date_convention].some(v => v !== undefined)))) throw new Error('explicit_browser_provenance_requires_automated_run_type');
  // Internal notes are never copied into the candidate or public record.
  if (request.observation_scope !== undefined && request.observation_scope !== 'checkout-payment-screen') throw new Error('invalid_checkout_scope');
  for (const key of ['merchant_provenance', 'timezone_note']) {
    if (key in request && (typeof request[key] !== 'string' || !request[key].trim() || request[key].length > 500 || /[<>\r\n]/.test(request[key]))) throw new Error('invalid_checkout_note');
  }
  const minute = checkoutMinute.exec(request.notification_minute || '');
  if (!minute) throw new Error('use_notification_minute_with_timezone_offset');
  let observed = new Date(minute[1] + ':00' + minute[2]);
  const notificationObserved = observed;
  if (exactManual) {
    observed = new Date(request.observed_at);
    if (!Number.isFinite(+observed) || observed.toISOString() !== request.observed_at ||
        !Number.isFinite(+notificationObserved) || observed < notificationObserved || observed - notificationObserved >= 60000 ||
        request.date_convention !== zone || request.verification_date !== toronto.format(observed) ||
        !/^[a-f0-9]{64}$/.test(request.source_image_sha256 || '')) throw new Error('invalid_exact_manual_observation');
  }
  if (automated) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(request.observed_at || '') || !/^[a-f0-9]{64}$/.test(request.source_image_sha256 || '')) throw new Error('invalid_explicit_automated_browser_provenance');
    if (publicSafe) {
      if (request.notification_minute !== request.observed_at.slice(0, 16) + 'Z' || request.date_convention !== zone || request.verification_date !== toronto.format(new Date(request.observed_at)) || request.public_date_convention !== zone || request.public_verification_date !== toronto.format(new Date(request.observed_at))) throw new Error('invalid_public_safe_toronto_provenance');
    } else if (request.date_convention !== zone || !/^\d{4}-\d{2}-\d{2}$/.test(request.verification_date || '') || typeof request.browser_route !== 'string' || !request.browser_route.includes('My Browser') || typeof request.time_source !== 'string' || !request.time_source.includes('My Browser') || typeof request.source_task !== 'string' || !request.source_task.trim()) throw new Error('invalid_explicit_automated_browser_provenance');
    observed = new Date(request.observed_at);
    if (!Number.isFinite(observed.getTime()) || observed.toISOString() !== request.observed_at || observed < notificationObserved || observed.getTime() - notificationObserved.getTime() >= 60000) throw new Error('automated_capture_timestamp_mismatch');
    if (toronto.format(observed) !== request.verification_date) throw new Error('automated_verification_date_mismatch');
  }
  const normalized = new Date(minute[1] + ':00Z');
  if (!Number.isFinite(observed.getTime()) || normalized.toISOString().slice(0, 16) !== minute[1] || observed > now) {
    throw new Error('invalid_manual_notification_minute');
  }
  if (publicDateOverride && (request.public_date_convention !== zone || request.public_verification_date !== toronto.format(new Date(request.observed_at)))) {
    throw new Error('invalid_public_toronto_date_override');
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
  const prior = previous.observed_at ? Date.parse(previous.observed_at) : null;
  const day = toronto.format(observed);
  if (!reused && prior !== null && observed.getTime() > prior && day === toronto.format(new Date(prior))) {
    throw new Error('duplicate_toronto_checkout_day');
  }
  if (!reused && (prior === null ? !(day > previous.verification_date) : !(observed.getTime() > prior))) {
    throw new Error('manual_checkout_observation_must_advance_the_site_date');
  }

  if (!reused && fs.existsSync('public/owner-records')) {
    for (const entry of fs.readdirSync('public/owner-records')) {
      const archived = path.join('public/owner-records', entry, 'record.json');
      if (!fs.existsSync(archived)) continue;
      const old = JSON.parse(fs.readFileSync(archived));
      if (old.evidence_sha256 === evidenceHash || old.evidence_event_key === eventKey)
        throw new Error('archived_checkout_image_cannot_be_redated');
    }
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
  if (Object.hasOwn(request, 'payment_method_changed') &&
      (typeof request.payment_method_changed !== 'boolean' || !request.payment_method)) {
    throw new Error('invalid_manual_checkout_payment_method_changed');
  }
  const paymentChanged = request.payment_method_changed ?? null;
  if (request.estimated_total !== undefined && typeof request.estimated_total !== 'boolean') throw new Error('invalid_total_label');
  if (request.product_url != null) {
    let url; try { url = new URL(request.product_url); } catch { throw new Error('invalid_manual_checkout_product_url'); }
    if (url.origin !== 'https://growthguys.com' || !url.pathname.startsWith('/shop/') || url.username || url.password) throw new Error('invalid_manual_checkout_product_url');
  }
  if (request.payment_adjustment_label != null && (typeof request.payment_adjustment_label !== 'string' || !request.payment_adjustment_label.trim() || /[<>\r\n]/.test(request.payment_adjustment_label))) throw new Error('invalid_manual_checkout_payment_adjustment_label');
  if (request.displayed_card_amount_usd != null && (typeof request.displayed_card_amount_usd !== 'string' || !money.test(request.displayed_card_amount_usd) || request.payment_method !== 'Card' || request.card_amount_is_display_only !== true)) throw new Error('invalid_manual_checkout_displayed_card_amount');
  if (reused) {
    if ((previous.payment_method_changed ?? null) !== paymentChanged) {
      throw new Error('manual_already_current_evidence_mismatch:payment_method_changed');
    }
    const expected = {
      observed_at: observed.toISOString(), evidence_sha256: evidenceHash, observation_type: 'checkout',
      product_name: request.product.trim(), quantity: request.quantity, subtotal_cad: request.subtotal,
      discount_cad: request.discount, total_cad: request.total, shipping_cad: request.shipping ?? null,
      payment_method: request.payment_method ?? null, estimated_total: request.estimated_total === true,
      currency_fee_discount_cad: request.payment_method === 'Bitcoin' ? null : request.payment_discount ?? null,
      bitcoin_adjustment_cad: request.payment_method === 'Bitcoin' ? request.payment_discount ?? null : null,
    };
    for (const [field, value] of Object.entries(expected)) if (previous[field] !== value) throw new Error('manual_already_current_evidence_mismatch:' + field);
    for (const field of ['product_url','payment_adjustment_label','displayed_card_amount_usd','card_amount_is_display_only']) {
      if (previous[field] != null && request[field] != null && previous[field] !== request[field]) throw new Error('manual_already_current_evidence_mismatch:' + field);
    }
  }
  return {
    observed_at: observed.toISOString(), verification_date: day,
    ...(exactManual ? {timestamp_precision:'milliseconds', observed_timezone:zone} : {}),
    timestamp_uncertainty: exactManual ? 'Exact supplied UTC checkout timestamp.' : publicSafe ? 'Exact supplied UTC capture timestamp; not visibly embedded in the screenshot.' : automated ? 'Exact supplied My Browser capture/response timestamp; not visibly embedded in the screenshot.' : 'Approximate to the minute, based on the phone notification for this checkout observation.',
    ...(automated ? { run_type: 'automated', observed_timezone: zone, timestamp_precision: 'milliseconds', verification_date: request.verification_date, ...(publicSafe ? { public_safe_provenance: true } : { browser_route: request.browser_route, time_source: request.time_source, source_task: request.source_task }) } : {}),
    ...(publicDateOverride ? { public_date_convention: request.public_date_convention, public_verification_date: request.public_verification_date } : {}),
    product: request.product.trim(), product_url: request.product_url ?? null, quantity: request.quantity,
    subtotal: request.subtotal, discount: request.discount, total: request.total,
    shipping: request.shipping ?? null, currency_fee_discount: request.payment_method === 'Bitcoin' ? null : request.payment_discount ?? null,
    bitcoin_adjustment: request.payment_method === 'Bitcoin' ? request.payment_discount ?? null : null,
    payment_adjustment_label: request.payment_adjustment_label ?? null,
    ...(request.displayed_card_amount_usd != null ? {displayed_card_amount_usd:request.displayed_card_amount_usd, card_amount_is_display_only:true} : {}),
    payment_method: request.payment_method ?? null, payment_method_changed: paymentChanged,
    charge_usd: null, tax_scope: null, estimated_total: request.estimated_total === true,
    original_screenshot: { path: 'checkout' + extension, sha256: evidenceHash, bytes: image },
    event_key: eventKey, reused,
  };
}

// The historical reader also supports old notification-only records. Do not
// mint a new checkout from the minute it synthesizes for those records.
export function requireObservedCheckout(candidate) {
  const instant = new Date(candidate.observed_at);
  if (candidate.timestamp_precision !== 'milliseconds' ||
      !Number.isFinite(+instant) || instant.toISOString() !== candidate.observed_at ||
      candidate.verification_date !== toronto.format(instant)) {
    throw new Error('original_utc_checkout_observation_required');
  }
}
