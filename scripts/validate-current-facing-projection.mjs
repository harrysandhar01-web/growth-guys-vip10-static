import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { formatCurrentRecordDate } from './format-current-record-date.mjs';
const root = resolve(process.argv[2] || 'public');
const baseline = process.argv[3];
const read = f => readFileSync(join(root, f), 'utf8');
const record = JSON.parse(read('api/current-record.json'));
const date = formatCurrentRecordDate(record);
const pages = ['index.html', 'vip10/index.html', 'growth-guys-discount-code/index.html', 'does-vip10-work/index.html', 'how-we-verify/index.html', 'verification-archive/index.html'];
const selectors = /current-record-refresh|verification-record-summary|current-verification-banner|search-evidence-module|verification-artifact|ledger-section/;
function assert(ok, message) { if (!ok) throw new Error(message); }
const hasStaleDatedCopy = text => [...text.matchAll(/(?:October|November) \d{1,2}, 2026/g)].some(match => match[0] !== date);
const currentAmounts = new Set([record.subtotal_cad, record.discount_cad, record.total_cad, record.shipping_cad, record.currency_fee_discount_cad, record.bitcoin_adjustment_cad].filter(value => value != null));
const staleLegacyAmountPattern = new RegExp(['32.40', '36.00', '45.00', '52.40'].filter(value => !currentAmounts.has(value)).map(value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'));
for (const file of pages) {
  const html = read(file);
  const head = html.split('</head>')[0];
  assert(head.includes(date) && head.includes(record.record_reference), file + ': current metadata missing');
  assert(!hasStaleDatedCopy(head), file + ': stale current metadata');
  for (const tag of head.match(/<meta\b[^>]*>/g) || []) {
    if (/(?:name|property)="(?:description|og:description|twitter:description)"/.test(tag)) {
      for (const field of [record.product_name, record.total_cad, date]) assert(tag.includes(field), file + ': metadata field missing ' + field);
    }
  }
  for (const block of html.match(/<section\b[^>]*>[\s\S]*?<\/section>/g) || []) {
    if (!selectors.test(block.split('>')[0])) continue;
    assert(block.includes(date), file + ': stale current module date');
    assert(block.includes(record.record_url), file + ': stale current record link');
    // A timestamp such as 20:07:45.001Z contains a legacy price substring.
    // Exclude only the two ISO observation attributes from the amount scan.
    const amountCopy = block.replace(/\sdata-observ(?:ed-at|ation-date)="\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|\+00:00)"/g, ' ');
    assert(!hasStaleDatedCopy(block) && !staleLegacyAmountPattern.test(amountCopy) && !/BPC-157/.test(block), file + ': stale current module field');
    if (/current-record-refresh|verification-record-summary|search-evidence-module/.test(block.split('>')[0])) {
      assert(block.includes(record.discount_cad), file + ': current discount missing');
    }
  }
  if (baseline) {
    const old = execFileSync('git', ['show', baseline + ':public/' + file], { encoding: 'utf8' });
    for (const pattern of [/<tr\b[\s\S]*?<\/tr>/g, /<section class="historical-record-refresh"[\s\S]*?<\/section>/g, /<div class="verification-calendar"[\s\S]*?<\/div><\/div>/g]) {
      assert(JSON.stringify(html.match(pattern)) === JSON.stringify(old.match(pattern)), file + ': historical region changed');
    }
  }
}
if (baseline) {
  const changed = execFileSync('git', ['diff', '--name-only', baseline], { encoding: 'utf8' }).trim().split('\n');
  for (const file of changed) {
    if (/^public\/owner-records\/[^/]+\/index\.html$/.test(file)) {
      const old = execFileSync('git', ['show', baseline + ':public/' + file], { encoding: 'utf8' });
      const current = read(file);
      const body = value => value.replace(/<head>[\s\S]*?<\/head>/i, '<head></head>');
      assert(body(current) === body(old), file + ': record body changed while metadata repair was expected');
      continue;
    }
    assert(!/^public\/(?:api\/|owner-records\/|owner-publication-state|evidence\/|verification-feed|feed\.xml|verification-archive\/[^/]+\/)/.test(file), 'accepted data, evidence or history changed');
  }
}
console.log(JSON.stringify({ currentFacingPages: pages.length, record: record.record_reference, observedAt: record.observed_at, displayDate: date, product: record.product_name, subtotal: record.subtotal_cad, discount: record.discount_cad, total: record.total_cad, historyPreserved: Boolean(baseline) }));
