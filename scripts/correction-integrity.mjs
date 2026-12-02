import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

export const IMMUTABLE_OBSERVATION_FIELDS = [
  'evidence_event_key', 'source_record_reference', 'observed_at', 'observed_timezone',
  'evidence_url', 'evidence_sha256', 'evidence_digest', 'evidence_digests',
  'screenshot_sha256', 'product_name', 'product', 'product_url', 'quantity',
  'quantities', 'line_items', 'payment_method_selected', 'payment_method',
  'payment_method_changed', 'payment_state', 'cart_subtotal', 'subtotal_cad',
  'discount_amount', 'discount_cad', 'shipping_cad', 'currency_fee_discount_cad',
  'payment_adjustment', 'payment_adjustment_label', 'bitcoin_adjustment_cad',
  'observed_total', 'total_cad', 'currency', 'code', 'observation_type', 'scope'
];

const snapshot = (record, fields = IMMUTABLE_OBSERVATION_FIELDS) => Object.fromEntries(
  fields.filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]])
);

export const correctionEventKey = record => {
  const evidenceKey = String(record?.evidence_event_key || '').trim();
  if (evidenceKey) return evidenceKey;
  const generated = String(record?.correction_event_id || '').trim();
  if (generated) return generated;
  // This is an internal compatibility identity, not evidence provenance. Derive
  // it from the accepted record anchor without writing it into evidence_event_key.
  const anchor = String(record?.source_record_reference || record?.record_reference || '').trim();
  if (!anchor) throw new Error('correction_event_identity_required');
  const site = String(record?.code || record?.profile || 'unknown').toLowerCase();
  const digest = createHash('sha256').update(`${site}:${anchor}`).digest('hex').slice(0, 24);
  return `internal-correction-${site}-${digest}`;
};

export const assertCorrectionPreservesObservation = (before, after) => {
  const beforeSnapshot = snapshot(before);
  assert.deepStrictEqual(snapshot(after, Object.keys(beforeSnapshot)), beforeSnapshot, 'correction_must_preserve_immutable_observation');
  assert.equal(correctionEventKey(after), correctionEventKey(before), 'correction_event_key_must_match_pinned_record');
  return after;
};

export const immutableObservationSnapshot = snapshot;
