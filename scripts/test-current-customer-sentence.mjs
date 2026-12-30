import assert from 'node:assert/strict';
import test from 'node:test';
import {currentCheckoutCustomerHtml, APPROVED_STATUS} from './public-verification-status.mjs';

test('current checkout uses exact sentence, retains URL and adds supported quantity once', () => {
  const original = '<h1>VIP10 — Verified at Checkout</h1><p><a href="/owner-records/current-ref/">Evidence</a></p>';
  const rendered = currentCheckoutCustomerHtml(original, {quantity:1});
  assert.ok(rendered.includes('Verified at checkout.'));
  assert.ok(rendered.includes('<p>Quantity: 1.</p>'));
  assert.ok(rendered.includes('href="/owner-records/current-ref/"'));
  assert.equal(currentCheckoutCustomerHtml(rendered, {quantity:1}), rendered);
  assert.ok(original.includes('Verified at Checkout</h1>'));
  assert.equal(APPROVED_STATUS, 'Verified at Checkout');
});

test('unknown quantity is not invented and existing punctuation is not duplicated', () => {
  const rendered = currentCheckoutCustomerHtml('<h1>VIP10 — Verified at Checkout.</h1>', {});
  assert.ok(rendered.includes('Verified at checkout.</h1>'));
  assert.ok(!rendered.includes('Quantity:'));
  assert.ok(!rendered.includes('checkout..'));
});
