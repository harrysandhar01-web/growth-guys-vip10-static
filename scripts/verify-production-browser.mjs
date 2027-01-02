import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { chromium } from '../tools/independent-runner/node_modules/playwright/index.mjs';
import { captureWithRetries, inspectPage } from './test-production-browser-isolated.mjs';

const origins = { GROWTH10: 'https://growthguysgrowth10.ca', VIP10: 'https://growthguysvip10.ca' };
const ownerMain = () => process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_ACTOR === 'harrysandhar01-web' && process.env.GITHUB_REF === 'refs/heads/main';

// Additive evidence only: unused unicode subsets may legitimately stay unloaded.
// Do not infer actual face loading from a computed font-family declaration.
export async function recordFontEvidence(page, blockedRequests = []) {
  await page.evaluate(() => document.fonts.ready);
  const evidence = await page.evaluate(() => ({
    fontFaceSetStatus: document.fonts.status,
    faces: [...document.fonts].map(face => ({ family: face.family, style: face.style, weight: face.weight, stretch: face.stretch, display: face.display, unicodeRange: face.unicodeRange, status: face.status })),
    localResources: performance.getEntriesByType('resource').filter(entry => {
      const url = new URL(entry.name);
      return url.origin === location.origin && url.pathname.startsWith('/assets/fonts/vip10/');
    }).map(entry => ({ url: entry.name, initiatorType: entry.initiatorType, duration: entry.duration, transferSize: entry.transferSize, encodedBodySize: entry.encodedBodySize, decodedBodySize: entry.decodedBodySize })),
    googleFontResourceAttempts: performance.getEntriesByType('resource').filter(entry => ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(new URL(entry.name).hostname)).map(entry => entry.name)
  }));
  evidence.blockedGoogleFontAttempts = blockedRequests.filter(request => ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(new URL(request.url).hostname));
  evidence.googleFontAttemptCount = evidence.googleFontResourceAttempts.length + evidence.blockedGoogleFontAttempts.length;
  return evidence;
}

export async function verifyProductionBrowser(options = {}) {
  const code = options.code || process.env.SITE_CODE;
  const isolated = options.isolated === true;
  if (!origins[code] || (!isolated && !ownerMain())) throw Error('owner_main_public_site_browser_required');
  const origin = options.origin || origins[code];
  const u = new URL(origin);
  if (isolated ? u.protocol !== 'http:' || u.hostname !== '127.0.0.1' || u.pathname !== '/' : origin !== origins[code]) throw Error('exact_public_or_isolated_loopback_origin_required');
  const canonicalOrigin = isolated ? origins[code] : origin;
  const out = path.resolve(options.output || 'private-results/public-browser');
  const preparedRoot = path.resolve(options.preparedRoot || '.pages-deploy');
  fs.mkdirSync(out, { recursive: true });
  const playwrightVersion = JSON.parse(fs.readFileSync(new URL('../tools/independent-runner/node_modules/playwright/package.json', import.meta.url))).version;
  if (playwrightVersion !== '1.56.1') throw Error('exact_Playwright_1.56.1_required');
  const nonce = Date.now().toString();
  const response = await fetch(origin + '/api/current-record.json?browser-readback=' + nonce, { headers: { 'Cache-Control': 'no-cache' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error('public_record_readback_failed');
  const current = await response.json();
  if (current.code !== code || !current.record_reference || !current.observed_at || !current.evidence_url) throw Error('exact_public_site_record_required');
  const localPrepared = JSON.parse(fs.readFileSync(path.join(preparedRoot, 'api/current-record.json')));
  for (const key of ['code', 'record_reference', 'observed_at', 'product_name', 'quantity', 'subtotal_cad', 'discount_cad', 'total_cad']) if (current[key] !== localPrepared[key]) throw Error('live_current_record_drift:' + key);
  const routes = code === 'GROWTH10' ? ['/', '/growth10/', '/how-we-verify/', '/about/'] : ['/', '/vip10/', '/how-we-verify/', '/about-the-desk/'];
  const receipt = { schemaVersion: 1, site: code, runId: process.env.GITHUB_RUN_ID, sourceRevision: process.env.GITHUB_SHA, startedAt: new Date().toISOString(), browser: null, currentReference: current.record_reference, originalObservedAt: current.observed_at, merchantContacted: false, acceptedRecordsModified: false, purchaseOrPaymentSubmitted: false, checks: [], status: 'incomplete', executionMode: isolated ? 'prepared_Pages_localhost_isolated_not_live' : 'owner_main_live_public_site', scope: { routes, viewports: ['mobile390', 'desktop1440'], notFullSiteAudit: true, notFullAccessibilityAudit: true }, playwrightVersion, blockedExternalRequests: [], captureAttempts: [] };
  const browser = await chromium.launch({ headless: true });
  receipt.browser = browser.version();
  try {
    for (const [label, viewport] of [['mobile', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 1000 }]]) {
      const context = await browser.newContext({ viewport, permissions: ['clipboard-read', 'clipboard-write'], serviceWorkers: 'block' });
      const blocked = [];
      let activeRoute = null;
      await context.route('**/*', route => {
        const request = route.request(), destination = new URL(request.url());
        if (destination.origin === origin || ['data:', 'blob:'].includes(destination.protocol)) return route.continue();
        const item = { viewport: label, route: activeRoute, url: destination.href, origin: destination.origin, method: request.method(), resourceType: request.resourceType(), navigation: request.isNavigationRequest(), status: 'blocked_before_network' };
        blocked.push(item); receipt.blockedExternalRequests.push(item);
        return route.abort('blockedbyclient');
      });
      await context.routeWebSocket('**/*', socket => {
        const item = { viewport: label, route: activeRoute, url: socket.url(), origin: new URL(socket.url()).origin, method: 'WEBSOCKET', status: 'blocked_before_network' };
        blocked.push(item); receipt.blockedExternalRequests.push(item);
        socket.close();
      });
      try {
        const page = await context.newPage();
        for (const route of routes) {
          activeRoute = route;
          const blockedAtStart = blocked.length;
          const filename = label + '-' + (route.replaceAll('/', '-') || 'home');
          const loaded = await page.goto(origin + route + '?browser-readback=' + nonce, { waitUntil: 'networkidle', timeout: 30000 });
          if (!loaded?.ok() || new URL(page.url()).origin !== origin) throw Error('public_browser_route_failed:' + route);
          const servedHtmlSha256 = createHash('sha256').update(await loaded.body()).digest('hex');
          const data = await page.evaluate(() => ({
            title: document.title,
            h1: [...document.querySelectorAll('h1')].map(e => e.innerText.trim()),
            description: document.querySelector('meta[name="description"]')?.content,
            canonical: document.querySelector('link[rel="canonical"]')?.href,
            publisherSchemas: [...document.querySelectorAll('script[type="application/ld+json"]')].flatMap(e => { try { const x = JSON.parse(e.textContent); return x['@graph'] || [x]; } catch { return []; } }),
            body: document.body.innerText,
            overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
            links: [...document.querySelectorAll('a[href]')].map(e => ({ href: e.getAttribute('href'), height: e.getBoundingClientRect().height }))
          }));
          if (data.h1.length !== 1 || !data.title || !data.description || data.canonical !== canonicalOrigin + route) throw Error('public_browser_metadata_failed:' + route);
          if (data.overflow) throw Error('public_browser_horizontal_overflow:' + label + ':' + route);
          if (route === '/' || route === '/' + code.toLowerCase() + '/') {
            for (const text of [code, current.product_name, current.total_cad, 'Verified at checkout']) if (!data.body.includes(text)) throw Error('public_browser_current_fact_missing:' + text);
            if (!data.links.some(a => a.href === current.evidence_url && a.height >= 44)) throw Error('public_browser_evidence_target_missing:' + route);
            if (code === 'VIP10' && current.record_reference === 'vip10-checkout-20261216052600-49727167244' && !data.body.includes('It does not visibly show VIP10 or a CAD $36.00 coupon line.')) throw Error('public_browser_evidence_limit_missing');
          }
          // Preserve the original copy test separately from the exhaustive inventory probes.
          let copied = null;
          if (route === '/') {
            const button = page.getByRole('button', { name: /copy/i }).first();
            if (!await button.isVisible()) throw Error('public_browser_copy_control_missing');
            try { await button.click(); }
            catch (error) {
              receipt.failure = { viewport: label, route, message: error.message, observedAt: new Date().toISOString(), beforeBounds: await button.boundingBox() };
              await captureWithRetries(page, out, label + '-failed-copy', receipt.captureAttempts, { viewport: label, route });
              throw error;
            }
            copied = await page.evaluate(() => navigator.clipboard.readText());
            if (copied !== code) throw Error('public_browser_copy_code_mismatch');
          }
          // Reload after the legacy click so the added inventory preserves pristine labels/state.
          await page.goto(origin + route + '?browser-readback=' + nonce, { waitUntil: 'networkidle', timeout: 30000 });
          const fontEvidence = await recordFontEvidence(page, blocked.slice(blockedAtStart));
          const extended = await inspectPage(page, { code, origin, routes, output: out, stem: filename, captureAttempts: receipt.captureAttempts });
          if (!await captureWithRetries(page, out, filename, receipt.captureAttempts, { viewport: label, route })) throw Error('public_browser_screenshot_capture_failed:' + label + ':' + route);
          receipt.checks.push({ viewport: label, route, title: data.title, h1: data.h1[0], canonical: data.canonical, description: data.description, horizontalOverflow: data.overflow, copiedCode: copied, status: isolated ? 'localhost_prepared_browser_passed' : 'live_browser_passed', externalRequestsBlocked: blocked.length, routeExternalRequestsBlocked: blocked.length - blockedAtStart, blockedExternalRequests: blocked.slice(blockedAtStart), servedHtmlSha256, preparedRoot: isolated ? preparedRoot : undefined, extended, fontEvidence });
          fs.writeFileSync(path.join(out, 'public-browser-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
          console.log(JSON.stringify({ site: code, viewport: label, route, legacyStatus: receipt.checks.at(-1).status, extendedStatus: extended.status, counts: extended.counts }));
        }
      } finally { await context.close(); }
    }
    const failed = receipt.checks.filter(x => x.extended.counts.failures > 0);
    receipt.extendedStatus = failed.length ? 'extended_checks_failed' : 'extended_checks_passed_with_advisories_or_indeterminate';
    // Keep existing successful live status strings for the original eight checks.
    receipt.legacyStatus = isolated ? 'localhost_mobile_desktop_browser_passed' : 'live_mobile_desktop_browser_passed';
    receipt.status = failed.length ? 'extended_public_browser_checks_failed' : receipt.legacyStatus;
    if (failed.length) throw Error('extended_public_browser_checks_failed:' + failed.map(x => x.viewport + ':' + x.route).join(','));
  } catch (error) {
    receipt.failure ||= { message: error.message, observedAt: new Date().toISOString() };
    throw error;
  } finally {
    await browser.close();
    receipt.completedAt = new Date().toISOString();
    fs.writeFileSync(path.join(out, 'public-browser-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  }
  console.log(JSON.stringify({ site: code, status: receipt.status, checks: receipt.checks.length, receipt: path.join(out, 'public-browser-receipt.json') }));
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  verifyProductionBrowser().catch(error => { console.error(error.stack); process.exitCode = 1; });
}
