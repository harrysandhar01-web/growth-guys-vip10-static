import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { merchantFixture } from './checkout-merchant-fixture.mjs';
import { runCheckout } from '../../scripts/independent-checkout-runner.mjs';
import { executeWithRecovery } from '../../scripts/execute-checkout-with-recovery.mjs';
import { prepareCheckoutHandoff, SITE_DESTINATIONS, sha256 } from '../../lib/checkout-capture-package.mjs';
import { captureFixture, runSite, REVISION, json, localhostReadback } from '../checkout-rehearsal-fixtures.mjs';

export const PROFILES = ['growth10', 'vip10'];
export const roots = { growth10: process.env.GROWTH10_SOURCE_ROOT, vip10: process.env.VIP10_SOURCE_ROOT };
export const playwrightModule = process.env.RUNNER_TEST_PLAYWRIGHT_MODULE;
export function isolatedSource(root, profile, origin) {
  const site = path.join(root, 'isolated-site'); fs.mkdirSync(site, { recursive: true });
  for (const name of ['scripts', 'public', '.github']) fs.cpSync(path.join(roots[profile], name), path.join(site, name), { recursive: true, preserveTimestamps: true });
  const font = path.join('assets', profile + '-fonts');
  if (fs.existsSync(path.join(roots[profile], font))) fs.cpSync(path.join(roots[profile], font), path.join(site, font), { recursive: true, preserveTimestamps: true });
  json(path.join(site, 'ISOLATED_CHECKOUT_REHEARSAL.json'), { fixtureOnly: true, productionMerchantContacted: false, merchantVerification: false, ownerAcceptance: false, publicDeployment: false, merchantOrigin: origin });
  return site;
}
export async function inRehearsal(site, action) {
  const cwd = process.cwd(), old = process.env.CHECKOUT_REHEARSAL;
  process.chdir(site); process.env.CHECKOUT_REHEARSAL = 'isolated-fixture-only';
  try { return await action(); } finally { process.chdir(cwd); if (old === undefined) delete process.env.CHECKOUT_REHEARSAL; else process.env.CHECKOUT_REHEARSAL = old; }
}
function faultModule(root, fault) {
  const file = path.join(root, 'TEST-ONLY-failure-injection.mjs'), marker = path.join(root, 'injection-count.txt');
  // Wrapping the installed pinned module changes no merchant configuration. The
  // runner permits this override ONLY with RUNNER_FIXTURE=true and localhost URLs.
  fs.writeFileSync(file, `import fs from 'node:fs';import {chromium as real} from ${JSON.stringify(pathToFileURL(playwrightModule).href)};
const marker=${JSON.stringify(marker)},fault=${JSON.stringify(fault)};
function count(){const n=fs.existsSync(marker)?Number(fs.readFileSync(marker)):0;fs.writeFileSync(marker,String(n+1));return n+1;}
export const chromium={launch:async options=>{const browser=await real.launch(options);const newContext=browser.newContext.bind(browser);
browser.newContext=async options=>{const context=await newContext(options),newPage=context.newPage.bind(context);
context.newPage=async()=>{const page=await newPage(),goto=page.goto.bind(page),shot=page.screenshot.bind(page);
page.goto=async(url,options)=>{if(fault==='crash'&&new URL(url).pathname==='/checkout/'&&count()===1){await browser.close();throw Error('browser disconnected during controlled localhost navigation');}return goto(url,options);};
page.screenshot=async options=>{if(fault==='screenshot'&&count()<=4)throw Error('Timeout controlled screenshot failure');if(fault==='screenshot-exhausted'){count();throw Error('Timeout controlled screenshot failure');}return shot(options);};return page;};return context;};return browser;}};\n`);
  return file;
}
export async function browserCapture(root, profile, fault = null, fixtureOptions = {}) {
  fs.mkdirSync(root, { recursive: true });
  const fixture = await merchantFixture({ code: profile.toUpperCase(), ...fixtureOptions });
  const env = { RUNNER_PROFILE: profile, RUNNER_DATE: '2026-12-17', RUNNER_LIVE: 'true', RUNNER_FIXTURE: 'true', RUNNER_PLAYWRIGHT_MODULE: fault ? faultModule(root, fault) : playwrightModule,
    RUNNER_OUTPUT: path.join(root, 'original-capture'), RUNNER_STATE_DIR: path.join(root, 'stable-state'), CURRENT_RECORD_URL: fixture.origin + '/current',
    MERCHANT_CART_URL: fixture.origin + '/cart/', MERCHANT_CHECKOUT_URL: fixture.origin + '/checkout/', MERCHANT_PRODUCTS_JSON: JSON.stringify([{ url: fixture.origin + '/shop/alternative/' }]) };
  try {
    const result = await executeWithRecovery(env, runCheckout, async () => {});
    assert.equal(fixture.calls.orders, 0); assert.equal(fixture.calls.payments, 0);
    return { root, profile, env, fixture, result, close: () => fixture.close() };
  } catch (error) { await fixture.close(); throw error; }
}
export async function validateBrowserCapture(f) {
  assert.equal(f.result.status, 'handoff_ready', JSON.stringify(f.result));
  const site = isolatedSource(f.root, f.profile, f.fixture.origin), currentFile = path.join(site, 'public/api/current-record.json'), current = fs.readFileSync(currentFile);
  const handoff = await inRehearsal(site, () => prepareCheckoutHandoff({ capturePackage: f.result.packagePath, profile: f.profile, siteSourceRoot: site, output: path.join(f.root, 'validated-handoff') }));
  assert.equal(handoff.status, 'isolated_fixture_only', handoff.reason); assert.equal(handoff.captureValidated, true);
  assert.equal(handoff.ownerAccepted, false); assert.equal(handoff.publicationAuthorized, false);
  assert.deepEqual(fs.readFileSync(currentFile), current);
  const raw = JSON.parse(fs.readFileSync(f.result.packagePath));
  assert.equal(raw.fixture, true); assert.equal(raw.provenance.githubActions, false);
  assert.equal(raw.evidence.transformed, false); assert.equal(raw.provenance.runId, null);
  return { site, handoff, raw };
}
/** Separate COMPATIBILITY fixture. It uses a real screenshot of a localhost HTML
 * fixture, but simulated workflow/acceptance metadata. Never convert the honest
 * runCheckout package above into this shape, never claim production acceptance.
 */
export async function publisherFixture(root, profile) {
  const site = isolatedSource(root, profile, 'http://127.0.0.1'), captured = captureFixture(root, profile, { quantity: 1, observedAt: new Date().toISOString() });
  const html = fs.readFileSync(path.join(captured.dir, captured.raw.sourceHtml.path));
  const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end(html); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { chromium } = await import(pathToFileURL(playwrightModule).href), browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext(); await context.route('**/*', route => { const url = new URL(route.request().url()); return url.hostname === '127.0.0.1' ? route.continue() : route.abort(); });
    const page = await context.newPage(); await page.goto('http://127.0.0.1:' + server.address().port);
    await page.screenshot({ path: path.join(captured.dir, captured.raw.evidence.path), fullPage: true });
    const observedAt = new Date().toISOString();
    captured.raw.observedAt = observedAt; captured.raw.evidence.capturedAt = observedAt;
    captured.raw.sourceHtml.capturedAt = observedAt;
    const structuredPath = path.join(captured.dir, captured.raw.structuredObservation.path);
    const structured = JSON.parse(fs.readFileSync(structuredPath)); structured.observedAt = observedAt; json(structuredPath, structured);
    captured.raw.structuredObservation.sha256 = sha256(fs.readFileSync(structuredPath));
    captured.raw.evidence.sha256 = sha256(fs.readFileSync(path.join(captured.dir, captured.raw.evidence.path))); json(captured.packagePath, captured.raw);
    json(path.join(root, 'COMPATIBILITY_FIXTURE_NOT_ACCEPTANCE.json'), { fixtureOnly: true, productionMerchantContacted: false, actualLocalhostScreenshotCapturedAt: observedAt,
      htmlSource: 'explicit test HTML, not merchant source', couponAndWorkflowMetadata: 'simulated compatibility inputs, not browser merchant actions', productionAcceptance: false });
  } finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  const output = path.join(root, 'compatibility-handoff');
  const handoff = await inRehearsal(site, () => prepareCheckoutHandoff({ capturePackage: captured.packagePath, profile, siteSourceRoot: site, output }));
  assert.equal(handoff.captureValidated, true, handoff.reason);
  const pkg = JSON.parse(fs.readFileSync(handoff.packagePath)), evidenceDir = 'public/evidence/' + pkg.event_key;
  fs.cpSync(path.dirname(handoff.packagePath), path.join(site, evidenceDir), { recursive: true, preserveTimestamps: true });
  const packagePath = evidenceDir + '/checkout-package.json', validationPath = evidenceDir + '/official-validator-receipt.json';
  const env = { SITE_PROFILE: profile, CHECKOUT_REHEARSAL: 'isolated-fixture-only', GITHUB_ACTIONS: 'true', GITHUB_ACTOR: 'harrysandhar01-web', GITHUB_REF: 'refs/heads/main', GITHUB_REPOSITORY: SITE_DESTINATIONS[profile].repository, GITHUB_RUN_ID: '555555555', GITHUB_SHA: REVISION,
    OWNER_CONFIRMED: 'true', OWNER_REASON: 'ISOLATED COMPATIBILITY FIXTURE ONLY - simulated identity; not real acceptance', ACCEPTANCE_RUN_ID: '123456789', ACCEPTANCE_SOURCE_REVISION: REVISION, ACCEPTANCE_WORKFLOW_NAME: 'Owner accepted checkout evidence (nonpublishing)', ACCEPTANCE_ARTIFACT_NAME: 'checkout-acceptance-receipt',
    EVIDENCE_PACKAGE: packagePath, VALIDATION_RECEIPT: validationPath, PRIVATE_CAPTURE_ROOT: handoff.privateCaptureRoot, ACCEPTANCE_RECEIPT: 'operations/fixture-acceptance.json' };
  runSite(site, 'validate-checkout-evidence.mjs', env, [packagePath, validationPath]);
  runSite(site, 'accept-checkout-evidence.mjs', env); runSite(site, 'verify-checkout-acceptance.mjs', env);
  const artifact = 'operations/fixture-exact-artifact.json'; fs.copyFileSync(path.join(site, env.ACCEPTANCE_RECEIPT), path.join(site, artifact));
  runSite(site, 'verify-acceptance-artifact.mjs', env, [env.ACCEPTANCE_RECEIPT, artifact, profile, packagePath]);
  const immutableFiles = [path.join(site, packagePath), path.join(site, evidenceDir, pkg.original_screenshot.path), path.join(site, evidenceDir, pkg.source_excerpt.path), ...fs.readdirSync(handoff.privateCaptureRoot).map(name => path.join(handoff.privateCaptureRoot, name)).filter(file => fs.lstatSync(file).isFile())];
  return { root, site, profile, captured, handoff, pkg, env, packagePath, immutableFiles, acceptanceReceipt: path.join(site, env.ACCEPTANCE_RECEIPT) };
}
export async function projectReadback(f) {
  runSite(f.site, 'sanitize-automated-checkout-tree.mjs', f.env, ['public', '.pages-deploy']);
  const expected = JSON.parse(fs.readFileSync(path.join(f.site, 'public/api/current-record.json')));
  return localhostReadback(path.join(f.site, '.pages-deploy'), expected);
}
