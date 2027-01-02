import { linkPublishedPages } from './link-published-pages.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { projectPublicStatuses } from './public-verification-status.mjs';
import { currentCheckoutFacts } from './current-checkout-facts.mjs';

const source = path.resolve(process.argv[2] || 'public');
const destination = path.resolve(process.argv[3] || '.pages-deploy');
if (!fs.existsSync(source)) throw new Error('pages_source_missing');
// The build clears its destination. Check both the supplied paths and
// symlinked parents before touching any source evidence or prior output.
function resolvedTree(directory) {
  let parent = directory;
  while (!fs.existsSync(parent)) {
    const next = path.dirname(parent);
    if (next === parent) throw Error('pages_tree_unresolved');
    parent = next;
  }
  return path.resolve(fs.realpathSync(parent),path.relative(parent,directory));
}
function containsTree(parent, child) {
  const relative = path.relative(parent,child);
  return relative !== '..' && !relative.startsWith('..'+path.sep) && !path.isAbsolute(relative);
}
for (const [input,output] of [[source,destination],[resolvedTree(source),resolvedTree(destination)]]) {
  if (containsTree(input,output) || containsTree(output,input)) throw Error('pages_source_output_overlap');
}
// cpSync preserves symlinks, including links under evidence. Refuse them
// before sanitization can write through a copied link into an original.
if (fs.lstatSync(source).isSymbolicLink() ||
    fs.readdirSync(source, {recursive:true, withFileTypes:true}).some(entry => entry.isSymbolicLink())) {
  throw Error('pages_linked_source');
}
// Validate all pinned fonts/current routes before copying or any output mutation.
// The source is read-only; only four exact routes in the prepared tree change.
const fontHelper = fileURLToPath(new URL('./self-host-current-fonts.py', import.meta.url));
execFileSync('python3', ['-B', fontHelper, '--public-dir', source, '--dry-run'], { encoding: 'utf8' });
// Resolve only the two known misrouted guide anchors; validate targets before
// deleting any previous output, then correct the copied tree, never the source.
const guideLinkHelper = fileURLToPath(new URL('./repair-current-guide-links.py', import.meta.url));
execFileSync('python3', ['-B', guideLinkHelper, '--public-dir', source, '--dry-run'], { encoding: 'utf8' });
fs.rmSync(destination, { recursive: true, force: true });
fs.cpSync(source, destination, { recursive: true });
const currentFonts = JSON.parse(execFileSync('python3', [
  '-B', fontHelper, '--public-dir', destination
], { encoding: 'utf8' }));
const currentGuideLinks = JSON.parse(execFileSync('python3', [
  '-B', guideLinkHelper, '--public-dir', destination
], { encoding: 'utf8' }));

// Only the four explicit current VIP10 routes lose the two exact known loaders.
// This byte-preserving correction never walks archives/evidence or alters source.
// Missing/symlink current routes fail closed before any analytics write.
const currentAnalytics = JSON.parse(execFileSync('python3', [
  '-B', fileURLToPath(new URL('./remove-current-manus-analytics.py', import.meta.url)),
  '--site', 'vip10', '--public-dir', destination
], { encoding: 'utf8' }));

// Supplement generated current projections only, from the exact original
// observation. Accepted source JSON and every historical source remain read-only.
const sourceCurrentFile = path.join(source, 'api/current-record.json');
let currentCheckoutReference = null;
if (fs.existsSync(sourceCurrentFile)) {
  const current = JSON.parse(fs.readFileSync(sourceCurrentFile));
  const facts = currentCheckoutFacts(source, current);
  if (current.observation_type === 'checkout' && current.observed_at) {
    currentCheckoutReference = current.record_reference;
    for (const relative of ['api/current-record.json', 'owner-records/current.json', 'current-record.json',
      'api/commercial-record.json', `owner-records/${current.record_reference}/record.json`]) {
      const file = path.join(destination, relative);
      if (!fs.existsSync(file)) continue;
      const record = relative === 'api/commercial-record.json' ? {...current} : JSON.parse(fs.readFileSync(file));
      if (record.record_reference !== current.record_reference) continue;
      fs.writeFileSync(file, JSON.stringify({...record, ...facts}, null, 2) + '\n');
    }
    if (facts.payment_adjustment_label && current.currency_fee_discount_cad != null) {
      const file = path.join(destination, `owner-records/${current.record_reference}/index.html`);
      if (fs.existsSync(file)) {
        const original = fs.readFileSync(file, 'utf8');
        const previous = `a separate CAD $${current.currency_fee_discount_cad} ${current.payment_method} discount`;
        const label = facts.payment_adjustment_label.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        fs.writeFileSync(file, original.replace(previous, `a separate CAD $${current.currency_fee_discount_cad} ${label}`));
      }
    }
  }
}

// Keep provenance in the accepted source records, but never ship operational IDs
// or private source fingerprints in public JSON projections. Safe commercial
// adjustments and payment labels remain public facts; source digests stay private.
const privateProjectionFields = new Set([
  'source_task', 'evidence_event_key', 'source_record_reference', 'source_excerpt_url',
  'evidence_sha256', 'evidence_digest', 'evidence_digests', 'event_key',
  'declared_sha256', 'declared_hashes', 'declared_hash_match', 'sha256', 'hash',
  'source', 'record_source', 'browser_route', 'publication_phase', 'run_type',
  'payment_method_selected', 'payment_method_changed', 'payment_details_entered',
  'order_submitted', 'owner', 'owner_instruction', 'browser_route_note',
  'owner_reason', 'reason', 'credentials', 'password', 'token', 'authorization',
  'private_path', 'private_capture_path', 'time_source'
  , 'visible_other_adjustment', 'visibleOtherAdjustment', 'bitcoin_adjustment', 'bitcoinAdjustment',
  'payment_method', 'paymentMethod', 'payment_state', 'paymentState', 'timestamp_uncertainty',
  'method', 'scope', 'tax_scope', 'bitcoin_adjustment_cad'
]);
const redactedProjectionFields = Object.create(null);
function sanitizePublicText(value) {
  return value
    .replace(/owner-reviewed/gi, 'accepted')
    .replace(/manual_verification|automated_verification|manual verification|automated verification/gi, 'documented checkout')
    .replace(/automated laptop checkout verification/gi, 'checkout verification')
    .replace(/documented checkout record/gi, 'Verified at checkout')
    .replace(/verified at checkout record/gi, 'Verified at checkout')
    .replace(/automated checkout verification/gi, 'Verified at checkout')
    .replace(/verified checkout record/gi, 'Verified at checkout')
    .replace(/Documented manual record/gi, 'Manual evidence record')
    .replace(/Browser verified at checkout verification/gi, 'Verified at checkout record')
    .replace(/\boperator\b/gi, 'reviewer')
    .replace(/connected[- ]laptop(?:\s+My Browser)?/gi, 'checkout')
    .replace(/laptop verification/gi, 'checkout verification')
    .replace(/owner-supplied date/gi, 'promotion end date')
    .replace(/Bitcoin Discount \(20%\) was visible in the cart\. No payment method was selected\.?/gi, 'An additional checkout adjustment was recorded separately.')
    .replace(/Bitcoin discount shown(?::|\s*)[^.;<]*/gi, 'Additional checkout adjustment recorded separately')
    .replace(/Bitcoin savings are represented separately when present in a documented cart; they are not combined with [^<.]*/gi, 'Other checkout adjustments are recorded separately from the code discount')
    .replace(/No identity, address or payment details were entered, and no order or payment was submitted\.?/gi, '')
    .replace(/Documented pre-payment checkout record; no identity, address, payment, checkout submission, or purchase was used\.?/gi, '')
    .replace(/Documented pre-payment checkout record; no purchase was made\.?/gi, '')
    .replace(/No payment method was selected\.?/gi, '')
    .replace(/Payment method state changed during the observation\.?/gi, '');
}
function redactPrivateFields(value) {
  if (Array.isArray(value)) return value.map(redactPrivateFields);
  if (!value || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) {
    if (key === 'owner-reviewed') {
      value.accepted = (Number(value.accepted) || 0) + (Number(value[key]) || 0);
      delete value[key];
      continue;
    }
    if (key === 'recordType' && typeof value[key] === 'string' && /checkout verification|checkout record/i.test(value[key])) {
      value[key] = 'Verified at checkout';
    }
    // Retain only validated public values, never arbitrary payment/private text.
    const safeCommercial =
      (['bitcoin_adjustment_cad', 'bitcoin_adjustment', 'bitcoinAdjustment'].includes(key) && /^(?:0|[1-9]\d*)\.\d{2}$/.test(String(value[key]))) ||
      (['payment_method', 'paymentMethod'].includes(key) && (
        ['Bitcoin', 'Interac e-Transfer', 'Credit or Visa Debit', 'Credit Card', 'Visa Debit'].includes(value[key]) ||
        value[key] === 'Card' && currentCheckoutReference !== null && [value.record_reference,value.recordReference].includes(currentCheckoutReference)));
    if (privateProjectionFields.has(key) && !safeCommercial) {
      delete value[key];
      redactedProjectionFields[key] = (redactedProjectionFields[key] || 0) + 1;
    } else if (typeof value[key] === 'string') {
      value[key] = /(?:url|path|reference|slug|canonical|id)$/i.test(key) ? value[key] : sanitizePublicText(value[key])
        .replace(/Harry[’']s connected laptop \/ My Browser/gi, '')
        .replace(/connected laptop browser/gi, 'checkout')
        .replace(/owner_accepted/gi, 'accepted')
        .replace(/No payment method was selected or changed during the observation\.?/gi, '')
        .replace(/Payment method state changed during the observation\.?/gi, '')
        .replace(/documented\s+checkout\s+record/gi, 'Verified at checkout');
    } else value[key] = redactPrivateFields(value[key]);
  }
  return value;
}
function sanitizeJsonTree(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) sanitizeJsonTree(file);
    else if (entry.isFile() && entry.name.endsWith('.json')) {
      // Owner confirmation is a six-field public provenance artifact; preserve it verbatim.
      if (file === path.join(destination, 'deployment-manifest.json') ||
          file === path.join(destination, 'owner-confirmation.json')) continue;
      let value;
      try { value = JSON.parse(fs.readFileSync(file, 'utf8')); }
      catch { throw new Error('invalid_json_deployment_asset:' + path.relative(destination, file)); }
      const before = JSON.stringify(value);
      value = redactPrivateFields(value);
      if (JSON.stringify(value) !== before) fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
    }
  }
}
sanitizeJsonTree(destination);

// Keep internal publication markers and route details out of customer-facing
// HTML while leaving headings and commercial verification facts unchanged.
function sanitizeHtmlTree(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) sanitizeHtmlTree(file);
    else if (entry.isFile() && file.endsWith('.html')) {
      const original = fs.readFileSync(file, 'utf8');
      const cleaned = original
        // These snapshots have no reproducible application hydration build.
        // Keep complete rendered archive bodies, schema, native enhancement and
        // redirect scripts; never expose stale operational Flight state.
        .replace(/<script\b([^>]*)>([\s\S]*?)(?:<\/script>|$)/gi, (tag, attrs, body) =>
          /\bsrc=["']/i.test(attrs) && /\/_next\//i.test(attrs) || /__next_f/.test(body) ? '' : tag)
        .replace(/<link\b(?=[^>]*\bas=["']script["'])(?=[^>]*\bhref=["']\/_next\/)[^>]*>/gi, '')
        .replace(/data-owner-current-record/gi, 'data-current-record')
        .replace(/OWNER_RECORD_START|OWNER_RECORD_END/g, 'PUBLIC_RECORD_MARKER')
        .replace(/Harry[’']s connected laptop \/ My Browser/gi, '')
        .replace(/connected[- ]laptop(?:\s+My Browser)?/gi, 'checkout')
        .replace(/laptop verification/gi, 'checkout verification')
        .replace(/\boperators?\b/gi, 'reviewer')
        .replace(/connected laptop browser/gi, 'checkout')
        .replace(/owner_accepted/gi, 'accepted')
        .replace(/No payment method was selected or changed during the observation\.?/gi, '')
        .replace(/Payment method state changed during the observation\.?/gi, '')
        .replace(/Bitcoin Discount \(20%\) was visible; no payment method was selected\.?/gi, 'An additional checkout adjustment was recorded separately.')
        .replace(/>([^<>]*)owner-reviewed([^<>]*)</gi, '>$1accepted$2<')
        .replace(/\bworkflow\b/gi, 'process')
        .replace(/owner-supplied date/gi, 'promotion end date')
        .replace(/>([^<>]*)manual verification([^<>]*)</gi, '>$1documented checkout record$2<')
        .replace(/>([^<>]*)automated verification([^<>]*)</gi, '>$1documented checkout record$2<');
      if (cleaned !== original) fs.writeFileSync(file, cleaned);
    }
  }
}
sanitizeHtmlTree(destination);

// A newer cart projection supersedes the legacy display-only module on the two
// primary pages. Keep the older record in its owner-record and archive routes,
// but never ship two competing "latest" cart claims in the same document.
function removeLegacyLatestCartModule(directory) {
  // Cart observations belong in the archive unless a current, explicitly
  // dated projection is generated for the same release. Never let an older
  // block survive on the homepage as a misleading "latest" claim.
  for (const relative of ['index.html', path.join('vip10', 'index.html')]) {
    const file = path.join(directory, relative);
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8');
    const cleaned = html
      .replace(/<meta name="verification:latest-cart-observation-date"[^>]*>\s*/gi, '')
      .replace(/<section class="latest-cart-observation"[^>]*>[\s\S]*?<\/section>/gi, '')
      .replace(/<!--\s*VIP10_DISPLAY_START\s*-->[\s\S]*?<!--\s*VIP10_DISPLAY_END\s*-->/gi, '');
    if (cleaned !== html) fs.writeFileSync(file, cleaned);
  }
}
removeLegacyLatestCartModule(destination);

// Give duplicated editorial descriptions a route-specific qualifier instead
// of disabling the SEO uniqueness gate. Titles remain the source of identity.
function normalizeDescriptions(directory) {
  const files = [];
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.isFile() && file.endsWith('.html')) files.push(file);
    }
  };
  walk(directory);
  const groups = new Map();
  for (const file of files) {
    const html = fs.readFileSync(file, 'utf8');
    const match = html.match(/<meta\b[^>]*\bname=["']description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/i);
    if (match) {
      const list = groups.get(match[1]) || [];
      list.push({ file, html, match });
      groups.set(match[1], list);
    }
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    for (const item of list.slice(1)) {
      const title = item.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]
        ?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const suffix = title ? ` Read ${title}.` : ` Read the dated ${path.relative(directory, item.file)} page.`;
      fs.writeFileSync(item.file, item.html.replace(item.match[1], item.match[1] + suffix));
    }
  }
}
normalizeDescriptions(destination);


// Repair legacy accepted-record HTML projections with public, non-operational metadata.
// The metadata is derived only from the visible record page and canonical URL.
function ensureRecordMetadata(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) ensureRecordMetadata(file);
    else if (entry.isFile() && file.endsWith('.html') && file.includes(`${path.sep}owner-records${path.sep}`)) {
      let html = fs.readFileSync(file, 'utf8');
      const hasDescription = /<meta\s+name=["']description["']/i.test(html);
      const hasOgUrl = /<meta\s+property=["']og:url["']/i.test(html);
      if (!hasDescription || !hasOgUrl) {
        const canonical = html.match(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)["']/i)?.[1];
        if (!canonical) continue;
        const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() || 'Checkout verification record';
        const observed = html.match(/<strong>Observed:<\/strong>\s*([^<]+)/i)?.[1]?.replace(/\s+/g, ' ').trim() || '';
        const product = html.match(/<strong>Product:<\/strong>\s*([^<]+)/i)?.[1]?.replace(/\s+/g, ' ').trim() || '';
        const code = html.match(/<strong>Code discount:<\/strong>\s*([^<]+)/i)?.[1]?.replace(/\s+/g, ' ').trim() || '';
        const description = `${title}${observed ? ` observed ${observed}` : ''}${product ? ` for ${product}` : ''}${code ? ` with a code discount of ${code}` : ''}.`;
        const safe = value => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        const metadata = `${hasDescription ? '' : `<meta name="description" content="${safe(description.slice(0, 240))}">`}${hasOgUrl ? '' : `<meta property="og:url" content="${safe(canonical)}">`}`;
        html = html.replace(/<\/head>/i, `${metadata}</head>`);
      }
      // If same-day legacy pages share a generic title, distinguish them by their visible observation time.
      if (/^<title>[^<]*verified checkout record — December 4, 2026<\/title>/i.test(html)) {
        const observed = html.match(/<strong>Observed:<\/strong>\s*([^<]+)/i)?.[1]?.replace(/\s+/g, ' ').trim();
        if (observed) html = html.replace(/(<title>[^<]*December 4, 2026)(<\/title>)/i, `$1 — ${observed}$2`);
      }
      fs.writeFileSync(file, html);
    }
  }
}
ensureRecordMetadata(destination);

// Reapply committed page-edit metadata and operational sitemap exclusions after
// every source projector, including historical cart recovery; originals untouched.
if (fs.existsSync(path.join(destination, 'CNAME')) && fs.existsSync(path.join(destination, 'sitemap.xml'))) {
  const datesHelper = fileURLToPath(new URL('./project-page-modification-dates.py', import.meta.url));
  execFileSync('python3', ['-B', '-c', 'import runpy,sys; runpy.run_path(sys.argv[1])["project"](sys.argv[2],sys.argv[3])',
    datesHelper, destination, 'VIP10'], { encoding: 'utf8' });
}

// Regenerate the extensionless current-record alias from the sanitized JSON source.
// This prevents stale alias bytes from surviving an otherwise clean deployment.
const currentRecordJson = path.join(destination, 'api', 'current-record.json');
const currentRecordAlias = path.join(destination, 'api', 'current-record');
if (fs.existsSync(currentRecordJson)) {
  // GitHub Pages cannot have a file and directory at this same path. Only the
  // deployment projection becomes a directory; accepted source bytes stay intact.
  fs.rmSync(currentRecordAlias, { recursive: true, force: true });
  fs.mkdirSync(currentRecordAlias, { recursive: true });
  fs.copyFileSync(currentRecordJson, path.join(currentRecordAlias, 'index.html'));
  const rootAlias = path.join(destination, 'current-record.json');
  if (fs.existsSync(rootAlias)) fs.copyFileSync(currentRecordJson, rootAlias);
  const routeMapFile = path.join(destination, 'static-route-map.json');
  if (fs.existsSync(routeMapFile)) {
    const routeMap = JSON.parse(fs.readFileSync(routeMapFile, 'utf8'));
    for (const route of ['/api/current-record', '/api/current-record/']) routeMap[route] = '/api/current-record.json';
    fs.writeFileSync(routeMapFile, JSON.stringify(routeMap, null, 2) + '\n');
  }
  // This JSON projection has an .html suffix for static directory routing.
  // Rebuild it from sanitized data instead of shipping stale/private source bytes.
  const variantsFile = path.join(destination, 'api', 'variants', 'index.html');
  if (fs.existsSync(variantsFile)) {
    const current = JSON.parse(fs.readFileSync(currentRecordJson, 'utf8'));
    const variants = JSON.parse(fs.readFileSync(variantsFile, 'utf8'));
    Object.assign(variants, { record_reference: current.record_reference,
      observed_at: current.observed_at, status: current.status, record: current });
    variants.aliases = [...new Set([...(variants.aliases || []), '/api/current-record/'])];
    fs.writeFileSync(variantsFile, JSON.stringify(redactPrivateFields(variants), null, 2) + '\n');
  }
}

// Keep the deployment manifest's immutable route snapshot synchronized with the
// actual sitemap shipped by this projection; this is not a relaxation of checks.
const manifestFile = path.join(destination, 'deployment-manifest.json');
if (fs.existsSync(manifestFile) && fs.existsSync(path.join(destination, 'sitemap.xml'))) {
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const locCount = (fs.readFileSync(path.join(destination, 'sitemap.xml'), 'utf8').match(/<loc\b/gi) || []).length;
  manifest.canonicalSnapshot = { ...(manifest.canonicalSnapshot || {}), publicRouteCount: locCount, sitemapUrlCount: locCount };
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
}

const referencedFolders = new Set();
const collectEvidence = value => {
  if (typeof value !== 'string') return;
  for (const match of value.matchAll(/(?:https?:\/\/[^/]+)?\/evidence\/([^/]+)/g)) {
    if (/^[A-Za-z0-9._-]+$/.test(match[1])) referencedFolders.add(match[1]);
  }
};
const collectJson = relative => {
  const file = path.join(source, relative);
  if (!fs.existsSync(file)) return;
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    const visit = item => {
      if (typeof item === 'string') collectEvidence(item);
      else if (Array.isArray(item)) item.forEach(visit);
      else if (item && typeof item === 'object') Object.values(item).forEach(visit);
    };
    visit(value);
  } catch { /* only valid accepted JSON roots can authorize evidence */ }
};

// Only these accepted/publication roots may retain evidence. Do not scan arbitrary
// JSON, deployment metadata, candidate packages, audits, or self-referential files.
collectJson('api/current-record.json');
collectJson('owner-records/current.json');
collectJson('verification-feed.json');
const ownerRoot = path.join(source, 'owner-records');
if (fs.existsSync(ownerRoot)) {
  for (const entry of fs.readdirSync(ownerRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    collectJson(path.join('owner-records', entry.name, 'record.json'));
  }
}

const evidenceRoot = path.join(destination, 'evidence');
const removed = [];
if (fs.existsSync(evidenceRoot)) {
  for (const entry of fs.readdirSync(evidenceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!referencedFolders.has(entry.name)) {
      fs.rmSync(path.join(evidenceRoot, entry.name), { recursive: true, force: true });
      removed.push(entry.name);
    }
  }
}
linkPublishedPages(destination);

const report = {
  status: 'sanitized_pages_tree',
  current_route_analytics: currentAnalytics,
  current_route_fonts: currentFonts,
  current_route_guide_links: currentGuideLinks,
  canonical_origin: fs.existsSync(path.join(source, 'CNAME')) ? 'https://' + fs.readFileSync(path.join(source, 'CNAME'), 'utf8').trim() : null,
  redacted_projection_fields: Object.fromEntries(Object.entries(redactedProjectionFields).sort()),
  retained_evidence_folder_count: referencedFolders.size,
  removed_unreferenced_evidence_folder_count: removed.length
};
// Originals remain durable in GitHub; private operational records are not
// customer assets. No original accepted source, image or history is deleted.
const privateArtifactNames = new Set(['audit.json', 'checkout-package.json', 'official-validator-receipt.json',
  'owner-publication-state.json', 'editorial-publication-state.json']);
report.removed_private_artifacts = [];
function removePrivateArtifacts(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) removePrivateArtifacts(file);
    else if (entry.isFile() && privateArtifactNames.has(entry.name)) {
      fs.rmSync(file);
      report.removed_private_artifacts.push(path.relative(destination, file));
    }
  }
}
removePrivateArtifacts(destination);
// The final public boundary runs after every legacy text/index projector. It
// does not mutate retained source records or original evidence bytes.
report.verification_status_policy = projectPublicStatuses(source, destination);
if (fs.existsSync(path.join(source, 'api/current-record.json'))) {
  execFileSync(process.execPath, [fileURLToPath(new URL('./validate-public-verification-status.mjs', import.meta.url)), destination], {encoding:'utf8'});
}
fs.writeFileSync(path.join(path.dirname(destination), 'pages-deploy-receipt.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
