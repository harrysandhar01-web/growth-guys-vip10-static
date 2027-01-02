import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from '../tools/independent-runner/node_modules/playwright/index.mjs';

const root = path.resolve(process.argv[2] || 'public');
const output = path.resolve(process.env.RESPONSIVE_RECEIPT_DIR || 'private-results/localhost-responsive');
fs.mkdirSync(output, { recursive: true });
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = path.resolve(root, '.' + pathname + (pathname.endsWith('/') ? 'index.html' : ''));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) { res.writeHead(404).end(); return; }
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg' };
  res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({ headless: true });
const receipt = { scope: 'localhost_public_source_only_not_production', merchantContacted: false, browser: browser.version(), checks: [] };
try {
  for (const width of [1440, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    try {
      const page = await context.newPage();
      await page.goto(origin + '/', { waitUntil: 'networkidle' });
      const button = page.getByRole('button', { name: 'Copy VIP10 discount code' }).first();
      await button.scrollIntoViewIfNeeded();
      const controls = await button.evaluate(e => [...[e, ...function* () { for (let a=e.parentElement; a; a=a.parentElement) yield a; }()]].map(a => ({ tag: a.tagName, className: a.className, rect: JSON.parse(JSON.stringify(a.getBoundingClientRect())), overflow: getComputedStyle(a).overflow, position: getComputedStyle(a).position })));
      await page.screenshot({ path: path.join(output, width + '.png'), fullPage: true });
      const bounds = await button.boundingBox();
      receipt.checks.push({ width, bounds, controls, copiedCode: null });
      console.log(JSON.stringify({ width, bounds, controls: controls.slice(0, 6) }));
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 1000, 'hero_copy_button_must_be_in_clickable_viewport');
      assert.ok(bounds.width >= 44 && bounds.height >= 44, 'copy_target_must_be_at_least_44_pixels');
      await button.click({ timeout: 3000 });
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      assert.equal(copied, 'VIP10');
      receipt.checks.at(-1).copiedCode = copied;
    } finally { await context.close(); }
  }
  receipt.status = 'localhost_mobile_desktop_copy_passed';
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  fs.writeFileSync(path.join(output, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
}
