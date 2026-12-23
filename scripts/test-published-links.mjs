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
