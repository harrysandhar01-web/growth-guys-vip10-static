import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '../tools/independent-runner/node_modules/playwright/index.mjs';

const code = process.env.SITE_CODE;
const origins = { GROWTH10: 'https://growthguysgrowth10.ca', VIP10: 'https://growthguysvip10.ca' };
if (!origins[code] || process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_ACTOR !== 'harrysandhar01-web' || process.env.GITHUB_REF !== 'refs/heads/main') throw Error('owner_main_public_site_browser_required');
const origin = origins[code], out = path.resolve('private-results/public-browser');
fs.mkdirSync(out, { recursive: true });
const nonce = Date.now().toString();
const response = await fetch(origin + '/api/current-record.json?browser-readback=' + nonce, { headers: { 'Cache-Control': 'no-cache' }, redirect: 'error', signal: AbortSignal.timeout(15000) });
if (!response.ok) throw Error('public_record_readback_failed');
const current = await response.json();
if (current.code !== code || !current.record_reference || !current.observed_at || !current.evidence_url) throw Error('exact_public_site_record_required');
const localPrepared = JSON.parse(fs.readFileSync('.pages-deploy/api/current-record.json'));
for (const key of ['code', 'record_reference', 'observed_at', 'product_name', 'quantity', 'subtotal_cad', 'discount_cad', 'total_cad']) if (current[key] !== localPrepared[key]) throw Error('live_current_record_drift:' + key);
const routes = code === 'GROWTH10' ? ['/', '/growth10/', '/how-we-verify/', '/about/'] : ['/', '/vip10/', '/how-we-verify/', '/about-the-desk/'];
const receipt = { schemaVersion: 1, site: code, runId: process.env.GITHUB_RUN_ID, sourceRevision: process.env.GITHUB_SHA, startedAt: new Date().toISOString(), browser: null, currentReference: current.record_reference, originalObservedAt: current.observed_at, merchantContacted: false, acceptedRecordsModified: false, purchaseOrPaymentSubmitted: false, checks: [], status: 'incomplete' };
const browser = await chromium.launch({ headless: true });
receipt.browser = browser.version();
try {
  for (const [label, viewport] of [['mobile', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 1000 }]]) {
    const context = await browser.newContext({ viewport, permissions: ['clipboard-read', 'clipboard-write'] });
    const blocked = [];
    await context.route('**/*', route => {
      const u = new URL(route.request().url());
      if (u.origin === origin || ['data:', 'blob:'].includes(u.protocol)) return route.continue();
      blocked.push({ origin: u.origin, method: route.request().method() });
      return route.abort('blockedbyclient');
    });
    try {
      const page = await context.newPage();
      for (const route of routes) {
        const loaded = await page.goto(origin + route + '?browser-readback=' + nonce, { waitUntil: 'networkidle', timeout: 30000 });
        if (!loaded?.ok() || new URL(page.url()).origin !== origin) throw Error('public_browser_route_failed:' + route);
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
        if (data.h1.length !== 1 || !data.title || !data.description || data.canonical !== origin + route) throw Error('public_browser_metadata_failed:' + route);
        if (data.overflow) throw Error('public_browser_horizontal_overflow:' + label + ':' + route);
        if (route === '/' || route === '/' + code.toLowerCase() + '/') {
          for (const text of [code, current.product_name, current.total_cad, 'Verified at checkout']) if (!data.body.includes(text)) throw Error('public_browser_current_fact_missing:' + text);
          if (!data.links.some(a => a.href === current.evidence_url && a.height >= 44)) throw Error('public_browser_evidence_target_missing:' + route);
          if (code === 'VIP10' && current.record_reference === 'vip10-checkout-20261216052600-49727167244' && !data.body.includes('It does not visibly show VIP10 or a CAD $36.00 coupon line.')) throw Error('public_browser_evidence_limit_missing');
        }
        let copied = null;
        if (route === '/') {
          const button = page.getByRole('button', { name: /copy/i }).first();
          if (!await button.isVisible()) throw Error('public_browser_copy_control_missing');
          try {
            await button.click();
          } catch (error) {
            receipt.failure = { viewport: label, route, message: error.message, observedAt: new Date().toISOString() };
            fs.writeFileSync(path.join(out, label + '-failed-copy.html'), await page.content());
            receipt.captureAttempts = [];
            for (let attempt = 1; attempt <= 3; attempt++) {
              try {
                await page.screenshot({ path: path.join(out, label + '-failed-copy.png'), fullPage: true });
                receipt.captureAttempts.push({ attempt, at: new Date().toISOString(), status: 'original_capture_retained' });
                break;
              } catch (captureError) {
                receipt.captureAttempts.push({ attempt, at: new Date().toISOString(), status: 'capture_failed', message: captureError.message });
              }
            }
            throw error;
          }
          copied = await page.evaluate(() => navigator.clipboard.readText());
          if (copied !== code) throw Error('public_browser_copy_code_mismatch');
        }
        const filename = label + '-' + (route.replaceAll('/', '-') || 'home');
        fs.writeFileSync(path.join(out, filename + '.html'), await page.content());
        await page.screenshot({ path: path.join(out, filename + '.png'), fullPage: true });
        receipt.checks.push({ viewport: label, route, title: data.title, h1: data.h1[0], canonical: data.canonical, description: data.description, horizontalOverflow: data.overflow, copiedCode: copied, status: 'live_browser_passed', externalRequestsBlocked: blocked.length });
      }
    } finally { await context.close(); }
  }
  receipt.status = 'live_mobile_desktop_browser_passed';
} finally {
  await browser.close();
  receipt.completedAt = new Date().toISOString();
  fs.writeFileSync(path.join(out, 'public-browser-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
}
console.log(JSON.stringify(receipt));
