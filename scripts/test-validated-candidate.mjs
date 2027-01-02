import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readValidatedCandidate, validateCheckoutPackage } from './validate-checkout-evidence.mjs';
const cwd = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'validated-package-'));
try {
  const file = path.join(temp, 'checkout-package.json');
  const facts = { code: 'VIP10', event_key: 'fixture-event', observed_at: '2027-01-01T12:05:55.451Z',
    subtotal: '100.00', discount: '10.00', shipping: '20.00', currency_fee_discount: '2.70', total: '107.30' };
  const candidate = { ...facts, original_screenshot: { sha256: 'a'.repeat(64) }, product: 'fixture' };
  const raw = JSON.stringify(candidate);
  const receipt = { ...facts, screenshot_sha256: candidate.original_screenshot.sha256,
    package_sha256: createHash('sha256').update(raw).digest('hex') };
  fs.writeFileSync(file, raw);
  assert.deepEqual(readValidatedCandidate(file, receipt), candidate);
  for (const key of Object.keys(receipt)) {
    assert.throws(() => readValidatedCandidate(file, {...receipt, [key]: 'changed'}), /candidate_binding_mismatch/, key);
  }
  for (const changed of [raw+' ', JSON.stringify({...candidate, product: 'changed'})]) {
    fs.writeFileSync(file, changed);
    assert.throws(() => readValidatedCandidate(file, receipt), /candidate_binding_mismatch/);
  }
} finally { fs.rmSync(temp, {recursive:true, force:true}); }

// Exercise the real validator against an isolated historical predecessor.
// No publication or writes to the source tree.

const archive = fs.mkdtempSync(path.join(os.tmpdir(), 'historical-validation-'));
try {
  const file = path.resolve('public/evidence/2026-12-24-vip10-tb500-laptop-1798181278773/checkout-package.json');
  const previous = 'public/owner-records/vip10-checkout-20261223152554-51371303442/record.json';
  fs.mkdirSync(path.join(archive, 'public/api'), {recursive:true});
  fs.copyFileSync(previous, path.join(archive, 'public/api/current-record.json'));
  process.chdir(archive);
  const receipt = validateCheckoutPackage(file, 'vip10');
  const actual = readValidatedCandidate(file, receipt);
  assert.equal(actual.event_key, 'vip10-2026-12-25-laptop-1798181278773');
  assert.equal(receipt.status, 'validated_checkout_candidate');
  fs.copyFileSync(path.join(cwd,'public/owner-records/vip10-checkout-20261226041000-51895305793/record.json'),
                  'public/api/current-record.json');
  assert.throws(() => validateCheckoutPackage(file, 'vip10'), /must_follow_current_record/);
} finally {
  process.chdir(cwd);
  fs.rmSync(archive, {recursive:true, force:true});
}
console.log('VIP10 validated candidate integrity checks passed');
