import assert from 'node:assert/strict';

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

const snapshot = record => Object.fromEntries(
  IMMUTABLE_OBSERVATION_FIELDS.filter(key => Object.hasOwn(record, key)).map(key => [key, record[key]])
);

export const correctionEventKey = record => {
  const key = String(record?.evidence_event_key || record?.source_record_reference || '').trim();
  if (!key) throw new Error('correction_event_identity_required');
  return key;
};

export const assertCorrectionPreservesObservation = (before, after) => {
  assert.deepStrictEqual(snapshot(after), snapshot(before), 'correction_must_preserve_immutable_observation');
  assert.equal(correctionEventKey(after), correctionEventKey(before), 'correction_event_key_must_match_pinned_record');
  return after;
};

export const immutableObservationSnapshot = snapshot;
