import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import assert from 'node:assert/strict';
import { spawnSync, spawn } from 'node:child_process';
import { sha256, SITE_DESTINATIONS } from '../lib/checkout-capture-package.mjs';
export const SOURCE_ROOTS = { vip10: (process.env.RUNNER_PROFILE === 'vip10' ? process.env.SITE_SOURCE_ROOT : null) || process.env.VIP10_SOURCE_ROOT || '/home/ubuntu/growthguys-content-cycle-2026-12-16/vip10-owner-source', growth10: (process.env.RUNNER_PROFILE === 'growth10' ? process.env.SITE_SOURCE_ROOT : null) || process.env.GROWTH10_SOURCE_ROOT || '/home/ubuntu/verification-repair-20261216/growth10' };
export const REVISION = '0123456789abcdef0123456789abcdef01234567';
export function json(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); return file; }
function crc32(b) { let crc = 0xffffffff; for (const byte of b) { crc ^= byte; for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const kind = Buffer.from(type), size = Buffer.alloc(4), crc = Buffer.alloc(4); size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([kind, data]))); return Buffer.concat([size, kind, data, crc]); }
/** Valid PNG unmistakably test-only; never merchant screenshot evidence. */
export function fixturePng() {
  const width = 96, height = 96, header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const pixels = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) { const start = y * (width * 3 + 1); pixels[start] = 0; for (let x = 0; x < width * 3; x++) pixels[start + 1 + x] = (x * 29 + y * 17) % 256; }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('tEXt', Buffer.from('Fixture\0ISOLATED FIXTURE ONLY - NOT MERCHANT VERIFICATION'.repeat(30))), chunk('IDAT', zlib.deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}
export function isolatedSite(root, profile) {
  const source = SOURCE_ROOTS[profile], destination = path.join(root, profile, 'site');
  fs.mkdirSync(destination, { recursive: true });
  for (const dir of ['scripts', 'public', '.github']) fs.cpSync(path.join(source, dir), path.join(destination, dir), { recursive: true });
  // Pages preparation verifies the exact immutable font provenance as well as
  // public binaries. Carry that real dependency into the isolated source copy.
  const fontProvenance = path.join('assets', profile + '-fonts');
  if (fs.existsSync(path.join(source, fontProvenance))) fs.cpSync(path.join(source, fontProvenance), path.join(destination, fontProvenance), { recursive: true });
  json(path.join(destination, 'ISOLATED_CHECKOUT_REHEARSAL.json'), { fixtureOnly: true, merchantVerification: false, ownerAcceptance: false, publicDeployment: false });
  // Isolated copy only: freeze a prior authoritative date so this fixed historical fixture remains repeatable.
  // Live owner confirmations are not confirmations of this synthetic checkout.
  // Remove them in the isolated copy only; source originals remain untouched.
  for (const relative of ['checkout-status.json', 'api/checkout-status.json', 'checkout-confirmation.json', 'api/checkout-confirmation.json']) fs.rmSync(path.join(destination, 'public', relative), {force: true});
  const removeSourceConfirmation = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) removeSourceConfirmation(filename);
      else if (entry.name === 'owner-confirmation.json') fs.rmSync(filename);
    }
  };
  const owners = path.join(destination, 'public/owner-records');
  if (fs.existsSync(owners)) removeSourceConfirmation(owners);
  const priorPath = path.join(destination, 'public/api/current-record.json'); const prior = JSON.parse(fs.readFileSync(priorPath)); prior.observed_at = '2026-12-01T00:00:00.000Z';
  for (const field of ['verification_date', 'verification_date_precision', 'checkout_confirmation']) delete prior[field];
  json(priorPath, prior);
  return destination;
}
export function captureFixture(root, profile, { quantity = profile === 'vip10' ? 1 : 2, observedAt = '2026-12-16T20:10:00.000Z' } = {}) {
  const code = SITE_DESTINATIONS[profile].code, dir = path.join(root, profile, 'fixture-capture'); fs.mkdirSync(dir, { recursive: true });
  const ms = Date.parse(observedAt), product = 'ISOLATED FIXTURE item - not merchant evidence';
  const visibleFacts = { scope: 'checkout', visibleText: { product: product + ' × ' + quantity, subtotal: 'Subtotal $100.00', codeDiscount: 'Coupon: ' + code.toLowerCase() + ' -$10.00', shipping: 'Shipping $20.00', tax: null, total: 'Total $108.00', paymentAdjustment: 'Interac e-Transfer discount -$2.00' }, missingFields: ['tax'] };
  const audit = Object.fromEntries(['billing_email', 'billing_phone', 'billing_first_name', 'billing_last_name', 'billing_address_1', 'billing_postcode', 'shipping_first_name', 'shipping_last_name', 'shipping_address_1', 'shipping_postcode'].map(k => [k, '']));
  const productUrl = 'https://growthguys.com/shop/isolated-fixture-item/';
  const html = '<!doctype html><html><head><title>ISOLATED FIXTURE ONLY</title></head><body><p>Not fresh merchant verification. Never publish.</p><table class="woocommerce-checkout-review-order-table"><tr class="cart_item"><td><a href="' + productUrl + '">' + visibleFacts.visibleText.product + '</a></td></tr>' + ['subtotal', 'codeDiscount', 'shipping', 'paymentAdjustment', 'total'].map((key, i) => '<tr class="' + ['cart-subtotal', 'cart-discount coupon-' + code.toLowerCase(), 'woocommerce-shipping-totals', 'fee', 'order-total'][i] + '"><td>' + visibleFacts.visibleText[key] + '</td></tr>').join('') + '</table>' + Object.keys(audit).map(k => '<input name="' + k + '" value="">').join('') + '<input type="radio" name="payment_method" value="gg_interac" checked="checked"><script>window.fixturePrivateToken="PRIVATE_FIXTURE_TOKEN"</script></body></html>\n';
  fs.writeFileSync(path.join(dir, 'fixture-original.png'), fixturePng()); fs.writeFileSync(path.join(dir, 'fixture-checkout.html'), html);
  json(path.join(dir, 'fixture-observation.json'), { profileId: profile, code, observedAt, observationType: 'checkout', checkoutVerified: true, visibleFacts });
  const source = file => ({ path: file, sha256: sha256(fs.readFileSync(path.join(dir, file))) });
  const raw = { schemaVersion: 2, fixture: 'isolated-fixture-only-not-merchant-verification', profileId: profile, code, observedAt, observationType: 'checkout', checkoutVerified: true, visibleFacts, productUrl, checkoutUrl: 'https://growthguys.com/checkout/',
    evidence: { ...source('fixture-original.png'), kind: 'original-screenshot', capturedAt: observedAt, transformed: false },
    sourceHtml: { ...source('fixture-checkout.html'), capturedAt: new Date(ms + 1000).toISOString() }, structuredObservation: source('fixture-observation.json'),
    provenance: { source: 'browser-runner', observationContext: 'GitHub Actions isolated anonymous Playwright context', anonymous: true, isolatedContext: true, githubActions: true, repository: SITE_DESTINATIONS[profile].repository, workflow: '.github/workflows/automated-checkout-accept.yml', runId: '123456789', runAttempt: '1', sourceRevision: REVISION },
    scope: { reached_checkout_payment_screen: true, ...Object.fromEntries(['personal_details_entered', 'contact_details_entered', 'identity_entered', 'address_entered', 'payment_details_entered', 'order_submitted', 'payment_submitted'].map(k => [k, false])) },
    form_value_audit: audit, payment_method_selected: true, payment_method: 'Interac e-Transfer', gateway: 'gg_interac', payment_method_changed: false,
    code_application: { code_entered: code, final_visible_code: code.toLowerCase(), input_capture_timestamp_ms: ms - 2000, apply_capture_timestamp_ms: ms - 1000, session_mode: 'independent', clean_cart_confirmed: true, no_prior_coupon_confirmed: true, clean_cart_capture_timestamp_ms: ms - 3000 }
  };
  const packagePath = json(path.join(dir, 'checkout-package.json'), raw); return { raw, dir, packagePath };
}
export function runSite(site, script, env = {}, args = [], expectSuccess = true) {
  const result = spawnSync(process.execPath, [path.join(site, 'scripts', script), ...args], { cwd: site, encoding: 'utf8', env: { ...process.env, CHECKOUT_REHEARSAL: 'isolated-fixture-only', ...env }, timeout: 120000, maxBuffer: 6 * 1024 * 1024 });
  if (expectSuccess) assert.equal(result.status, 0, script + ': ' + String(result.stderr || result.error || result.stdout).slice(-4500));
  return result;
}
export function mockGh(root, { run, artifacts, artifactZip }) {
  const dir = path.join(root, 'fixture-bin'); fs.mkdirSync(dir, { recursive: true });
  json(path.join(dir, 'run.json'), run); json(path.join(dir, 'artifacts.json'), artifacts);
  const gh = '#!/usr/bin/env node\nconst fs=require("node:fs");const p=require("node:path");const endpoint=process.argv[3]||"";fs.appendFileSync(p.join(__dirname,"api-calls.txt"),endpoint+"\\n");if(endpoint.endsWith("/zip")){process.stdout.write(fs.readFileSync(' + JSON.stringify(artifactZip) + '));}else if(endpoint.includes("/artifacts?")){process.stdout.write(fs.readFileSync(p.join(__dirname,"artifacts.json")));}else if(/actions\\/runs\\/\\d+$/.test(endpoint)){process.stdout.write(fs.readFileSync(p.join(__dirname,"run.json")));}else{process.exit(99);}\n';
  fs.writeFileSync(path.join(dir, 'gh'), gh, { mode: 0o700 });
  const git = '#!/usr/bin/env node\nconst fs=require("node:fs"),p=require("node:path");const a=process.argv.slice(2);fs.appendFileSync(p.join(__dirname,"git-calls.txt"),a.join(" ")+"\\n");if(a[0]==="rev-parse"&&["HEAD","origin/main"].includes(a[1]))console.log(process.env.GITHUB_SHA);else if(a[0]==="merge-base"&&a[1]==="--is-ancestor"&&(a[2]==='+JSON.stringify(REVISION)+'||a[2]===a[3])&&process.env.FIXTURE_UNRELATED_SHA!=="true")process.exit(0);else process.exit(1);\n';
  fs.writeFileSync(path.join(dir, 'git'), git, { mode: 0o700 }); return dir;
}
export function apiFixture(profile, workflowName = 'Automated checkout acceptance (nonpublishing)', artifactName = 'automated-checkout-acceptance') {
  const repository = SITE_DESTINATIONS[profile].repository;
  const run = { id: 123456789, repository: { full_name: repository }, head_repository: { full_name: repository }, status: 'completed', conclusion: 'success', path: '.github/workflows/automated-checkout-accept.yml', name: workflowName, event: 'schedule', head_branch: 'main', actor: { login: 'harrysandhar01-web' }, triggering_actor: { login: 'harrysandhar01-web' }, head_sha: REVISION };
  const artifacts = { total_count: 1, artifacts: [{ id: 987654321, name: artifactName, expired: false, size_in_bytes: 10000, workflow_run: { id: run.id, head_sha: REVISION, head_branch: 'main' } }] };
  return { run, artifacts };
}
export function buildArtifact(site, zip, files) {
  fs.mkdirSync(path.dirname(zip), { recursive: true });
  const result = spawnSync('python3', ['-c', 'import zipfile,sys,pathlib,json\nwith zipfile.ZipFile(sys.argv[2],"w",zipfile.ZIP_DEFLATED) as z:\n for p in json.loads(sys.argv[3]):\n  z.write(pathlib.Path(sys.argv[1])/p,p)\n', site, zip, JSON.stringify(files)], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); return zip;
}
export async function localhostReadback(projection, expected) {
  const root = path.resolve(projection);
  const server = http.createServer((req, res) => {
    let url; try { url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); } catch { res.writeHead(400).end(); return; }
    let file = path.resolve(root, '.' + url);
    if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.setHeader('Cache-Control', 'no-store'); res.writeHead(200); fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const rows = [];
  try {
    const routes = ['/', '/index.html', '/' + expected.code.toLowerCase() + '/', '/' + expected.code.toLowerCase(), '/' + expected.code.toLowerCase() + '/index.html', '/verification-archive/', '/verification-history/', '/verification-feed.json', '/api/verification-feed.json', '/api/current-record.json', '/api/current-record', '/owner-records/current.json', '/feed.xml', '/sitemap.xml', expected.record_url, expected.record_url + 'record.json', expected.evidence_url];
    for (const route of routes) for (const cacheBusted of [false, true]) {
      const response = await fetch(origin + route + (cacheBusted ? '?fixture-readback=1' : ''), { signal: AbortSignal.timeout(5000), redirect: 'error' }); assert.equal(response.status, 200, route);
      const bytes = Buffer.from(await response.arrayBuffer()); let local = path.resolve(root, '.' + route); if (fs.statSync(local).isDirectory()) local = path.join(local, 'index.html');
      assert.equal(sha256(bytes), sha256(fs.readFileSync(local)), route + ' exact local projected bytes');
      if (route === '/api/current-record.json') { const record = JSON.parse(bytes); for (const field of ['code', 'record_reference', 'observed_at', 'product_name', 'quantity', 'subtotal_cad', 'discount_cad', 'shipping_cad', 'currency_fee_discount_cad', 'total_cad']) assert.equal(record[field], expected[field]); for (const field of ['evidence_event_key', 'source_record_reference', 'evidence_sha256', 'browser_route', 'owner']) assert.equal(Object.hasOwn(record, field), false); }
      if (route === '/') assert.ok(bytes.toString().includes(expected.record_reference) && bytes.toString().includes(expected.product_name) && bytes.toString().includes(expected.total_cad));
      if (route === expected.evidence_url) assert.equal(sha256(bytes), expected.evidence_sha256);
      rows.push({ route, cacheBusted, status: 'fixture_local_bytes_match' });
    }
    return { status: 'isolated_localhost_fixture_readback_passed', origin, checks: rows, merchantVerification: false, ownerPublicAcceptance: false, productionPublicationConfirmed: false };
  } finally { await new Promise(resolve => server.close(resolve)); }
}
