// Read-only VIP10 publication freshness. Never contact a merchant or create evidence.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const origin = 'https://growthguysvip10.ca';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function vancouverDate(value) {
  const at = new Date(value);
  if (!Number.isFinite(+at)) throw new Error('invalid_observed_at');
  // Declared permanent UTC-07 policy; no host ICU seasonal drift.
  return new Date(+at - 7 * 3600000).toISOString().slice(0, 10);
}
export function assessFreshCheckout({ expectedDate, expected, current, detail, home, archive, feed, evidenceHash, aliases = [] }) {
  const failures = [];
  const fail = reason => failures.push(reason);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedDate || '') || !Number.isFinite(Date.parse(expectedDate + 'T00:00:00Z'))) fail('valid_required_date_missing');
  for (const [label, record] of [['current', current], ['detail', detail], ...aliases.map((r, i) => ['alias_' + i, r])]) {
    if (!record || record.code !== 'VIP10' || record.status !== 'Verified at checkout' || record.observation_type !== 'checkout') { fail(label + ':successful_checkout_missing'); continue; }
    try { if (vancouverDate(record.observed_at) !== expectedDate) fail(label + ':stale_checkout_date'); } catch { fail(label + ':observation_timestamp_missing'); }
    for (const field of ['record_reference', 'observed_at', 'evidence_url', 'product_name', 'quantity', 'subtotal_cad', 'discount_cad', 'total_cad']) if (expected?.[field] == null || record[field] !== expected[field]) fail(label + ':projection_mismatch:' + field);
  }
  if (!expected || !/^[a-f0-9]{64}$/.test(expected.evidence_sha256 || '') || evidenceHash !== expected.evidence_sha256) fail('original_evidence_hash_missing_or_mismatch');
  if (!home || ![expected?.record_reference, expected?.product_name, expected?.total_cad].every(x => x && home.includes(x))) fail('homepage_projection_missing');
  if (!archive || !expected?.record_url || !archive.includes(expected.record_url)) fail('archive_projection_missing');
  if (!(feed?.records || []).some(r => r.recordReference === expected?.record_reference && r.status === 'accepted')) fail('accepted_feed_entry_missing');
  if (aliases.length !== 3) fail('required_aliases_missing');
  return { status: failures.length ? 'required_checkout_not_current' : 'fresh_checkout_publication_confirmed', site: 'VIP10', required_date: expectedDate, record_reference: current?.record_reference || null, observed_at: current?.observed_at || null, failures, daily_checkout_acceptance_claimed: false };
}
export async function verifyPublicationFreshness({ expectedDate = vancouverDate(new Date()), publicRoot = path.resolve('public'), request = fetch } = {}) {
  const expected = JSON.parse(fs.readFileSync(path.join(publicRoot, 'api/current-record.json')));
  if (!/^\/owner-records\/vip10-[A-Za-z0-9_-]+\/$/.test(expected.record_url || '') || !/^\/evidence\/[A-Za-z0-9_.\/-]+\.(?:png|jpe?g|webp)$/.test(expected.evidence_url || '')) throw new Error('exact_same_site_record_and_original_evidence_required');
  const get = async route => {
    let u = new URL(route, origin);
    if (u.origin !== origin) throw new Error('own_site_only');
    u.searchParams.set('freshness', `${process.env.GITHUB_RUN_ID || 'read-only'}-${Date.now()}`);
    for (let redirects = 0; redirects <= 8; redirects++) {
      const response = await request(u, { headers: { 'Cache-Control': 'no-cache, no-store' }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
      if ([301,302,303,307,308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location) throw new Error('site_redirect_location_missing:' + route);
        const next = new URL(location, u);
        if (next.origin !== origin) throw new Error('own_site_redirect_only');
        if (redirects === 8) throw new Error('site_redirect_limit:' + route);
        u = next;
        continue;
      }
      if (response.status !== 200 || new URL(response.url).origin !== origin) throw new Error('site_readback_failed:' + route);
      return Buffer.from(await response.arrayBuffer());
    }
    throw new Error('site_redirect_limit:' + route);
  };
  const routes = ['/api/current-record.json', expected.record_url + 'record.json', '/', '/verification-archive/', '/verification-feed.json', expected.evidence_url, '/api/current-record', '/current-record.json', '/owner-records/current.json'];
  const bodies = await Promise.all(routes.map(get));
  const json = index => JSON.parse(bodies[index]);
  return assessFreshCheckout({ expectedDate, expected, current: json(0), detail: json(1), home: bodies[2].toString(), archive: bodies[3].toString(), feed: json(4), evidenceHash: digest(bodies[5]), aliases: [json(6), json(7), json(8)] });
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dateIndex = process.argv.indexOf('--date');
  try {
    const result = await verifyPublicationFreshness({ ...(dateIndex >= 0 ? { expectedDate: process.argv[dateIndex + 1] } : {}) });
    console.log(JSON.stringify(result, null, 2));
    if (result.failures.length) process.exitCode = 1;
  } catch (error) { console.error(JSON.stringify({ status: 'required_checkout_not_current', site: 'VIP10', failure: error.message, daily_checkout_acceptance_claimed: false })); process.exitCode = 1; }
}
