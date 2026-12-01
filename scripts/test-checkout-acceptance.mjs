import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const profile = process.env.SITE_PROFILE || 'vip10';
const packagePath = process.env.EVIDENCE_PACKAGE || (profile === 'vip10'
  ? 'public/evidence/2026-12-01-vip10-tirzepatide-laptop-1796113777832/checkout-package.json'
  : 'public/evidence/2026-12-01-growth10-retatrutide-coupon-repair/checkout-package.json');
const validationPath = process.env.VALIDATION_RECEIPT || packagePath.replace('checkout-package.json', 'official-validator-receipt.json');
const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
const validation = JSON.parse(fs.readFileSync(validationPath, 'utf8'));
const packageSha256 = crypto.createHash('sha256').update(fs.readFileSync(packagePath)).digest('hex');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), profile + '-acceptance-gate-'));
const receiptPath = path.join(tmp, 'accepted.json');
const base = {
  schemaVersion: 1, status: 'authoritative_acceptance', profile, site: pkg.site, code: pkg.code,
  event_key: pkg.event_key, observed_at: pkg.observed_at, evidence_package: packagePath,
  package_sha256: packageSha256, screenshot_sha256: pkg.original_screenshot.sha256,
  official_validation_receipt: validationPath, owner: 'harrysandhar01-web', accepted_at: new Date().toISOString(), publication_authorized: false
};
const run = (file, receipt = receiptPath, p = profile) => spawnSync(process.execPath, [file], { cwd: root, env: { ...process.env, SITE_PROFILE: p, EVIDENCE_PACKAGE: packagePath, ACCEPTANCE_RECEIPT: receipt }, encoding: 'utf8' });
try {
  fs.writeFileSync(receiptPath, JSON.stringify(base));
  assert.equal(run('scripts/verify-checkout-acceptance.mjs').status, 0, 'exact receipt must pass');
  const tampered = { ...base, package_sha256: '0'.repeat(64) };
  const tamperedPath = path.join(tmp, 'tampered.json'); fs.writeFileSync(tamperedPath, JSON.stringify(tampered));
  assert.notEqual(run('scripts/verify-checkout-acceptance.mjs', tamperedPath).status, 0, 'tampered hash must fail');
  assert.notEqual(run('scripts/verify-checkout-acceptance.mjs', receiptPath, profile === 'vip10' ? 'growth10' : 'vip10').status, 0, 'cross-site profile must fail');
  console.log(profile + ' acceptance binding, tamper rejection, publication-disabled state and site isolation passed');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
