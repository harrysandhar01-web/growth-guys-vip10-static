import {operationalPages} from './operational-pages.mjs';
import {boundDateOnly, projectDateOnlyCurrent} from './date-only-current.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const APPROVED_STATUS = 'Verified at Checkout';
export const forbiddenStatus = /owner[- ]confirmed|owner[- ]verified|owner[- ]approved|verified at cart|manually verified|latest retained (?:machine )?checkout record|internal confirmation|verified daily(?: at checkout)?|verified working at checkout|verified cart-only(?: dated)?(?: observation| correction| evidence| record)?|documented (?:cart result|manual record)|browser verified at checkout verification/gi;
const statusFields = /^(?:status|source_status|recordType|verification_status|verificationStatus|verification_label|verificationLabel)$/;
const identityFields = /(?:url|path|reference|slug|canonical|id)$/i;
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

// Status strings and owner declarations are never proof. Only retained final
// checkout records with existing evidence can authorize the public status.
export function finalCheckout(record, root) {
  if (!record || record.observation_type !== 'checkout' || record.estimated_total === true ||
      !Number.isFinite(Date.parse(record.observed_at)) || !record.record_reference ||
      ![record.subtotal_cad, record.discount_cad, record.total_cad].every(x => x != null && /^\d+(?:\.\d+)?$/.test(String(x))) ||
      Number(record.discount_cad) <= 0 || Number(record.discount_cad) > Number(record.subtotal_cad)) return false;
  let url;
  try { url = new URL(record.evidence_url, 'https://growthguysvip10.ca'); } catch { return false; }
  if (url.origin !== 'https://growthguysvip10.ca' || !url.pathname.startsWith('/evidence/')) return false;
  const file = path.resolve(root, '.' + decodeURIComponent(url.pathname));
  if (!file.startsWith(path.resolve(root) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return false;
  return !record.evidence_sha256 || digest(fs.readFileSync(file)) === record.evidence_sha256;
}

export function cleanStatusText(text, approved = false) {
  return text
    .replace(/reference sites share publisher ownership/gi, 'reference sites share the same publisher')
    .replace(/Verified at checkout describes the retained pre-payment result\. Verified daily describes the regular review cadence, not a promise that every day yields a successful new record\./gi,
      'The status describes the retained final pre-payment checkout result. A review does not create a new successful checkout record.')
    .replace(/Historical records keep their original labels\./gi, 'Historical records retain their original facts and dates without unsupported verification statuses.')
    .replace(forbiddenStatus, match => approved && /^verified daily at checkout$/i.test(match) ? APPROVED_STATUS : '')
    .replace(/verified at checkout(?: evidence| verification)?/gi, approved ? APPROVED_STATUS : '')
    .replace(/Verified at Checkout(?=\. VIP10 applied)/g, 'Verified at checkout')
    .replace(/verified checkout record|verified 10% code discount/gi, approved ? APPROVED_STATUS : '')
    .replace(/verified today|verified every day|daily verified|owner confirmation/gi, '');
}

export function currentCheckoutCustomerHtml(text, record) {
  let result = text.replace(/Verified at Checkout\.?/g, 'Verified at checkout.');
  if (Number.isInteger(record.quantity) && record.quantity > 0 && !/\bQuantity\s*:/i.test(result)) {
    result = result.replace('</h1>', '</h1><p>Quantity: ' + record.quantity + '.</p>');
  }
  return result;
}

export function projectJson(value, qualified, inherited = null) {
  if (Array.isArray(value)) return value.map(x => projectJson(x, qualified, inherited));
  if (!value || typeof value !== 'object') return typeof value === 'string' ? cleanStatusText(value, false) : value;
  if (value.code === 'VIP10' && /^\d{4}-\d{2}-\d{2}$/.test(value.verification_date || '') &&
      value.status === APPROVED_STATUS && Object.keys(value).sort().join(',') === 'code,status,verification_date') return {...value};
  const id = value.record_reference || value.recordReference || value.id || inherited;
  const approved = qualified.has(id) && value.observation_type !== 'cart' && value.source !== 'owner_confirmation' && value.estimated_total !== true;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    forbiddenStatus.lastIndex = 0;
    if (forbiddenStatus.test(key) || /verified at checkout/i.test(key)) continue;
    if (statusFields.test(key)) {
      if (approved) out[key] = APPROVED_STATUS;
      continue;
    }
    if (typeof item === 'string') {
      const cleaned = identityFields.test(key) ? item : cleanStatusText(item, approved);
      if (cleaned || item === '') out[key] = cleaned;
    } else out[key] = projectJson(item, qualified, id);
  }
  return out;
}

export function loadCheckoutConfirmation(root) {
  const file = path.join(root, 'api/checkout-confirmation.json');
  if (!fs.existsSync(file)) return null;
  const value = JSON.parse(fs.readFileSync(file, 'utf8'));
  const date = new Date(value.verification_date + 'T12:00:00Z');
  if (value.code !== 'VIP10' || value.status !== APPROVED_STATUS ||
      Object.keys(value).sort().join(',') !== 'code,status,verification_date' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.verification_date || '') ||
      !Number.isFinite(+date) || date.toISOString().slice(0,10) !== value.verification_date) {
    throw Error('invalid_public_checkout_confirmation');
  }
  return value;
}

// Only an explicitly declared Vancouver observation changes the legacy UTC
// comparison. B.C. remains UTC−07 after March 8, 2026, even with older ICU data.
export function observationDate(record) {
  if (record.observed_timezone !== 'America/Vancouver') return record.observed_at.slice(0,10);
  const observed = new Date(record.observed_at);
  if (observed >= new Date('2026-03-08T10:00:00.000Z')) {
    return new Date(observed.getTime() - 7 * 3600000).toISOString().slice(0,10);
  }
  const parts = new Intl.DateTimeFormat('en-US', {timeZone:'America/Vancouver',
    year:'numeric', month:'2-digit', day:'2-digit'}).formatToParts(observed);
  const part = type => parts.find(value => value.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function projectPublicStatuses(source, destination) {
  const qualified = new Set();
  const records = new Map();
  const owner = path.join(source, 'owner-records');
  if (fs.existsSync(owner)) for (const entry of fs.readdirSync(owner, {withFileTypes:true})) {
    if (!entry.isDirectory()) continue;
    const file = path.join(owner, entry.name, 'record.json');
    if (!fs.existsSync(file)) continue;
    const record = JSON.parse(fs.readFileSync(file, 'utf8'));
    records.set(record.record_reference, record);
    if (finalCheckout(record, source)) qualified.add(record.record_reference);
  }
  const currentFile = path.join(source, 'api/current-record.json');
  const current = fs.existsSync(currentFile) ? JSON.parse(fs.readFileSync(currentFile, 'utf8')) : null;
  const dateOnlyConfirmation = loadCheckoutConfirmation(source);
  const dateOnly = boundDateOnly(source, current, dateOnlyConfirmation);
  // Synthetic font-only fixtures do not have a current record and authorize no status.
  if (current && !dateOnly && !finalCheckout(current, source)) throw Error('public_status_requires_retained_final_checkout');
  if (current) qualified.add(current.record_reference);
  const confirmation = loadCheckoutConfirmation(source);
  if (!dateOnly && confirmation && current?.public_date_convention === 'UTC' &&
      (current.observed_timezone !== 'UTC' || confirmation.verification_date !== new Date(current.observed_at).toISOString().slice(0,10) ||
       current.public_verification_date !== confirmation.verification_date)) throw Error('public_utc_confirmation_date_mismatch');
  if (!dateOnly && confirmation && (!current || confirmation.verification_date < observationDate(current))) {
    throw Error('checkout_confirmation_older_than_current_observation');
  }
  const sameObservation = !dateOnly && current && confirmation?.verification_date === observationDate(current);
  const changed = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes:true})) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) { walk(file); continue; }
      if (!entry.isFile() || !/\.(?:html|json|xml|txt|js)$/.test(file)) continue;
      const relative = path.relative(destination, file).split(path.sep).join('/');
      // Original evidence images and HTML remain byte-identical. JSON receipts
      // are public record projections, not image originals.
      if (relative.startsWith('evidence/') && !relative.endsWith('.json')) continue;
      if (relative === 'owner-confirmation.json') { fs.rmSync(file); changed.push(relative); continue; }
      const before = fs.readFileSync(file, 'utf8');
      let after;
      if (relative.endsWith('.json') || before.trimStart().startsWith('{') || before.trimStart().startsWith('[')) {
        let value;
        try { value = JSON.parse(before); } catch { value = null; }
        if (value !== null) {
          const projected = projectJson(value, qualified);
          after = JSON.stringify(projected) === JSON.stringify(value) ? before : JSON.stringify(projected, null, 2) + '\n';
        }
      }
      if (after === undefined) {
        const id = relative.match(/^(?:owner-records|verification-archive)\/([^/]+)\//)?.[1];
        const historical = /^(?:owner-records|verification-archive|observations|records)\//.test(relative) && !relative.endsWith('/index.html') ? true :
          /^(?:owner-records|verification-archive\/[^/]+|observations|records)\//.test(relative);
        const approved = id ? qualified.has(id) : !historical && Boolean(current);
        let text = before
          .replace(/<!--\s*OWNER_CONFIRMATION_START\s*-->[\s\S]*?<!--\s*OWNER_CONFIRMATION_END\s*-->\n?/g, '')
          .replace(/<script\b[^>]*\bid=["']owner-confirmation-schema["'][^>]*>[\s\S]*?<\/script>\n?/gi, '');
        // Review cadence belongs to its own guide, not beside a result badge.
        if (['index.html','vip10/index.html'].includes(relative)) {
          text = text.replace(/<section\b[^>]*aria-labelledby=["']verification-cadence-heading["'][^>]*>[\s\S]*?<\/section>/gi, '');
        }
        // Rows retain their dates, IDs, products and arithmetic. Their historical
        // outcome/type labels do not establish a final checkout verification.
        text = text.replace(/<tr\b[\s\S]*?<\/tr>/gi, row => cleanStatusText(row, [...qualified].some(ref => row.includes(ref)))
          .replace(/>(?:accepted|owner-reviewed|manual review required|manual_review_required|blocked|not verified)</gi, '><'));
        if (relative.endsWith('.xml')) text = text.replace(/<item>[\s\S]*?<\/item>/gi,
          item => cleanStatusText(item, [...qualified].some(ref => item.includes(ref))));
        after = cleanStatusText(text, approved);
        if (id === current?.record_reference && relative.endsWith('.html') && approved && !dateOnly) {
          after = currentCheckoutCustomerHtml(after, current);
        }
        if (!dateOnly && confirmation && relative.endsWith('.html') && !historical && /<\/head>/i.test(after)) {
          after = after.replace(/<!-- CHECKOUT_CONFIRMATION_START -->[\s\S]*?<!-- CHECKOUT_CONFIRMATION_END -->/g, '')
            .replace(/<script\b[^>]*id="checkout-confirmation-schema"[^>]*>[\s\S]*?<\/script>/g, '')
            .replace(/<meta\b[^>]*name="verification:checkout-date"[^>]*>/g, '');
          const date = confirmation.verification_date;
          const claim = {'@context':'https://schema.org','@type':'Claim',text:'VIP10: ' + APPROVED_STATUS,
            temporalCoverage:date,citation:sameObservation ? 'https://growthguysvip10.ca' + current.record_url + 'record.json' : 'https://growthguysvip10.ca/api/checkout-confirmation.json'};
          after = after.replace(/<\/head>/i, '<meta name="verification:checkout-date" content="' + date + '">' +
            '<script type="application/ld+json" id="checkout-confirmation-schema">' + JSON.stringify(claim) + '</script></head>');
          if (!sameObservation && ['index.html','vip10/index.html','verification-archive/index.html','verification-history/index.html'].includes(relative)) {
            const block = '<!-- CHECKOUT_CONFIRMATION_START --><section class="checkout-confirmation"><p><strong>VIP10: ' + APPROVED_STATUS +
              '</strong> · <time datetime="' + date + '">' + date + '</time></p><p>This date confirms a successful checkout for the code only. ' +
              'Product, price, shipping, discount amounts and screenshots below remain tied to their original dated observation.</p></section><!-- CHECKOUT_CONFIRMATION_END -->';
            after = after.replace(/(<body\b[^>]*>)/i, '$1' + block);
          }
        }
      }
      if (after !== before) { fs.writeFileSync(file, after); changed.push(relative); }
    }
  };
  walk(destination);
  if (dateOnly) {
    projectDateOnlyCurrent(destination, confirmation, {modifiedAt:JSON.parse(fs.readFileSync(path.join(source,'date-only-publication.json'))).page_modified_at});
    if (current) operationalPages(destination, confirmation);
    return {approved_status:APPROVED_STATUS,qualified_record_references:[...qualified].sort(),current_record_reference:current.record_reference,verification_date:confirmation.verification_date,changed_files:changed};
  }
  if (confirmation) {
    // The accepted calendar date is authoritative at the current API's top
    // level. Commercial observation facts remain unchanged and separately dated.
    const projectedFiles = ['api/current-record.json','owner-records/current.json','current-record.json',
      'api/current-record/index.html','verification-feed.json','api/verification-feed.json',
      'api/verification-history.json'];
    for (const relative of projectedFiles) {
      const file = path.join(destination, relative);
      if (!fs.existsSync(file)) continue;
      const value = JSON.parse(fs.readFileSync(file, 'utf8'));
      value.checkout_confirmation = {...confirmation};
      if (['api/current-record.json','owner-records/current.json','current-record.json','api/current-record/index.html'].includes(relative)) {
        value.verification_date = confirmation.verification_date;
        value.verification_date_precision = 'date';
      }
      fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
    }
    const recordFile = path.join(destination, 'owner-records', current.record_reference, 'record.json');
    if (fs.existsSync(recordFile)) {
      const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
      record.checkout_confirmation = {...confirmation};
      fs.writeFileSync(recordFile, JSON.stringify(record, null, 2) + '\n');
    }
    const variantsFile = path.join(destination, 'api/variants/index.html');
    if (fs.existsSync(variantsFile)) {
      const variants = JSON.parse(fs.readFileSync(variantsFile, 'utf8'));
      variants.verification_date = confirmation.verification_date;
      variants.verification_date_precision = "date";
      variants.checkout_confirmation = {...confirmation};
      variants.record.checkout_confirmation = {...confirmation};
      variants.record.verification_date = confirmation.verification_date;
      variants.record.verification_date_precision = 'date';
      fs.writeFileSync(variantsFile, JSON.stringify(variants, null, 2) + '\n');
    }
    const rssFile = path.join(destination, 'feed.xml');
    if (!sameObservation && fs.existsSync(rssFile)) {
      const marker = /<!-- CHECKOUT_CONFIRMATION_RSS_START -->[\s\S]*?<!-- CHECKOUT_CONFIRMATION_RSS_END -->/g;
      const rss = fs.readFileSync(rssFile, 'utf8').replace(marker, '');
      const url = 'https://growthguysvip10.ca/api/checkout-confirmation.json';
      // RSS pubDate is optional. Omit it rather than inventing an observation
      // time for a date-only attestation or reusing an old screenshot timestamp.
      const item = '<!-- CHECKOUT_CONFIRMATION_RSS_START --><item><guid isPermaLink="true">' + url +
        '</guid><title>VIP10: ' + APPROVED_STATUS + ' — ' + confirmation.verification_date + '</title><link>' + url +
        '</link><description>Successful checkout confirmed for VIP10 on ' + confirmation.verification_date +
        '. Product and checkout amounts in retained evidence remain tied to their original observation dates.</description></item><!-- CHECKOUT_CONFIRMATION_RSS_END -->';
      if (!rss.includes('<channel>')) throw Error('checkout_confirmation_rss_channel_missing');
      fs.writeFileSync(rssFile, rss.replace('<channel>', '<channel>' + item));
    }
    // Final current HTML status dates derive only from the accepted code-only
    // confirmation. Source snapshots, commercial dates and archive bodies stay intact.
    const result = JSON.parse(execFileSync('python3', ['-B',
      fileURLToPath(new URL('./project-existing-current-record.py', import.meta.url)),
      '--public-dir', destination, '--checkout-confirmation-dir', source], {encoding:'utf8'}));
    changed.push(...result.confirmed_html_files.filter(relative => !changed.includes(relative)));
  }
  if (current?.observation_type === 'checkout' && current.observed_at) {
    const commercial = path.join(destination, 'api/commercial-record.json');
    if (fs.existsSync(commercial)) fs.copyFileSync(path.join(destination, 'api/current-record.json'), commercial);
  }
  if (current) operationalPages(destination, confirmation);
  return {approved_status: APPROVED_STATUS, qualified_record_references:[...qualified].sort(), current_record_reference:current?.record_reference || null,
    current_observed_at:current?.observed_at || null, changed_files:changed};
}
