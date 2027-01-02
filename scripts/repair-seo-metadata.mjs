import fs from 'node:fs';
import path from 'node:path';
const publicDir = path.resolve(process.argv[2] ?? 'public');
const manifestPath = path.join(publicDir, 'deployment-manifest.json');
const routeMapPath = path.join(publicDir, 'static-route-map.json');
const sitemapPath = path.join(publicDir, 'sitemap.xml');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const routeMap = JSON.parse(fs.readFileSync(routeMapPath, 'utf8'));
const sitemap = fs.readFileSync(sitemapPath, 'utf8');
const origin = new URL(manifest.canonicalOrigin).origin;
const esc = value => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const text = value => String(value ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const routeVariants = route => route === '/' ? ['/'] : [route, route.endsWith('/') ? route.slice(0, -1) : `${route}/`];
const findOutput = route => { for (const candidate of routeVariants(route)) if (routeMap[candidate]) return routeMap[candidate]; return null; };
const titleOf = html => text(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]) || 'Growth Guys discount code record';
const descriptionOf = html => text(html.match(/<meta\s+name=["']description["'][^>]*content=["']([^"']*)["'][^>]*>/i)?.[1]);
const canonicalOf = html => html.match(/<link\s+rel=["']canonical["'][^>]*href=["']([^"']+)["'][^>]*>/i)?.[1] ?? '';
const replaceOrAddMeta = (html, name, value) => {
  const tag = name === 'og:url' ? `<meta property="og:url" content="${esc(value)}">` : `<meta name="description" content="${esc(value.slice(0, 240))}">`;
  const attr = name === 'og:url' ? /(?:property=["']og:url["']|["']og:url["'][^>]*property)/i : /(?:name=["']description["']|["']description["'][^>]*name)/i;
  let found = false;
  const next = html.replace(/<meta\b[^>]*>/gi, current => {
    if (!attr.test(current)) return current;
    if (found) return '';
    found = true;
    return tag;
  });
  return found ? next : next.replace(/<\/head>/i, `${tag}</head>`);
};

const locs = [...sitemap.matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc\s*>/gi)].map(m => text(m[1]));
const files = new Map();
for (const loc of locs) { const url = new URL(loc); const output = findOutput(url.pathname); if (!output) continue; const file = path.join(publicDir, output.replace(/^\//, '')); if (fs.existsSync(file) && file.endsWith('.html') && !files.has(file)) files.set(file, { loc, url }); }
const seenDescriptions = new Map();
let changed = 0;
for (const [file, { loc, url }] of files) {
  const before = fs.readFileSync(file, 'utf8'); let html = before;
  const canonical = canonicalOf(html) || `${origin}${url.pathname}`;
  let description = descriptionOf(html);
  if (!description) { const observed = text(html.match(/<strong>Observed:<\/strong>\s*([^<]+)/i)?.[1]); const product = text(html.match(/<strong>Product:<\/strong>\s*([^<]+)/i)?.[1]); description = `${titleOf(html)}${observed ? ` observed ${observed}` : ''}${product ? ` for ${product}` : ''}.`; }
  const key = description.toLocaleLowerCase('en').replace(/\s+/g, ' ').trim();
  if (seenDescriptions.has(key)) { const routeLabel = url.pathname.replace(/^\/+|\/+$/g, '').replaceAll('/', ' › ') || 'homepage'; description = `${description.replace(/[.。]+$/, '')}. Read the ${routeLabel} page for this site-specific record.`; }
  seenDescriptions.set(description.toLocaleLowerCase('en').replace(/\s+/g, ' ').trim(), loc);
  html = replaceOrAddMeta(html, 'description', description); html = replaceOrAddMeta(html, 'og:url', canonical);
  if (html !== before) { fs.writeFileSync(file, html); changed++; }
}
manifest.canonicalSnapshot = { ...(manifest.canonicalSnapshot ?? {}), publicRouteCount: locs.length, sitemapUrlCount: locs.length };
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ status: 'seo_projection_repaired', changedFiles: changed, sitemapUrlCount: locs.length }));
