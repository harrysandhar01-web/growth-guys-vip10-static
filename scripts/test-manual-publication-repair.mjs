import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vip10-manual-repair-'));
const originalCwd = process.cwd();
try {
  for (const dir of ['public', 'scripts']) fs.cpSync(dir, path.join(root, dir), { recursive: true });
  process.chdir(root);
  const currentPath = path.join(root, 'public/api/current-record.json');
  const previous = JSON.parse(fs.readFileSync(currentPath, 'utf8'));
  delete previous.evidence_event_key;
  delete previous.source_record_reference;
  delete previous.timestamp_precision;
  delete previous.timestamp_uncertainty;
  fs.writeFileSync(currentPath, JSON.stringify(previous, null, 2) + '\n');
  fs.rmSync(path.join(root, 'public/verification-feed.json'));

  const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(previous.observed_at)).map(part => [part.type, part.value]));
  const observedEastern = `${dateParts.year}-${dateParts.month}-${dateParts.day} ${dateParts.hour}:${dateParts.minute}`;
  const result = spawnSync(process.execPath, ['scripts/owner-manual-publish.mjs'], {
    cwd: root,
    env: {
      ...process.env, SITE_PROFILE: 'vip10', GITHUB_ACTOR: 'harrysandhar01-web', OWNER_CONFIRMED: 'true',
      PUBLICATION_MODE: 'correction', OBSERVATION_SCOPE: 'checkout-payment-screen',
      OWNER_REASON: 'Repair accepted record metadata only', OBSERVED_EASTERN: observedEastern,
      OBSERVED_ISO: previous.observed_at, EVIDENCE_URL: previous.evidence_url || '',
      PRODUCT_NAME: previous.product_name || previous.product || '',
      CART_SUBTOTAL: previous.cart_subtotal || previous.subtotal_cad || '',
      DISCOUNT_AMOUNT: previous.discount_amount || previous.discount_cad || '',
      DISPLAYED_TOTAL: previous.observed_total || previous.total_cad || '',
      DISPLAYED_SHIPPING: previous.shipping_cad || '', PAYMENT_ADJUSTMENT: previous.currency_fee_discount_cad || '',
      PAYMENT_ADJUSTMENT_LABEL: previous.payment_adjustment_label || '', BITCOIN_ADJUSTMENT: previous.bitcoin_adjustment_cad || '0.00',
    }, encoding: 'utf8',
  });
  assert.notEqual(result.status, 0, 'missing required feed must fail closed');
  assert.match(result.stderr, /DOWNSTREAM_REPAIR_REQUIRED public_projection/);
  const repaired = JSON.parse(fs.readFileSync(currentPath, 'utf8'));
  assert.deepEqual(repaired, previous, 'required projection failure must not write a partial current record');
  assert.equal(fs.existsSync(path.join(root, 'public/owner-records', 'vip10-owner-' + previous.observed_at.replace(/[-:TZ.]/g, '').slice(0,14) + '-manual')), false);
  console.log('VIP10 missing required projection failed without a partial record or invented evidence identity');
} finally {
  process.chdir(originalCwd);
  fs.rmSync(root, { recursive: true, force: true });
}
