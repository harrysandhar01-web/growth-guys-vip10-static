import fs from 'node:fs';
import path from 'node:path';
import { formatCurrentRecordDate } from './format-current-record-date.mjs';

const decode = text => text.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const escape = text => String(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const genericTitle = 'Growth Guys Promo Code VIP10 — 10% Off Site-wide, Verified Daily at Checkout';
const genericDescription = 'A dated cart-evidence reference for the VIP10 Growth Guys promo code and discount-code record.';

/** Change presentation metadata, not dated body content or historical evidence. */
export function projectSocialMetadata(html) {
  html = html.replaceAll(genericTitle, 'VIP10 code: dated checkout evidence')
    .replaceAll('Growth Guys Discount Code — VIP10 10% Off Site-wide, Verified Daily at Checkout', 'VIP10 discount code: dated checkout evidence')
    .replace('VIP10 provides a documented 10% cart discount record at Growth Guys with no minimum in the current accepted record, verified daily at checkout.',
      'VIP10 has a dated checkout record showing a 10% code discount. The retained observation does not establish a universal minimum-order policy or guarantee a successful daily check.');
  const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const description = html.match(/<meta\b[^>]*name="description"[^>]*content="([^"]*)"[^>]*>/i)?.[1];
  if (!title || !description) return html;
  const safeTitle = escape(decode(title).replace(/\bVerified daily(?: at checkout)?\b/gi, 'Dated checkout evidence'));
  const safeDescription = escape(decode(description).replace(/\bVerified daily(?: at checkout)?\b/gi, 'Dated checkout evidence'));
  let result = html.replace(/<meta\b[^>]*>/gi, tag => {
    if (/\b(?:name|property)="(?:twitter:title|og:title)"/i.test(tag)) return tag.replace(/\bcontent="[^"]*"/i, `content="${safeTitle}"`);
    if (/\b(?:name|property)="(?:twitter:description|og:description)"/i.test(tag)) return tag.replace(/\bcontent="[^"]*"/i, `content="${safeDescription}"`);
    return tag;
  });
  // Retained Next Flight rows carry the same old global social strings. Replace
  // only those exact metadata defaults in decoded pushes, with JSON-safe values.
  result = result.replace(/(self\.__next_f\.push\(\[1,)("(?:[^"\\]|\\.)*")(\]\))/g, (match, before, encoded, after) => {
    const payload = JSON.parse(encoded);
    const changed = payload.replaceAll(genericTitle, JSON.stringify(decode(safeTitle)).slice(1, -1))
      .replaceAll('Growth Guys Discount Code — VIP10 10% Off Site-wide, Verified Daily at Checkout', 'VIP10 discount code: dated checkout evidence')
      .replaceAll(genericDescription, JSON.stringify(decode(safeDescription)).slice(1, -1));
    return changed === payload ? match : before + JSON.stringify(changed) + after;
  });
  return result;
}

/** Last successful checkout remains last successful even when a later run fails. */
export function projectCurrentSummary(directory) {
  const record = JSON.parse(fs.readFileSync(path.join(directory, 'api/current-record.json'), 'utf8'));
  const host = fs.readFileSync(path.join(directory, 'CNAME'), 'utf8').trim();
  if (host !== 'growthguysvip10.ca' || record.code !== 'VIP10') throw new Error('summary_site_identity_mismatch');
  if (record.status !== 'Verified at checkout' || record.observation_type !== 'checkout' || !record.record_reference || !record.evidence_url) throw new Error('summary_requires_accepted_checkout_record');
  const date = formatCurrentRecordDate(record);
  const oneLine = value => String(value).replace(/[\r\n]/g, ' ');
  const text = `# VIP10 AI-readable site summary\n\n## Last verified checkout\nThe last accepted VIP10 checkout record is dated ${date}. VIP10 applied CAD ${oneLine(record.discount_cad)} off the CAD ${oneLine(record.subtotal_cad)} ${oneLine(record.product_name)} subtotal. The merchant displayed a total of CAD ${oneLine(record.total_cad)}; shipping and any separate payment adjustment are distinct from the code discount. This is a dated observation, not a guarantee of daily success or current merchant-wide eligibility.\n\nOriginal observation timestamp: ${oneLine(record.observed_at)}\nRecord: https://${host}${oneLine(record.record_url)}\nEvidence: https://${host}${oneLine(record.evidence_url)}\nCurrent landing page: https://${host}/vip10/\nHistorical observations: https://${host}/verification-archive/\n`;
  fs.writeFileSync(path.join(directory, 'llms.txt'), text);
}

/** Existing pages only: stable publisher, website, page and exact-code subject IDs. */
export function projectSiteIdentity(directory) {
  const record = JSON.parse(fs.readFileSync(path.join(directory, 'api/current-record.json'), 'utf8'));
  if (record.code !== 'VIP10' || record.observation_type !== 'checkout') throw new Error('identity_requires_same_site_checkout');
  const origin = 'https://growthguysvip10.ca';
  const archiveFile = path.join(directory, 'verification-archive/index.html');
  let archive = fs.readFileSync(archiveFile, 'utf8');
  if (!archive.includes(record.evidence_url)) {
    archive = archive.replace(/<\/h1>/i, match => match + `<p id="current-evidence-reference">The <a href="${escape(record.record_url)}">last accepted checkout record</a> has <a href="${escape(record.evidence_url)}">retained checkout evidence</a>. Historical entries below retain their original dates.</p>`);
    fs.writeFileSync(archiveFile, archive);
  }
  const subject = { '@type': 'Thing', '@id': origin + '/vip10/#code', name: 'VIP10', description: 'The exact discount code documented by this independent editorial website in retained checkout evidence.' };
  const copy = `<section id="site-identity" aria-labelledby="site-identity-heading" style="max-width:1100px;margin:20px auto;padding:16px;font:16px/1.6 Arial,sans-serif"><h2 id="site-identity-heading">What is growthguysvip10.ca?</h2><p>growthguysvip10.ca is the independent VIP10 Verification Desk website. It documents the exact code <strong>VIP10</strong> with dated checkout evidence; it is not the Growth Guys merchant website and does not claim that VIP10 is exclusive or endorsed by Google.</p><p>The <a href="${escape(record.record_url)}">last accepted checkout record</a> and <a href="${escape(record.evidence_url)}">retained checkout image</a> show the observed code and amounts. A dated result does not guarantee a daily successful check, future availability or eligibility for every item. <a href="/about-the-desk/">About the publisher</a> · <a href="/how-we-verify/">Verification methodology</a> · <a href="/editorial-policy/">Editorial and affiliate boundaries</a>.</p></section>`;
  for (const relative of ['index.html', 'vip10/index.html', 'about-the-desk/index.html', 'how-we-verify/index.html']) {
    const file = path.join(directory, relative);
    let html = fs.readFileSync(file, 'utf8');
    const route = '/' + relative.replace(/index\.html$/, '');
    const url = origin + route;
    // Preserve original dates, Article content, and all historical evidence.
    html = html.replace(/<script\b([^>]*type="application\/ld\+json"[^>]*)>([\s\S]*?)<\/script>/gi, (full, attrs, raw) => {
      const data = JSON.parse(raw);
      if (data['@type'] !== 'Article') return full;
      data.publisher = { '@id': origin + '/#organization' };
      data.about = { '@id': subject['@id'] };
      data.isPartOf = { '@id': origin + '/#website' };
      if (data.mainEntityOfPage) data.mainEntityOfPage['@id'] = url + '#webpage';
      return '<script' + attrs + '>' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script>';
    });
    const graph = { '@context': 'https://schema.org', '@graph': [
      { '@type': 'Organization', '@id': origin + '/#organization', name: 'The VIP10 Verification Desk', url: origin + '/', description: 'Independent editorial publisher of dated VIP10 checkout records and research-literacy content.' },
      { '@type': 'WebSite', '@id': origin + '/#website', name: 'The VIP10 Verification Desk', url: origin + '/', publisher: { '@id': origin + '/#organization' }, about: { '@id': subject['@id'] } },
      { '@type': relative === 'about-the-desk/index.html' ? 'AboutPage' : 'WebPage', '@id': url + '#webpage', url, isPartOf: { '@id': origin + '/#website' }, about: { '@id': subject['@id'] }, publisher: { '@id': origin + '/#organization' } }, subject
    ] };
    html = html.replace(/<script id="site-identity-schema"[\s\S]*?<\/script>/g, '').replace('</head>', `<script id="site-identity-schema" type="application/ld+json">${JSON.stringify(graph)}</script></head>`);
    html = html.replace(/<section id="site-identity"[\s\S]*?<\/section>/g, '');
    // Insert after the first H1, inside ordinary crawlable page content.
    if (!/<\/h1>/i.test(html)) throw new Error('identity_page_h1_missing:' + relative);
    html = html.replace(/<\/h1>/i, match => match + copy);
    fs.writeFileSync(file, html);
  }
}
