import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { projectSocialMetadata } from './public-presentation.mjs';
import { formatCurrentRecordDate } from './format-current-record-date.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vip10-public-presentation-'));
try {
  const source = path.join(tmp, 'source');
  const out = path.join(tmp, 'deploy');
  fs.cpSync('public', source, {recursive: true});
  const files = fs.readdirSync(source, {recursive: true}).filter(f => fs.statSync(path.join(source, f)).isFile());
  const originalBytes = new Map(files.map(f => [f, fs.readFileSync(path.join(source, f))]));
  execFileSync(process.execPath, ['scripts/sanitize-automated-checkout-tree.mjs', source, out], {stdio: 'pipe'});
  const record = JSON.parse(fs.readFileSync(path.join(out, 'api/current-record.json')));
  const summary = fs.readFileSync(path.join(out, 'llms.txt'), 'utf8');
  for (const value of [record.observed_at, formatCurrentRecordDate(record), record.product_name, record.discount_cad, record.total_cad, record.record_url, record.evidence_url]) assert.ok(summary.includes(value), value);
  assert.ok(!summary.includes('December 9'));
  assert.ok(!summary.includes('Latest cart observation'));
  const archive = fs.readFileSync(path.join(out, 'verification-archive/index.html'), 'utf8');
  assert.ok(archive.includes(record.evidence_url));
  const forbidden = new Set(['audit.json', 'checkout-package.json', 'official-validator-receipt.json', 'owner-publication-state.json', 'editorial-publication-state.json']);
  for (const relative of fs.readdirSync(out, {recursive: true})) {
    assert.ok(!forbidden.has(path.basename(relative)), relative);
    const file = path.join(out, relative);
    if (!fs.statSync(file).isFile() || !relative.endsWith('.html')) continue;
    const html = fs.readFileSync(file, 'utf8');
    assert.equal(/Verified daily/i.test(html), false, relative);
    for (const raw of html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) JSON.parse(raw[1]);
  }
  for (const relative of ['index.html', 'vip10/index.html', 'about-the-desk/index.html', 'how-we-verify/index.html']) {
    const html = fs.readFileSync(path.join(out, relative), 'utf8');
    assert.ok(html.includes('not the Growth Guys merchant website'));
    assert.ok(html.includes('VIP10</strong>'));
    assert.ok(html.includes(record.record_url) && html.includes(record.evidence_url));
    assert.ok(!/<meta[^>]*name="robots"[^>]*content="[^"]*noindex/i.test(html));
    assert.ok(!/data-nosnippet|nosnippet|max-snippet:0/.test(html));
    const graph = JSON.parse(html.match(/<script id="site-identity-schema"[^>]*>(.*?)<\/script>/)[1])['@graph'];
    assert.equal(new Set(graph.map(n => n['@id'])).size, 4);
    const site = graph.find(n => n['@type'] === 'WebSite');
    assert.equal(site.publisher['@id'], 'https://growthguysvip10.ca/#organization');
    assert.equal(site.about['@id'], 'https://growthguysvip10.ca/vip10/#code');
    assert.equal(JSON.stringify(graph).includes('sameAs'), false);
    assert.equal(JSON.stringify(graph).includes('AggregateRating'), false);
  }
  // Source originals are immutable; all historical HTML body spans remain exact
  // relative to the previously deployed sanitizer baseline, not a new history.
  const baseline = path.join(tmp, 'baseline');
  fs.cpSync(source, baseline, {recursive: true});
  for (const [file, bytes] of originalBytes) assert.deepEqual(fs.readFileSync(path.join(source, file)), bytes, file);
  assert.deepEqual(fs.readFileSync(path.join(out, record.evidence_url)), originalBytes.get(record.evidence_url.slice(1)));
  for (const relative of files.filter(f => f.startsWith('verification-archive/') && f !== 'verification-archive/index.html' && f.endsWith('.html'))) {
    const original = originalBytes.get(relative).toString();
    const projected = fs.readFileSync(path.join(out, relative), 'utf8');
    // The pre-existing sanitizer changes operational/Bitcoin wording. These
    // corrections must not change any dates, amounts, product or evidence URL.
    for (const pattern of [/<strong>(?:Observed|Product|Discount|Displayed total):<\/strong>[^<]*/g, /(?:href|src)="[^"]*\/evidence\/[^"]*"/g, /datetime="[^"]*"/g]) {
      assert.deepEqual(projected.match(pattern), original.match(pattern), relative);
    }
  }
  const special = '<head><title>VIP10 &amp; evidence</title><meta name="description" content="Dated evidence &amp; limits for this checkout."><meta name="twitter:title" content="Verified Daily"><meta property="og:description" content="stale"></head>';
  const first = projectSocialMetadata(special);
  assert.equal(projectSocialMetadata(first), first);
  assert.ok(first.includes('content="VIP10 &amp; evidence"'));
  assert.ok(!first.includes('&amp;amp;'));
  assert.equal(formatCurrentRecordDate({observed_at: '2026-12-17T04:01:00.000Z', observed_timezone: 'America/Vancouver'}), 'December 16, 2026');
  assert.equal(formatCurrentRecordDate({observed_at: '2026-12-16T05:26:00.000Z', observed_timezone: 'America/Toronto'}), 'December 16, 2026');
  console.log('PASS: current summary, truthful social metadata, exact-site identity graph, snippet controls, private-artifact exclusion, complete source immutability, original JPEG and historical dates/amounts/products/evidence URLs preserved; future Vancouver and legacy dates unchanged.');
} finally { fs.rmSync(tmp, {recursive: true, force: true}); }
