import {requireObservedCheckout} from './read-manual-checkout.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readManualCheckout } from './read-manual-checkout.mjs';
import "./test-current-record-xml.mjs";
import { currentCheckoutFacts } from './current-checkout-facts.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-checkout-test-'));
const originalCwd = process.cwd();
try {
  const src = path.join(root, 'source');
  const output = path.join(root, 'preview');
  fs.mkdirSync(src);
  for (const dir of ['public', 'scripts']) fs.cpSync(dir, path.join(src, dir), { recursive: true });
  process.chdir(src);

  const current = 'public/api/current-record.json';
  if (JSON.parse(fs.readFileSync(current)).verification_date_precision==='date') {
    const fixture=execFileSync('git',['archive','93a6ec969e4fa388a057e7503c93dc6d4f04e962','public'],{cwd:originalCwd,maxBuffer:64*1024*1024});
    fs.rmSync('public',{recursive:true,force:true});
    execFileSync('tar',['-x','-C',src],{input:fixture});
  }
  const previous = JSON.parse(fs.readFileSync(current));
  const code = previous.code;
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - 1);
  date.setUTCHours(12, 15, 0, 0);
  const older = new Date(date);
  older.setUTCDate(older.getUTCDate() - 1);
  previous.observed_at = older.toISOString();
  fs.writeFileSync(current, JSON.stringify(previous));

  const folder = 'operations/manual-checkout/preview';
  fs.mkdirSync(folder, { recursive: true });
  const evidence = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJ3sAAAAASUVORK5CYII=', 'base64');
  fs.writeFileSync(path.join(folder, 'checkout.png'), evidence);
  const request = {
    code, checkout_code_applied: true, public_safe_image: true,
    notification_minute: date.toISOString().slice(0, 16) + 'Z',
    image: 'checkout.png', product: 'Manual checkout preview item', quantity: 1,
    subtotal: '440.00', discount: '44.00', payment_method: 'Interac e-Transfer',
    payment_discount: '39.60', total: '356.40', estimated_total: true,
  };
  const file = path.join(folder, 'observation.json');
  fs.writeFileSync(file, JSON.stringify(request));
  assert.throws(() => readManualCheckout(file, code === 'VIP10' ? 'GROWTH10' : 'VIP10', previous), /site_mismatch/);
  const record = readManualCheckout(file, code, previous);
  assert.equal(record.observed_at, date.toISOString());
  assert.equal(record.shipping, null);
  // A notification minute cannot stand in for the browser's original UTC.
  const stamp = new Date(date.getTime()+12345).toISOString();
  const day = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto',dateStyle:'short'}).format(date);
  const automated = {...request, estimated_total:false, shipping:'0.00', run_type:'automated',
    observed_at:stamp, public_safe_provenance:true, source_image_sha256:record.original_screenshot.sha256,
    date_convention:'America/Toronto', public_date_convention:'America/Toronto',
    verification_date:day, public_verification_date:day};
  for (const patch of [{observed_at:undefined},{observed_at:null},{verification_date:'1900-01-01'},
      {source_image_sha256:'0'.repeat(64)},{notification_minute:day+'T12:15-07:00'}]) {
    fs.writeFileSync(file,JSON.stringify({...automated,...patch}));
    assert.throws(()=>readManualCheckout(file,code,previous));
  }
  fs.writeFileSync(file,JSON.stringify(automated));
  const exact = readManualCheckout(file,code,previous);
  assert.equal(exact.timestamp_precision,'milliseconds');
  assert.equal(exact.observed_at,stamp);
  assert.equal(exact.run_type,'automated');
  assert.throws(()=>requireObservedCheckout(record),/original_utc_checkout_observation_required/);
  requireObservedCheckout(exact);
  const owner = {...request,run_type:'manual',observed_at:stamp,date_convention:'America/Toronto',
    verification_date:day,source_image_sha256:record.original_screenshot.sha256};
  fs.writeFileSync(file,JSON.stringify(owner));
  const original = readManualCheckout(file,code,previous);
  requireObservedCheckout(original);
  assert.equal(original.observed_at,stamp);
  assert.throws(()=>requireObservedCheckout({...original,verification_date:'2000-01-01'}));
  assert.throws(()=>requireObservedCheckout({...original,observed_at:day}));
  assert.throws(()=>requireObservedCheckout({...original,observed_at:stamp.replace('Z','+00:00')}));
  fs.writeFileSync(file,JSON.stringify(request));
  const accepted = { ...previous, evidence_event_key:record.event_key, evidence_sha256:record.original_screenshot.sha256,
    observed_at:record.observed_at, observation_type:'checkout', product_name:record.product, quantity:record.quantity,
    subtotal_cad:record.subtotal, discount_cad:record.discount, total_cad:record.total, shipping_cad:record.shipping,
    currency_fee_discount_cad:record.currency_fee_discount, bitcoin_adjustment_cad:record.bitcoin_adjustment,
    payment_method:record.payment_method, payment_method_changed:record.payment_method_changed, estimated_total:record.estimated_total };
  for (const observation of [owner, automated]) {
    fs.writeFileSync(file, JSON.stringify(observation));
    assert.equal(readManualCheckout(file, code, previous).payment_method_changed, null);
    for (const changed of [false, true]) {
      fs.writeFileSync(file, JSON.stringify({...observation, payment_method_changed: changed}));
      const candidate = readManualCheckout(file, code, previous);
      assert.equal(candidate.payment_method_changed, changed);
      const replay = {...accepted, evidence_event_key: candidate.event_key, observed_at: candidate.observed_at,
        shipping_cad: candidate.shipping, estimated_total: candidate.estimated_total, payment_method_changed: changed};
      assert.equal(readManualCheckout(file, code, replay).reused, true);
      // Validate private provenance before Pages strips it from public output.
      assert.equal(Object.hasOwn(currentCheckoutFacts('public', replay), 'payment_method_changed'), false);
      for (const mismatch of [!changed, null, Number(changed), undefined]) {
        assert.throws(() => currentCheckoutFacts('public', {...replay, payment_method_changed: mismatch}),
          /current_projection_observation_conflict:payment_method_changed/);
      }
      assert.throws(() => readManualCheckout(file, code, {...replay, payment_method_changed: !changed}),
        /already_current_evidence_mismatch:payment_method_changed/);
      fs.writeFileSync(file, JSON.stringify(observation));
      assert.throws(() => readManualCheckout(file, code, replay), /already_current_evidence_mismatch:payment_method_changed/);
    }
    for (const invalid of ['false', 0, null, 'true', {}]) {
      fs.writeFileSync(file, JSON.stringify({...observation, payment_method_changed: invalid}));
      assert.throws(() => readManualCheckout(file, code, previous), /invalid_manual_checkout_payment_method_changed/);
    }
  }
  fs.writeFileSync(file, JSON.stringify(request));
  assert.equal(readManualCheckout(file, code, accepted).reused, true);
  assert.throws(() => readManualCheckout(file, code, {...accepted,total_cad:'0.00'}), /already_current_evidence_mismatch/);
  fs.writeFileSync(file, JSON.stringify({ ...request, checkout_code_applied: false }));
  assert.throws(() => readManualCheckout(file, code, previous), /requires_reviewed_checkout/);
  fs.writeFileSync(file, JSON.stringify(request));

  // A single owner image is insufficient for the automated package validator.
  const { validateCheckoutPackage } = await import('./validate-checkout-evidence.mjs');
  assert.throws(() => validateCheckoutPackage(file, code.toLowerCase()));
  assert.throws(() => readManualCheckout(file, code, { ...previous, observed_at: date.toISOString() }), /advance/);
  const preview = () => execFileSync(process.execPath, ['scripts/owner-manual-publish.mjs', '--preview', output], {
    env: { ...process.env, SITE_PROFILE: code.toLowerCase(), EVIDENCE_PACKAGE: file,
      GITHUB_ACTOR: "harrysandhar01-web", OWNER_CONFIRMED: "true", OWNER_REASON: "Isolated owner fallback test",
      PUBLICATION_MODE: "new", OBSERVATION_SCOPE: "checkout-payment-screen" },
    stdio: 'pipe',
  });
  assert.throws(preview, /checkout_confirmation_requires_final_total/);
  assert.equal(JSON.parse(fs.readFileSync(current)).record_reference, previous.record_reference);
  fs.writeFileSync(file, JSON.stringify({...request, estimated_total:false, shipping:'0.00'}));
  preview();
  const result = JSON.parse(fs.readFileSync(path.join(output, current)));
  assert.equal(result.status, 'Verified at checkout');
  assert.equal(result.timestamp_precision, 'minute');
  // The public projection uses neutral checkout wording; it must not claim automation.
  assert.equal(result.run_type, 'checkout');
  assert.equal(result.observation_type, 'checkout');
  assert.equal(result.publication_phase, 'local_validation_only');
  assert.equal(result.estimated_total, false);
  assert.equal(result.shipping_cad, '0.00');
  assert.equal(result.total_cad, '356.40');
  assert.deepEqual(fs.readFileSync(path.join(output, 'public', result.evidence_url)), evidence);
  const detail = fs.readFileSync(path.join(output, 'public', result.record_url, 'index.html'), 'utf8');
  assert.match(detail, /<time [^>]*>Approximately /);
  assert.doesNotMatch(detail, /estimated total/);
  assert.ok(!detail.includes('CAD $null'));
  assert.equal(JSON.parse(fs.readFileSync(current)).record_reference, previous.record_reference);
} finally {
  process.chdir(originalCwd);
  fs.rmSync(root, { recursive: true, force: true });
}
