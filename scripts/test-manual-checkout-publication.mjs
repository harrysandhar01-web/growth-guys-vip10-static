import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readManualCheckout } from './read-manual-checkout.mjs';
import "./test-current-record-xml.mjs";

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
  older.setUTCMinutes(older.getUTCMinutes() - 1);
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
  const accepted = { ...previous, evidence_event_key:record.event_key, evidence_sha256:record.original_screenshot.sha256,
    observed_at:record.observed_at, observation_type:'checkout', product_name:record.product, quantity:record.quantity,
    subtotal_cad:record.subtotal, discount_cad:record.discount, total_cad:record.total, shipping_cad:record.shipping,
    currency_fee_discount_cad:record.currency_fee_discount, bitcoin_adjustment_cad:record.bitcoin_adjustment,
    payment_method:record.payment_method, estimated_total:record.estimated_total };
  assert.equal(readManualCheckout(file, code, accepted).reused, true);
  assert.throws(() => readManualCheckout(file, code, {...accepted,total_cad:'0.00'}), /already_current_evidence_mismatch/);
  fs.writeFileSync(file, JSON.stringify({ ...request, checkout_code_applied: false }));
  assert.throws(() => readManualCheckout(file, code, previous), /requires_reviewed_checkout/);
  fs.writeFileSync(file, JSON.stringify(request));

  // A single owner image is insufficient for the automated package validator.
  const { validateCheckoutPackage } = await import('./validate-checkout-evidence.mjs');
  assert.throws(() => validateCheckoutPackage(file, code.toLowerCase()));
  assert.throws(() => readManualCheckout(file, code, { ...previous, observed_at: date.toISOString() }), /advance/);
  const preview = stdio => execFileSync(process.execPath, ['scripts/owner-manual-publish.mjs', '--preview', output], {
    env: { ...process.env, SITE_PROFILE: code.toLowerCase(), EVIDENCE_PACKAGE: file,
      GITHUB_ACTOR: "harrysandhar01-web", OWNER_CONFIRMED: "true", OWNER_REASON: "Isolated owner fallback test",
      PUBLICATION_MODE: "new", OBSERVATION_SCOPE: "checkout-payment-screen" },
    stdio,
  });
  if (code === 'VIP10') {
    assert.throws(() => preview('pipe'), /checkout_confirmation_requires_final_total/);
    fs.writeFileSync(file, JSON.stringify({...request, estimated_total: false}));
  }
  preview('inherit');
  const result = JSON.parse(fs.readFileSync(path.join(output, current)));
  assert.equal(result.status, 'Verified at checkout');
  assert.equal(result.timestamp_precision, 'minute');
  // The public projection uses neutral checkout wording; it must not claim automation.
  assert.equal(result.run_type, 'checkout');
  assert.equal(result.observation_type, 'checkout');
  assert.equal(result.publication_phase, 'local_validation_only');
  assert.equal(result.estimated_total, code !== 'VIP10');
  assert.equal(result.shipping_cad, null);
  assert.equal(result.total_cad, '356.40');
  assert.deepEqual(fs.readFileSync(path.join(output, 'public', result.evidence_url)), evidence);
  const detail = fs.readFileSync(path.join(output, 'public', result.record_url, 'index.html'), 'utf8');
  assert.match(detail, /Approximately/);
  if (code === "VIP10") {
    assert.match(detail, /merchant displayed a total of/);
    assert.doesNotMatch(detail, /estimated total/);
  } else assert.match(detail, /estimated total/);
  assert.ok(!detail.includes('CAD $null'));
  assert.equal(JSON.parse(fs.readFileSync(current)).record_reference, previous.record_reference);
} finally {
  process.chdir(originalCwd);
  fs.rmSync(root, { recursive: true, force: true });
}
