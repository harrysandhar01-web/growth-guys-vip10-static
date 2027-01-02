import assert from 'node:assert/strict';
import fs from 'node:fs';
import { updateRssRecord, updateSitemapRecord } from './current-record-xml.mjs';

const record = JSON.parse(fs.readFileSync('public/api/current-record.json', 'utf8'));
const state = JSON.parse(fs.readFileSync('public/deployment-manifest.json', 'utf8'));
const url = new URL(record.record_url, state.canonicalOrigin).href;
const similar = new URL('/owner-records/history-fixture/', state.canonicalOrigin).href;
for (const { update, root, close, type, key, path } of [
  { update: updateRssRecord, root: '<rss><channel>', close: '</channel></rss>', type: 'item', key: 'guid', path: 'public/feed.xml' },
  { update: updateSitemapRecord, root: '<urlset>', close: '</urlset>', type: 'url', key: 'loc', path: 'public/sitemap.xml' },
]) {
  const tag = target => '<' + type + '><' + key + '>' + target + '</' + key + '></' + type + '>';
  const current = tag(url);
  const history = tag(similar);
  const source = root + current + history + current + close;
  const repaired = root + current + history + close;
  assert.equal(update(source, url), repaired);
  assert.equal(update(update(source, url, current), url, current), repaired);
  assert.equal(update(root + history + close, url, current).split(current).length - 1, 1);
  const output = fs.readFileSync(path, 'utf8');
  const identities=[...output.matchAll(new RegExp('<'+key+'(?:\\s[^>]*)?>([^<]+)</'+key+'>','g'))].map(match=>match[1]);
  assert.equal(identities.filter(value=>value===url).length, 1);
  assert.equal(update(output, url), output);
}
console.log('Current GUID and sitemap URL stay unique after repeat publication; historical entries unchanged.');
