import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = path.resolve(repoRoot, process.argv[2] ?? 'public');
const issues = [];
const addIssue = (code, subject, detail = '') => issues.push({ code, subject, ...(detail ? { detail } : {}) });
const readJson = (file, label) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { addIssue('invalid_json', label, error.message); return null; }
};
const decodeEntities = value => String(value ?? '')
  .replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
  .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&nbsp;/gi, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
const parseAttributes = tag => {
  const attrs = Object.create(null);
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
};
const normalizeText = value => decodeEntities(String(value ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const uniqueKey = value => normalizeText(value).toLocaleLowerCase('en').replace(/\s+/g, ' ');
const meaningful = (value, minimumLength, minimumWords) => {
  const text = normalizeText(value);
  const words = text.split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word));
  return text.length >= minimumLength && words.length >= minimumWords && /[\p{L}]{3}/iu.test(text)
    && !/^(?:home|homepage|index|untitled|page|coming soon|test|description)$/i.test(text);
};
const safePublicFile = relativePath => {
  if (typeof relativePath !== 'string' || !relativePath.trim()) return null;
  const clean = relativePath.replace(/^\/+/, '');
  const full = path.resolve(publicDir, clean);
  return full.startsWith(publicDir + path.sep) || full === path.join(publicDir, 'index.html') ? full : null;
};
const walkFiles = (directory, result = []) => {
  if (!fs.existsSync(directory)) return result;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walkFiles(full, result);
    else if (entry.isFile()) result.push(full);
  }
  return result;
};
const parseMetadata = (html, subject) => {
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map(match => parseAttributes(match[0]));
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map(match => parseAttributes(match[0]));
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
  const descriptionTags = metas.filter(item => (item.name ?? '').toLowerCase() === 'description');
  const robots = metas.filter(item => /^(?:robots|googlebot(?:-news)?|bingbot|yandex|baiduspider|slurp|duckduckbot)$/i.test(item.name ?? ''))
    .map(item => item.content ?? '').join(',');
  const canonicalTags = links.filter(item => (item.rel ?? '').toLowerCase().split(/\s+/).includes('canonical'));
  const ogUrlTags = metas.filter(item => (item.property ?? '').toLowerCase() === 'og:url');
  if (canonicalTags.length > 1) addIssue('canonical_tag_duplicated', subject, `${canonicalTags.length} canonical links`);
  if (ogUrlTags.length > 1) addIssue('og_url_duplicated', subject, `${ogUrlTags.length} og:url tags`);
  const jsonLd = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)]
    .filter(match => (parseAttributes(`<script ${match[1]}>`).type ?? '').toLowerCase().split(';')[0].trim() === 'application/ld+json')
    .map(match => match[2].trim());
  for (const [index, source] of jsonLd.entries()) {
    try { JSON.parse(source); }
    catch (error) { addIssue('invalid_json_ld', `${subject}#${index + 1}`, error.message); }
  }
  return {
    title: titleMatch ? normalizeText(titleMatch[1]) : '',
    descriptions: descriptionTags.map(item => normalizeText(item.content ?? '')),
    robots,
    canonical: canonicalTags[0]?.href ?? '',
    ogUrl: ogUrlTags[0]?.content ?? '',
  };
};
const resolveUrl = (value, subject, kind) => {
  if (!value) return null;
  try { return new URL(value); }
  catch (error) { addIssue(`${kind}_invalid`, subject, error.message); return null; }
};
const routeVariants = route => route === '/' ? ['/'] : [route, route.endsWith('/') ? route.slice(0, -1) : `${route}/`];
const lookupRoute = (route, routeMap) => {
  for (const candidate of routeVariants(route)) {
    if (Object.hasOwn(routeMap, candidate)) return { key: candidate, output: routeMap[candidate] };
  }
  return null;
};
// The owner explicitly excludes these two retained operational documents.
// Their metadata and self-canonicals remain validated; customer routes are not exempt.
const operationalSitemapPaths = new Set(['/evidence-system-status/', '/verification-ledger/']);

if (!fs.existsSync(publicDir)) {
  console.error(JSON.stringify({ status: 'failed', error: 'public_directory_missing', publicDir }));
  process.exit(1);
}
const manifest = readJson(path.join(publicDir, 'deployment-manifest.json'), 'deployment-manifest.json') ?? {};
const routeMap = readJson(path.join(publicDir, 'static-route-map.json'), 'static-route-map.json') ?? {};
const canonicalSnapshot = manifest.canonicalSnapshot ?? {};
let expectedOrigin;
try {
  expectedOrigin = new URL(manifest.canonicalOrigin);
  if (expectedOrigin.protocol !== 'https:' || expectedOrigin.pathname !== '/' || expectedOrigin.search || expectedOrigin.hash || expectedOrigin.username || expectedOrigin.password) {
    addIssue('invalid_expected_origin', 'deployment-manifest.json', 'canonicalOrigin must be a clean HTTPS origin');
  }
} catch {
  addIssue('invalid_expected_origin', 'deployment-manifest.json', 'canonicalOrigin is missing or invalid');
}

let sitemap = '';
try { sitemap = fs.readFileSync(path.join(publicDir, 'sitemap.xml'), 'utf8'); }
catch (error) { addIssue('sitemap_missing', 'sitemap.xml', error.message); }
const rawLocs = [...sitemap.matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/gi)].map(match => decodeEntities(match[1].trim()));
const declaredLocCount = (sitemap.match(/<loc\b/gi) ?? []).length;
if (declaredLocCount !== rawLocs.length) addIssue('sitemap_loc_parse_mismatch', 'sitemap.xml', `${declaredLocCount} loc tags, ${rawLocs.length} parsed`);
for (const [label, count] of [
  ['canonicalSnapshot.publicRouteCount', canonicalSnapshot.publicRouteCount],
  ['canonicalSnapshot.sitemapUrlCount', canonicalSnapshot.sitemapUrlCount],
]) {
  if (!Number.isInteger(count) || rawLocs.length !== count) addIssue('sitemap_count_mismatch', label, `sitemap has ${rawLocs.length} URLs; manifest says ${count}`);
}

const sitemapUrls = new Set();
const sitemapPaths = new Set();
const sitemapFiles = new Set();
const titles = new Map();
const descriptions = new Map();
for (const location of rawLocs) {
  let url;
  try { url = new URL(location); }
  catch (error) { addIssue('sitemap_url_invalid', location, error.message); continue; }
  if (url.protocol !== 'https:') addIssue('sitemap_url_not_https', location);
  if (expectedOrigin && url.origin !== expectedOrigin.origin) addIssue('sitemap_host_mismatch', location, `expected ${expectedOrigin.origin}`);
  if (url.username || url.password || url.search || url.hash) addIssue('sitemap_url_noncanonical_parts', location);
  if (sitemapUrls.has(url.href)) addIssue('duplicate_sitemap_url', location);
  sitemapUrls.add(url.href);
  let route;
  try { route = decodeURIComponent(url.pathname); }
  catch (error) { addIssue('sitemap_path_invalid_encoding', location, error.message); continue; }
  sitemapPaths.add(route);
  if (operationalSitemapPaths.has(route)) addIssue('operational_route_in_sitemap', location);
  const mapped = lookupRoute(route, routeMap);
  if (!mapped) {
    addIssue('sitemap_route_unmapped', location);
    continue;
  }
  const file = safePublicFile(mapped.output);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile() || !file.toLowerCase().endsWith('.html')) {
    addIssue('sitemap_route_missing_html', location, `route map target is ${String(mapped.output)}`);
    continue;
  }
  sitemapFiles.add(file);
  const metadata = parseMetadata(fs.readFileSync(file, 'utf8'), path.relative(publicDir, file));
  if (/\bnoindex\b/i.test(metadata.robots)) addIssue('sitemap_route_noindex', location, path.relative(publicDir, file));
  const canonical = resolveUrl(metadata.canonical, location, 'sitemap_canonical');
  const ogUrl = resolveUrl(metadata.ogUrl, location, 'sitemap_og_url');
  if (!canonical || canonical.href !== url.href) addIssue('sitemap_canonical_mismatch', location, `found ${metadata.canonical || '(missing)'}`);
  if (!ogUrl || ogUrl.href !== url.href) addIssue('sitemap_og_url_mismatch', location, `found ${metadata.ogUrl || '(missing)'}`);
  if (metadata.descriptions.length !== 1) addIssue('description_missing_or_duplicated', location, `${metadata.descriptions.length} description tags`);
  if (!meaningful(metadata.title, 10, 2)) addIssue('title_not_meaningful', location, metadata.title || 'title missing');
  const description = metadata.descriptions[0] ?? '';
  if (!meaningful(description, 35, 4)) addIssue('description_not_meaningful', location, description || 'description missing');
  const titleKey = uniqueKey(metadata.title);
  const descriptionKey = uniqueKey(description);
  if (titleKey && titles.has(titleKey)) addIssue('duplicate_title', location, `duplicates ${titles.get(titleKey)}`);
  else if (titleKey) titles.set(titleKey, location);
  if (descriptionKey && descriptions.has(descriptionKey)) addIssue('duplicate_description', location, `duplicates ${descriptions.get(descriptionKey)}`);
  else if (descriptionKey) descriptions.set(descriptionKey, location);
}

const mappedHtmlFiles = new Map();
for (const [route, output] of Object.entries(routeMap)) {
  if (typeof route !== 'string' || !route.startsWith('/') || /[?#]/.test(route)) {
    addIssue('route_map_key_invalid', String(route));
    continue;
  }
  const file = safePublicFile(output);
  if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    addIssue('route_map_target_missing', route, String(output));
    continue;
  }
  if (!file.toLowerCase().endsWith('.html')) continue;
  mappedHtmlFiles.set(file, mappedHtmlFiles.get(file) ?? []);
  mappedHtmlFiles.get(file).push(route);
}

for (const [file, routes] of mappedHtmlFiles) {
  const relative = path.relative(publicDir, file).split(path.sep).join('/');
  const metadata = parseMetadata(fs.readFileSync(file, 'utf8'), relative);
  const noindex = /\bnoindex\b/i.test(metadata.robots);
  const canonical = resolveUrl(metadata.canonical, relative, 'route_canonical');
  if (canonical && expectedOrigin && canonical.origin !== expectedOrigin.origin) addIssue('route_canonical_wrong_host', relative, metadata.canonical);
  const ogUrl = resolveUrl(metadata.ogUrl, relative, 'route_og_url');
  if (ogUrl && expectedOrigin && ogUrl.origin !== expectedOrigin.origin) addIssue('route_og_url_wrong_host', relative, metadata.ogUrl);

  if (noindex) {
    const aliasIsInSitemap = routes.some(route => routeVariants(route).some(variant =>
      expectedOrigin && sitemapUrls.has(expectedOrigin.origin + variant)));
    if (aliasIsInSitemap) addIssue('noindex_alias_in_sitemap', relative, routes.join(', '));
    if (canonical && expectedOrigin && canonical.origin === expectedOrigin.origin && !sitemapUrls.has(canonical.href)) {
      addIssue('noindex_alias_target_not_in_sitemap', relative, canonical.href);
    }
    continue;
  }

  if (!canonical) addIssue('indexable_route_canonical_missing', relative);
  if (!ogUrl) addIssue('indexable_route_og_url_missing', relative);
  if (metadata.descriptions.length !== 1) addIssue('indexable_route_description_missing_or_duplicated', relative, `${metadata.descriptions.length} description tags`);
  if (!meaningful(metadata.title, 10, 2)) addIssue('indexable_route_title_not_meaningful', relative, metadata.title || 'title missing');
  if (!meaningful(metadata.descriptions[0] ?? '', 35, 4)) addIssue('indexable_route_description_not_meaningful', relative, metadata.descriptions[0] || 'description missing');
  if (!canonical || !expectedOrigin || canonical.origin !== expectedOrigin.origin) continue;
  const intentionalOperationalOmission = operationalSitemapPaths.has(canonical.pathname)
    && relative === `${canonical.pathname.slice(1)}index.html`;
  if (!intentionalOperationalOmission && !sitemapUrls.has(canonical.href)) addIssue('indexable_route_missing_from_sitemap', relative, canonical.href);
  const canonicalRoute = lookupRoute(canonical.pathname, routeMap);
  const canonicalFile = canonicalRoute ? safePublicFile(canonicalRoute.output) : null;
  if (!canonicalFile || canonicalFile !== file) addIssue('indexable_route_not_self_canonical', relative, `${canonical.href} maps to ${canonicalRoute?.output ?? '(unmapped)'}`);
}

// Legacy observation pages are retained for direct reference but are not declared public routes.
// They must not advertise a broken canonical or remain search-indexable outside the sitemap.
const observationsDir = path.join(publicDir, 'observations');
for (const file of walkFiles(observationsDir).filter(file => path.basename(file).toLowerCase() === 'index.html')) {
  const relative = path.relative(publicDir, file).split(path.sep).join('/');
  const route = `/${relative.slice(0, -'index.html'.length)}`;
  const metadata = parseMetadata(fs.readFileSync(file, 'utf8'), relative);
  const location = expectedOrigin ? expectedOrigin.origin + route : '';
  if (!/\bnoindex\b/i.test(metadata.robots)) addIssue('orphan_observation_not_noindex', relative);
  if (metadata.canonical !== location) addIssue('orphan_observation_canonical_mismatch', relative, `expected ${location}, found ${metadata.canonical || '(missing)'}`);
  if (Object.hasOwn(routeMap, route) || sitemapUrls.has(location)) addIssue('orphan_observation_declared_public', relative, location);
}

const allHtmlFiles = walkFiles(publicDir).filter(file => file.toLowerCase().endsWith('.html'));
const summary = {
  status: issues.length ? 'failed' : 'passed',
  publicRouteCount: canonicalSnapshot.publicRouteCount ?? null,
  sitemapUrlCount: canonicalSnapshot.sitemapUrlCount ?? null,
  sitemapLocCount: rawLocs.length,
  routeMapEntryCount: Object.keys(routeMap).length,
  mappedHtmlFileCount: mappedHtmlFiles.size,
  sitemapHtmlFileCount: sitemapFiles.size,
  uniqueTitles: titles.size,
  uniqueDescriptions: descriptions.size,
  orphanHtmlFileCount: allHtmlFiles.filter(file => !mappedHtmlFiles.has(file)).length,
  issueCount: issues.length,
};
if (issues.length) {
  console.error(JSON.stringify({ ...summary, issues }, null, 2));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify(summary));
}
