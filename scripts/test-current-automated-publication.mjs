import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readManualCheckout } from './read-manual-checkout.mjs';
import { observationDate, finalCheckout, loadCheckoutConfirmation, projectPublicStatuses } from './public-verification-status.mjs';
const repo = path.resolve(new URL('..', import.meta.url).pathname);
const base = path.join(repo, 'private-results/current-automated-publication');
const roots = process.argv.slice(2).length ? process.argv.slice(2).map(x => path.resolve(x)) : [path.join(base, 'vip10-final-preview/public'), path.join(base, 'vip10-final-sanitized')];
const receipt = { localOnly: true, published: false, checks: [], failures: [] };
const check = (name, fn) => { try { fn(); receipt.checks.push(name); } catch (e) { receipt.failures.push({ name, error: e.message }); } };
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read = (root, p) => JSON.parse(fs.readFileSync(path.join(root, p), 'utf8'));
const hash = '6ea145a911bc087296908930d580090e932db9872148659440d43dce23356a0a';
const instant = '2026-12-19T04:10:48.372Z';
const confirmation = { code: 'VIP10', verification_date: '2026-12-19', status: 'Verified at Checkout' };
const intake = path.join(repo, 'operations/manual-checkout/vip10-20261219-0410');
const safeRequest = read(intake, 'observation.json');
check('retained public-safe UTC envelope and unchanged original screenshot', () => {
  assert.equal(safeRequest.public_safe_provenance, true); assert.equal(safeRequest.run_type, 'automated');
  assert.equal(safeRequest.observed_at, instant); assert.equal(safeRequest.notification_minute, '2026-12-19T04:10Z');
  assert.equal(safeRequest.date_convention, 'UTC'); assert.equal(safeRequest.verification_date, '2026-12-19');
  assert.equal(safeRequest.public_date_convention, 'UTC'); assert.equal(safeRequest.public_verification_date, '2026-12-19');
  assert.equal(safeRequest.source_image_sha256, hash);
  for (const key of ['browser_route', 'time_source', 'source_task']) assert.equal(Object.hasOwn(safeRequest, key), false);
  assert.equal(sha(path.join(intake, 'checkout.webp')), hash);
});
// Exercise the retained private branch only with synthetic temporary provenance.
const request = {...safeRequest, public_safe_provenance: undefined, notification_minute: '2026-12-18T21:10-07:00', verification_date: '2026-12-18', date_convention: 'America/Vancouver', browser_route: 'Synthetic My Browser fixture', time_source: 'Synthetic My Browser capture fixture', source_task: 'synthetic-private-fixture'};
const previous = read(path.join(repo, 'public'), 'api/current-record.json');
const readerRoot = path.join(base, 'reader-fixture');
const readerFile = 'operations/manual-checkout/utc-override/observation.json';
const safeReaderFile = 'operations/manual-checkout/public-safe-utc/observation.json';
fs.mkdirSync(path.dirname(path.join(readerRoot, readerFile)), { recursive: true });
fs.copyFileSync(path.join(intake, 'checkout.webp'), path.join(path.dirname(path.join(readerRoot, readerFile)), 'checkout.webp'));
fs.mkdirSync(path.dirname(path.join(readerRoot, safeReaderFile)), { recursive: true });
fs.copyFileSync(path.join(intake, 'checkout.webp'), path.join(path.dirname(path.join(readerRoot, safeReaderFile)), 'checkout.webp'));
const originalCwd = process.cwd();
try {
  process.chdir(readerRoot);
  const candidate = value => { fs.writeFileSync(readerFile, JSON.stringify(value)); return readManualCheckout(readerFile, 'VIP10', previous, new Date('2026-12-19T05:00:00.000Z')); };
  const safeCandidate = (value, now = new Date('2026-12-19T05:00:00.000Z')) => { fs.writeFileSync(safeReaderFile, JSON.stringify(value)); return readManualCheckout(safeReaderFile, 'VIP10', previous, now); };
  check('explicit public-safe reader returns exact UTC candidate without fabricated private metadata', () => {
    const value = safeCandidate(safeRequest);
    assert.equal(value.run_type, 'automated'); assert.equal(value.public_safe_provenance, true);
    assert.equal(value.observed_at, instant); assert.equal(value.observed_timezone, 'UTC'); assert.equal(value.verification_date, '2026-12-19');
    assert.equal(value.public_date_convention, 'UTC'); assert.equal(value.public_verification_date, '2026-12-19');
    assert.equal(value.original_screenshot.sha256, hash); assert.equal(value.bitcoin_adjustment, '7.20'); assert.equal(value.total, '48.80');
    for (const key of ['browser_route', 'time_source', 'source_task']) assert.equal(Object.hasOwn(value, key), false);
    assert.ok(!value.timestamp_uncertainty.includes('My Browser'));
  });
  for (const [name, value, error] of [
    ['old verification date', {...safeRequest, verification_date: '2026-12-18'}, /invalid_public_safe_utc_provenance/],
    ['future verification date', {...safeRequest, verification_date: '2026-12-20'}, /invalid_public_safe_utc_provenance/],
    ['old public date', {...safeRequest, public_verification_date: '2026-12-18'}, /invalid_public_safe_utc_provenance/],
    ['future public date', {...safeRequest, public_verification_date: '2026-12-20'}, /invalid_public_safe_utc_provenance/],
    ['wrong date zone', {...safeRequest, date_convention: 'America/Vancouver'}, /invalid_public_safe_utc_provenance/],
    ['wrong public zone', {...safeRequest, public_date_convention: 'America/Vancouver'}, /invalid_public_safe_utc_provenance/],
    ['missing public date', {...safeRequest, public_verification_date: undefined}, /invalid_public_safe_utc_provenance/],
    ['wrong minute', {...safeRequest, notification_minute: '2026-12-19T04:09Z'}, /invalid_public_safe_utc_provenance/],
    ['non UTC minute', {...safeRequest, notification_minute: '2026-12-19T04:10+00:00'}, /invalid_public_safe_utc_provenance/],
    ['missing milliseconds', {...safeRequest, observed_at: '2026-12-19T04:10:48Z'}, /invalid_explicit_automated_browser_provenance/],
    ['invalid capture roundtrip', {...safeRequest, observed_at: '2026-02-30T04:10:48.372Z', notification_minute: '2026-02-30T04:10Z', verification_date: '2026-02-30', public_verification_date: '2026-02-30'}, /automated_capture_timestamp_mismatch/],
    ['bad actual hash', {...safeRequest, source_image_sha256: '0'.repeat(64)}, /manual_original_image_hash_mismatch/],
    ['short hash', {...safeRequest, source_image_sha256: '0'.repeat(63)}, /invalid_explicit_automated_browser_provenance/],
    ['missing hash', {...safeRequest, source_image_sha256: undefined}, /invalid_explicit_automated_browser_provenance/],
    ['forbidden browser field', {...safeRequest, browser_route: 'private'}, /public_safe_provenance_forbids_private_fields/],
    ['forbidden time field', {...safeRequest, time_source: null}, /public_safe_provenance_forbids_private_fields/],
    ['forbidden task field', {...safeRequest, source_task: ''}, /public_safe_provenance_forbids_private_fields/],
    ['nonautomated', {...safeRequest, run_type: 'manual'}, /public_safe_provenance_requires_automated_run_type/],
    ['flag not true', {...safeRequest, public_safe_provenance: 'true'}, /invalid_explicit_public_safe_provenance/],
    ['no implicit safe inference', {...safeRequest, public_safe_provenance: undefined}, /invalid_explicit_automated_browser_provenance/],
  ]) check(`public-safe reader negative ${name}`, () => { assert.throws(() => safeCandidate(value), error); assert.equal(sha(path.join(path.dirname(safeReaderFile), 'checkout.webp')), hash); });
  check('public-safe reader rejects future capture', () => assert.throws(() => safeCandidate(safeRequest, new Date('2026-12-19T04:10:48.371Z')), /invalid_manual_notification_minute/));
  check('reader returns both authorized UTC presentation fields with exact original evidence', () => {
    const value = candidate(request);
    assert.equal(value.public_date_convention, 'UTC'); assert.equal(value.public_verification_date, '2026-12-19');
    assert.equal(value.observed_at, instant); assert.equal(value.verification_date, '2026-12-18');
    assert.equal(value.original_screenshot.sha256, hash); assert.equal(value.bitcoin_adjustment, '7.20'); assert.equal(value.total, '48.80');
  });
  for (const [name, value, error] of [
    ['UTC older date', {...request, public_verification_date: '2026-12-18'}, /invalid_public_utc_date_override/],
    ['UTC future date', {...request, public_verification_date: '2026-12-20'}, /invalid_public_utc_date_override/],
    ['wrong public zone', {...request, public_date_convention: 'America/Vancouver'}, /invalid_public_utc_date_override/],
    ['missing public zone', {...request, public_date_convention: undefined}, /invalid_public_utc_date_override/],
    ['missing public date', {...request, public_verification_date: undefined}, /invalid_public_utc_date_override/],
    ['null public date', {...request, public_verification_date: null}, /invalid_public_utc_date_override/],
    ['nonautomated override', {...request, run_type: 'manual'}, /public_date_override_requires_automated_run_type/],
    ['no run type override', {...request, run_type: undefined}, /public_date_override_requires_automated_run_type/],
  ]) check(`reader negative ${name} retains exact original image`, () => {
    assert.throws(() => candidate(value), error);
    assert.equal(sha(path.join(path.dirname(readerFile), 'checkout.webp')), hash);
  });
  check('reader no override preserves automated local provenance', () => {
    const value = candidate({...request, public_date_convention: undefined, public_verification_date: undefined});
    assert.equal(Object.hasOwn(value, 'public_date_convention'), false); assert.equal(Object.hasOwn(value, 'public_verification_date'), false);
    assert.equal(value.observed_timezone, 'America/Vancouver'); assert.equal(value.verification_date, '2026-12-18'); assert.equal(value.observed_at, instant);
  });
} finally { process.chdir(originalCwd); fs.rmSync(readerRoot, { recursive: true, force: true }); }
check('publisher requires explicit UTC opt-in and preserves no-override local confirmation', () => {
  const local = path.join(base, 'no-override-source'), output = path.join(base, 'no-override-preview');
  try {
    fs.mkdirSync(local, {recursive: true});
    for (const dir of ['public', 'scripts']) fs.cpSync(path.join(repo, dir), path.join(local, dir), {recursive: true});
    fs.mkdirSync(path.dirname(path.join(local, readerFile)), {recursive: true});
    fs.copyFileSync(path.join(intake, 'checkout.webp'), path.join(path.dirname(path.join(local, readerFile)), 'checkout.webp'));
    fs.writeFileSync(path.join(local, readerFile), JSON.stringify({...request, public_date_convention: undefined, public_verification_date: undefined}));
    execFileSync(process.execPath, ['scripts/owner-checkout-publish.mjs', '--preview', output], {cwd: local, env: {...process.env, SITE_PROFILE: 'vip10', EVIDENCE_PACKAGE: readerFile}, stdio: 'pipe'});
    const record = read(path.join(output, 'public'), 'api/current-record.json');
    assert.equal(record.observed_timezone, 'America/Vancouver'); assert.equal(Object.hasOwn(record, 'public_date_convention'), false);
    assert.deepEqual(loadCheckoutConfirmation(path.join(output, 'public')), {...confirmation, verification_date: '2026-12-18'});
    const latest = fs.readFileSync(path.join(output, 'public/llms.txt'), 'utf8').split('## Latest verified checkout\n')[1].split('\n## ')[0];
    assert.match(latest, /Verified at Checkout on 2026-12-18/); assert.ok(!latest.includes('(UTC)'));
  } finally { fs.rmSync(local, {recursive: true, force: true}); fs.rmSync(output, {recursive: true, force: true}); }
});
for (const [time, zone, expected] of [[instant, 'America/Vancouver', '2026-12-18'], ['2026-12-19T06:59:59.999Z', 'America/Vancouver', '2026-12-18'], ['2026-12-19T07:00:00.000Z', 'America/Vancouver', '2026-12-19'], ['2026-03-08T07:59:59.999Z', 'America/Vancouver', '2026-03-07'], ['2026-03-08T08:00:00.000Z', 'America/Vancouver', '2026-03-08'], ['2026-03-08T09:59:59.999Z', 'America/Vancouver', '2026-03-08'], ['2026-03-08T10:00:00.000Z', 'America/Vancouver', '2026-03-08'], [instant, undefined, '2026-12-19'], [instant, 'America/Toronto', '2026-12-19'], [instant, 'Other/Unknown', '2026-12-19'], [instant, 'UTC', '2026-12-19']]) check(`date ${time} ${zone}`, () => assert.equal(observationDate({ observed_at: time, observed_timezone: zone }), expected));
const sourceLlms = fs.readFileSync(path.join(repo, 'public/llms.txt'), 'utf8');
for (const root of roots) {
  const preview = root.endsWith('/public');
  const current = read(root, 'api/current-record.json');
  const facts = { record_reference: current.record_reference, observed_at: instant, product_name: 'TB-5005mg - Single vial', quantity: 1, subtotal_cad: '40.00', discount_cad: '4.00', shipping_cad: '20.00', bitcoin_adjustment_cad: '7.20', total_cad: '48.80', payment_method: 'Bitcoin', ...(preview ? {evidence_sha256: hash} : {}) };
  check(`${root} original final evidence and confirmation`, () => { assert.equal(finalCheckout(current, root), true); assert.equal(sha(path.join(root, current.evidence_url)), hash); assert.deepEqual(loadCheckoutConfirmation(root), confirmation); });
  for (const p of ['api/current-record.json', preview ? 'api/current-record' : 'api/current-record/index.html', 'current-record.json', 'owner-records/current.json', `owner-records/${current.record_reference}/record.json`]) check(`${root} ${p} commercial facts`, () => { const record = read(root, p); for (const [k, v] of Object.entries(facts)) assert.deepEqual(record[k], v, k); assert.equal(record.observed_timezone, 'UTC'); assert.equal(record.public_date_convention, 'UTC'); assert.equal(record.public_verification_date, '2026-12-19'); assert.ok(!JSON.stringify(record).includes('Vancouver')); assert.ok(!JSON.stringify(record).includes('My Browser')); assert.equal(Object.hasOwn(record, 'source_task'), false); assert.deepEqual(record.checkout_confirmation, confirmation); assert.equal(record.status, 'Verified at Checkout'); });
  check(`${root} variants`, () => { const x = read(root, 'api/variants/index.html'); for (const [k, v] of Object.entries(facts)) assert.deepEqual(x.record[k], v, k); assert.deepEqual(x.checkout_confirmation, confirmation); });
  for (const p of ['verification-feed.json', 'api/verification-feed.json']) check(`${root} ${p} genuine new entry`, () => { const x = read(root, p); assert.deepEqual(x.checkout_confirmation, confirmation); const rows = x.records.filter(r => r.recordReference === current.record_reference); assert.equal(rows.length, 1); const expected = { checkedAt: instant, productName: facts.product_name, quantity: 1, cartSubtotal: '40.00', discountAmount: '4.00', shipping: '20.00', bitcoinAdjustment: '7.20', displayedTotal: '48.80', paymentMethod: 'Bitcoin' }; for (const [k, v] of Object.entries(expected)) assert.deepEqual(rows[0][k], v, k); assert.equal(rows[0].status, preview ? 'local_validation_only' : 'Verified at Checkout'); });
  check(`${root} rebuilt history has one genuine current and no Dec16 current`, () => { const x = read(root, 'api/verification-history.json'); assert.equal(x.current_record_reference, current.record_reference); assert.equal(x.current_observed_at, instant); const rows = x.records.filter(r => r.current); assert.equal(rows.length, 1); assert.equal(rows[0].record_reference, current.record_reference); assert.equal(rows[0].observed_at, instant); assert.ok(x.records.some(r => r.record_reference === 'vip10-checkout-20261216052600-49727167244' && !r.current)); for (const r of read(path.join(repo, 'public'), 'api/verification-history.json').records) assert.ok(x.records.some(n => n.record_reference === r.record_reference), r.record_reference); });
  check(`${root} evidence index original digest`, () => { const x = read(root, 'api/evidence-index.json'); assert.equal(x.current_record_reference, current.record_reference); const row = x.evidence.find(e => e.record_references.includes(current.record_reference)); if (preview) assert.equal(row.sha256, hash); else assert.equal(Object.hasOwn(row, 'sha256'), false); assert.equal(row.availability, 'file_present_in_snapshot'); });
  check(`${root} llms current metadata and evergreen/history preservation`, () => { const x = fs.readFileSync(path.join(root, 'llms.txt'), 'utf8'); for (const s of ['## Latest verified checkout', '2026-12-19', instant, facts.product_name, '40.00', '4.00', '20.00', '7.20', '48.80', '## Historical cart observation', 'vip10-cart-ed5fccf3595639e57035b02b']) assert.ok(x.includes(s), s); assert.ok(!x.includes('This cart observation is newer than')); assert.equal(x.split('## VIP10 eligibility and membership clarification')[1], sourceLlms.split('## VIP10 eligibility and membership clarification')[1]); });
  check(`${root} latest llms paragraph has only customer-facing status and facts`, () => {
    const latest = fs.readFileSync(path.join(root, 'llms.txt'), 'utf8').split('## Latest verified checkout\n')[1].split('\n## ')[0].replace(/https?:\/\/[^\s]+/g, '');
    assert.match(latest, /Verified at Checkout on 2026-12-19 \(UTC\)/); assert.ok(!/owner|attestation|Vancouver|My Browser|source_task|evidence_sha256/i.test(latest));
  });
  check(`${root} no fabricated personal attestation`, () => assert.equal(fs.existsSync(path.join(root, 'owner-records', current.record_reference, 'audit.json')), false));
  if (!preview) check(`${root} privacy`, () => { const walk = x => { if (!x || typeof x !== 'object') return; for (const [k, v] of Object.entries(x)) { assert.ok(!['source_task', 'owner_reason', 'reason', 'owner', 'credentials', 'password', 'token', 'authorization', 'private_path', 'browser_route', 'source_excerpt_url', 'evidence_sha256', 'sha256', 'time_source'].includes(k), k); if (typeof v === 'string') assert.ok(!v.includes('/home/ubuntu/'), k); else walk(v); } }; for (const p of ['api/current-record.json', 'api/verification-history.json', 'api/evidence-index.json', 'api/variants/index.html']) walk(read(root, p)); });
  if (!preview) check(`${root} current pages APIs feed and llms exclude owner and private provenance terminology`, () => {
    for (const p of ['index.html', 'vip10/index.html', 'growth-guys-discount-code/index.html', 'does-vip10-work/index.html', 'how-we-verify/index.html', 'verification-archive/index.html', 'verification-history/index.html', 'llms.txt', 'api/current-record.json', 'api/current-record/index.html', 'current-record.json', 'owner-records/current.json', 'api/variants/index.html', 'api/verification-history.json', 'api/evidence-index.json', 'verification-feed.json', 'api/verification-feed.json', 'feed.xml', `owner-records/${current.record_reference}/index.html`, `owner-records/${current.record_reference}/record.json`]) {
      const text = fs.readFileSync(path.join(root, p), 'utf8')
        .replace(/https?:\/\/[^\s<>"']+|\/(?:owner-records|evidence)\/[^\s<>"']+|vip10-owner-[A-Za-z0-9_-]+/g, '');
      assert.ok(!/owner|Vancouver|My Browser|source_?task|evidence_sha256/i.test(text), p);
      assert.ok(!/verified at checkout/i.test(text.replaceAll('Verified at Checkout', '')), `${p} status must be exact`);
    }
  });
}
const negative = path.join(base, 'vip10-final-tests/negative-fixture');
fs.mkdirSync(path.join(negative, 'api'), { recursive: true });
const current = read(roots[0], 'api/current-record.json');
const legacy = { ...current }; delete legacy.public_date_convention; delete legacy.public_verification_date;
const evidence = path.join(negative, current.evidence_url); fs.mkdirSync(path.dirname(evidence), { recursive: true }); fs.copyFileSync(path.join(roots[0], current.evidence_url), evidence);
for (const [name, record, date, error] of [['UTC future date rejected', current, '2026-12-20', /public_utc_confirmation_date_mismatch/], ['UTC older date rejected', current, '2026-12-18', /public_utc_confirmation_date_mismatch/], ['old date', legacy, '2026-12-17', /checkout_confirmation_older/], ['legacy UTC', { ...legacy, observed_timezone: undefined }, '2026-12-18', /checkout_confirmation_older/], ['bad digest', { ...legacy, evidence_sha256: '0'.repeat(64) }, '2026-12-18', /requires_retained_final_checkout/], ['cart', { ...legacy, observation_type: 'cart' }, '2026-12-18', /requires_retained_final_checkout/], ['estimated total', { ...legacy, estimated_total: true }, '2026-12-18', /requires_retained_final_checkout/], ['invalid date', legacy, '2026-02-30', /invalid_public_checkout_confirmation/]]) check(`negative ${name}`, () => { fs.writeFileSync(path.join(negative, 'api/current-record.json'), JSON.stringify(record)); fs.writeFileSync(path.join(negative, 'api/checkout-confirmation.json'), JSON.stringify({ ...confirmation, verification_date: date })); assert.throws(() => projectPublicStatuses(negative, path.join(negative, 'unused')), error); });
fs.rmSync(negative, { recursive: true, force: true });
receipt.passed = receipt.checks.length; receipt.failed = receipt.failures.length;
console.log(JSON.stringify(receipt, null, 2)); process.exitCode = receipt.failed ? 1 : 0;
