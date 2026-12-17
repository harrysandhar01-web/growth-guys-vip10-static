import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chromium } from '../tools/independent-runner/node_modules/playwright/index.mjs';
import { recordFontEvidence } from './verify-production-browser.mjs';

// Local font proof only. All external HTTP/WebSocket requests are blocked.
// Optional baseline uses exact pinned original Google response/binaries via
// Playwright fulfill: it never sends those requests to Google or a merchant.
const root = path.resolve(process.argv[2] || '.pages-deploy');
const baseline = process.argv[3] ? path.resolve(process.argv[3]) : null;
const output = path.resolve(process.env.FONT_BROWSER_OUTPUT || 'private-results/font-browser');
const manifest = JSON.parse(fs.readFileSync(new URL('./vip10-fonts/manifest.json', import.meta.url)));
const originalCss = fs.readFileSync(new URL('./vip10-fonts/google-original.css', import.meta.url));
const sha = raw => createHash('sha256').update(raw).digest('hex');
const routes = ['/', '/vip10/', '/how-we-verify/', '/about-the-desk/'];
const viewports = [['mobile', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 1000 }]];
execFileSync('python3', ['-B', new URL('./self-host-current-fonts.py', import.meta.url).pathname, '--public-dir', root, '--check']);
fs.mkdirSync(output, { recursive: true });
let servingRoot = root;
const server = http.createServer((req, res) => {
  if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end();
  let file;
  try { file = path.resolve(servingRoot, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname)); }
  catch { return res.writeHead(400).end(); }
  if (file !== servingRoot && !file.startsWith(servingRoot + path.sep)) return res.writeHead(403).end();
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return res.writeHead(404).end();
  if (!fs.realpathSync(file).startsWith(fs.realpathSync(servingRoot) + path.sep)) return res.writeHead(403).end();
  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4' };
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).pipe(res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ headless: true });
const receipt = { schemaVersion: 1, scope: 'four_routes_two_viewports_local_only_not_live_or_CWV', merchantContacted: false, externalNetworkAllowed: false, browser: browser.version(), checks: [], status: 'incomplete', originalCssSha256: sha(originalCss), baseline: baseline ? 'pinned_original_google_response_fulfilled_locally_no_external_network' : null };

async function capture(route, viewport, mode) {
  servingRoot = mode === 'baseline' ? baseline : root;
  const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
  const blocked = [], fulfilled = [], responses = [], tasks = [];
  await context.route('**/*', async intercepted => {
    const request = intercepted.request(), url = new URL(request.url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return intercepted.continue();
    if (mode === 'baseline') {
      if (url.href === manifest.source.source_url) {
        fulfilled.push({ url: url.href, kind: 'original_css', sha256: sha(originalCss) });
        return intercepted.fulfill({ contentType: 'text/css', body: originalCss });
      }
      const binary = manifest.binaries.find(row => row.url === url.href);
      if (binary) {
        const body = fs.readFileSync(path.join(root, binary.path));
        assert.equal(sha(body), binary.sha256);
        fulfilled.push({ url: url.href, kind: 'original_binary', sha256: sha(body) });
        return intercepted.fulfill({ contentType: 'font/woff2', headers: { 'Access-Control-Allow-Origin': '*' }, body });
      }
    }
    blocked.push({ url: url.href, resourceType: request.resourceType(), navigation: request.isNavigationRequest() });
    return intercepted.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*', socket => { blocked.push({ url: socket.url(), resourceType: 'websocket' }); socket.close(); });
  const page = await context.newPage();
  page.on('response', response => {
    if (new URL(response.url()).origin !== origin || !new URL(response.url()).pathname.startsWith('/assets/fonts/vip10/')) return;
    tasks.push((async () => {
      const body = await response.body();
      responses.push({ path: new URL(response.url()).pathname.slice(1), status: response.status(), bytes: body.length, sha256: sha(body) });
    })());
  });
  try {
    const loaded = await page.goto(origin + route, { waitUntil: 'networkidle' });
    assert.ok(loaded.ok());
    await page.evaluate(() => document.fonts.ready);
    const fontEvidence = await recordFontEvidence(page, blocked);
    const layout = await page.evaluate(() => ({
      title: document.title,
      metadata: [...document.querySelectorAll('meta, link[rel="canonical"], script[type="application/ld+json"]')].map(e => e.outerHTML),
      links: [...document.querySelectorAll('a')].map(e => [e.getAttribute('href'), e.textContent, e.getAttribute('aria-label')]),
      text: document.body.innerText,
      scrollWidth: document.documentElement.scrollWidth,
      overflow: document.documentElement.scrollWidth > innerWidth + 2,
      geometry: [...document.querySelectorAll('h1,h2,h3,p,a,button')].filter(e => e.getClientRects().length).map(e => {
        const r = e.getBoundingClientRect(), s = getComputedStyle(e);
        return { tag: e.tagName, text: e.textContent, x: r.x, y: r.y, width: r.width, height: r.height, family: s.fontFamily, weight: s.fontWeight, size: s.fontSize, lineHeight: s.lineHeight };
      })
    }));
    const cdp = await context.newCDPSession(page);
    await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
    const doc = await cdp.send('DOM.getDocument');
    const nodes = await cdp.send('DOM.querySelectorAll', { nodeId: doc.root.nodeId, selector: 'h1, .wordmark-seal, .hero-index, .artifact-code code, .eyebrow, button, main p' });
    const actualRenderedFonts = [];
    for (const nodeId of nodes.nodeIds.slice(0, 24)) {
      const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
      if (fonts.length) actualRenderedFonts.push({ nodeId, fonts });
    }
    await Promise.all(tasks);
    fs.writeFileSync(path.join(output, mode + '-' + viewport.width + '-' + (route.replaceAll('/', '-') || 'home') + '-font-evidence.json'), JSON.stringify({ fontEvidence, actualRenderedFonts, responses, blocked }, null, 2) + '\n');
    if (mode === 'current') {
      assert.equal(fontEvidence.googleFontAttemptCount, 0, 'no Google Fonts attempts');
      assert.equal(fontEvidence.fontFaceSetStatus, 'loaded');
      assert.equal(fontEvidence.faces.length, manifest.faces);
      for (const family of manifest.coverage.returned_families) {
        assert.ok(fontEvidence.faces.some(face => face.family.replaceAll('"', '') === family && face.status === 'loaded'), 'actual loaded face: ' + family);
        // Pinned DM Sans WOFF2 name tables identify themselves as DM Sans 9pt;
        // FontFaceSet correctly retains the stylesheet family name DM Sans.
        const internalFamily = family === 'DM Sans' ? 'DM Sans 9pt' : family;
        assert.ok(actualRenderedFonts.some(node => node.fonts.some(font => font.familyName === internalFamily && font.isCustomFont && font.glyphCount > 0)), 'actual rendered custom font: ' + family);
      }
      assert.ok(responses.some(row => row.path === manifest.css.path));
      assert.ok(responses.some(row => row.path.endsWith('.woff2')));
      for (const response of responses) {
        const pinned = [manifest.css, ...manifest.binaries].find(row => row.path === response.path);
        assert.ok(pinned, 'only pinned local fonts fetched');
        assert.equal(response.status, 200); assert.equal(response.sha256, pinned.sha256); assert.equal(response.bytes, pinned.bytes);
      }
      assert.equal(blocked.filter(row => /fonts\.(googleapis|gstatic)\.com/.test(row.url)).length, 0);
    }
    const stem = mode + '-' + viewport.width + '-' + (route.replaceAll('/', '-') || 'home');
    await page.screenshot({ path: path.join(output, stem + '.png'), fullPage: true });
    fs.writeFileSync(path.join(output, stem + '-layout.json'), JSON.stringify(layout, null, 2) + '\n');
    return { mode, route, viewport, fontEvidence, actualRenderedFonts, localResponses: responses, blocked, fulfilled, layout };
  } finally { await context.close(); }
}

try {
  for (const [label, viewport] of viewports) {
    for (const route of routes) {
      const current = await capture(route, viewport, 'current');
      const row = { viewport: label, route, ...current, layout: undefined, horizontalOverflow: current.layout.overflow, status: 'font_loaded_and_pinned_bytes_passed' };
      receipt.checks.push(row);
      if (baseline) {
        const before = await capture(route, viewport, 'baseline');
        row.baselineEvidence = { fontEvidence: before.fontEvidence, actualRenderedFonts: before.actualRenderedFonts, fulfilled: before.fulfilled, blocked: before.blocked };
        const a = before.layout, b = current.layout;
        for (const key of ['title', 'metadata', 'links', 'text', 'scrollWidth', 'overflow']) assert.deepEqual(b[key], a[key], 'unchanged ' + key + ':' + label + route);
        assert.equal(b.geometry.length, a.geometry.length);
        let maxDelta = 0;
        for (let i = 0; i < a.geometry.length; i++) {
          for (const key of ['tag', 'text', 'family', 'weight', 'size', 'lineHeight']) assert.equal(b.geometry[i][key], a.geometry[i][key], 'unchanged geometry style ' + key);
          for (const key of ['x', 'y', 'width', 'height']) maxDelta = Math.max(maxDelta, Math.abs(b.geometry[i][key] - a.geometry[i][key]));
        }
        row.originalResponseComparison = { measuredElements: a.geometry.length, maxGeometryDeltaPx: maxDelta, acceptanceTolerancePx: 0.02, metadataLinksTextUnchanged: true };
        assert.ok(maxDelta <= 0.02, 'pinned original response geometry preserved');
      }
      assert.equal(current.layout.overflow, false, 'no horizontal overflow');
      console.log(JSON.stringify({ viewport: label, route, status: row.status, loadedFaces: row.fontEvidence.faces.filter(face => face.status === 'loaded').length, localResponses: row.localResponses.length, comparison: row.originalResponseComparison }));
      fs.writeFileSync(path.join(output, 'font-browser-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    }
  }
  assert.equal(receipt.checks.length, 8);
  receipt.status = 'eight_local_font_checks_passed';
} catch (error) {
  receipt.failure = { message: error.message, stack: error.stack };
  receipt.status = 'failed_original_receipt_retained';
  throw error;
} finally {
  await browser.close(); await new Promise(resolve => server.close(resolve));
  fs.writeFileSync(path.join(output, 'font-browser-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
}
