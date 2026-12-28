import assert from 'node:assert/strict';
import fs from 'node:fs';
import { linkPublishedPages } from './link-published-pages.mjs';
const root = '.pages-deploy';
const read = path => fs.readFileSync(root + path, 'utf8');
const origin = 'https://' + read('/CNAME').trim();
const routes = [...read('/sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].slice(origin.length));
const archive = read('/verification-archive/index.html');
assert.equal(archive.split('id="dated-record-links"').length, 2);
for (const route of routes.filter(s => /^\/(owner-records|verification-archive)\/.+/.test(s))) {
  assert.ok(archive.includes('href="' + route + '"'), route);
  const html = read(route + 'index.html');
  assert.doesNotMatch(html, /href="\/records\/2026-10-2[79]\/"/);
}
linkPublishedPages(root);
assert.equal(read('/verification-archive/index.html'), archive);

assert.doesNotMatch(archive, /href="\/(?:records\/2026-10-2[79]|evidence\/vip10-observed-[^/]+)\/"/);
const refs = [...archive.matchAll(/href="#(vip10-observed-[^"]+)"/g)];
assert.equal(refs.length, 26);
for (const [, ref] of refs) assert.ok(archive.includes('id="' + ref + '"'));

for (const hub of ["/guides/", "/editorials/", "/library/"]) {
  const html = read(hub + 'index.html');
  for (const [, href] of html.matchAll(/<a\b[^>]*\shref="(\/[a-z0-9_/-]+)"/gi)) {
    assert.ok(href.endsWith('/'), hub + ' → ' + href);
    assert.ok((read(href + 'index.html').match(/<link[^>]*canonical[^>]*>/g) || []).some(tag => tag.includes('href="' + origin + href + '"')), href);
  }
}
for (const route of routes.filter(r => /^\/(guides|editorials)\//.test(r))) {
  if (read(route + 'index.html').includes('href="/__manus/pwa/manifest.webmanifest"')) {
    assert.ok(fs.existsSync(root + '/__manus/pwa/manifest.webmanifest'), route);
  }
}
