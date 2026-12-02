import assert from 'node:assert/strict';
import { assertCorrectionPreservesObservation, correctionEventKey } from './correction-integrity.mjs';

const accepted = {
  evidence_event_key: 'vip10-2026-11-30-pt141-151019', observed_at: '2026-11-30T15:10:19.237Z',
  evidence_url: '/evidence/accepted/original.webp', product: 'PT-141 10mg - Single vial', product_name: 'PT-141 10mg - Single vial', quantity: 2,
  line_items: [{ name: 'PT-141 10mg - Single vial', quantity: 2, price_cad: '40.00' }],
  payment_method_selected: true, payment_method: 'Interac e-Transfer', payment_method_changed: false,
  cart_subtotal: '80.00', subtotal_cad: '80.00', discount_amount: '8.00', discount_cad: '8.00', shipping_cad: '20.00', currency_fee_discount_cad: '7.20', bitcoin_adjustment_cad: '0.00', observed_total: '84.80', total_cad: '84.80', currency: 'CAD', code: 'VIP10', observation_type: 'checkout', correction_note: 'original'
};
const corrected = { ...accepted, correction_note: 'clarified editorial wording' };
assert.equal(correctionEventKey(accepted), accepted.evidence_event_key);
assert.doesNotThrow(() => assertCorrectionPreservesObservation(accepted, corrected));
for (const field of ['evidence_event_key','observed_at','product','quantity','line_items','payment_method','cart_subtotal','discount_amount','shipping_cad','currency_fee_discount_cad','bitcoin_adjustment_cad','observed_total']) {
  const mutated = { ...corrected, [field]: Array.isArray(corrected[field]) ? [] : 'MUTATED' };
  assert.throws(() => assertCorrectionPreservesObservation(accepted, mutated), /correction_must_preserve_immutable_observation|correction_event_key_must_match_pinned_record/, field + ' mutation accepted');
}
console.log('correction integrity preserves same-event checkout data and rejects event/product/payment/component mutations');
const historical = { ...accepted, evidence_event_key: undefined, source_record_reference: undefined, record_reference: 'vip10-owner-historical-1' };
delete historical.evidence_event_key;
delete historical.source_record_reference;
const generatedId = correctionEventKey(historical);
assert.match(generatedId, /^internal-correction-vip10-[a-f0-9]{24}$/);
const repaired = { ...historical, source_record_reference: historical.record_reference, correction_note: 'metadata repair' };
assert.equal(correctionEventKey(repaired), generatedId);
assert.equal(Object.hasOwn(repaired, 'evidence_event_key'), false, 'internal ID must not be written as evidence identity');
assert.doesNotThrow(() => assertCorrectionPreservesObservation(historical, repaired));
assert.throws(() => correctionEventKey({ code: 'VIP10' }), /correction_event_identity_required/);
