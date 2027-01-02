import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import {boundDateOnly} from './date-only-current.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(repoRoot, 'public');
// A failed new attempt must not leave a previous success receipt reusable.
fs.rmSync(path.join(repoRoot, 'deployment-readback-receipt.json'), {force:true});
const expected = JSON.parse(fs.readFileSync(path.join(publicRoot, 'api/current-record.json'), 'utf8'));
const confirmationPath = path.join(publicRoot,'api/checkout-confirmation.json');
const confirmation = fs.existsSync(confirmationPath) ? JSON.parse(fs.readFileSync(confirmationPath,'utf8')) : null;
const dateOnly = boundDateOnly(publicRoot,expected,confirmation);
const projectionRoot = fs.existsSync(path.join(repoRoot, '.pages-deploy')) ? path.join(repoRoot, '.pages-deploy') : publicRoot;
const origin = process.env.SITE_ORIGIN;
const code = process.env.SITE_CODE;
const slug = typeof code === 'string' ? code.toLowerCase() : '';
const privateFields = new Set(['source_task','evidence_event_key','source_record_reference','source_excerpt_url','evidence_sha256','evidence_digest','evidence_digests','event_key','declared_sha256','declared_hashes','declared_hash_match','sha256','hash','source','record_source']);
const failures = [];
const fail = (stage, route, detail) => failures.push({stage, route, detail: String(detail).slice(0, 500)});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const sha256 = body => createHash('sha256').update(body).digest('hex');
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) {
    if (privateFields.has(key)) delete value[key];
    else value[key] = redact(value[key]);
  }
  return value;
}
function normalizeXml(value) { return value.toString('utf8').replace(/^\uFEFF/, '').replace(/>\s+</g, '><').trim(); }
function localExpected(route) {
  let decoded;
  try { decoded = decodeURIComponent(route.split('?')[0]); }
  catch { throw new Error('invalid asset path encoding'); }
  const projectionPath = /^\/api\/current-record\/?$/.test(decoded) ? '/api/current-record.json'
    : /^\/api\/variants\/?$/.test(decoded) ? '/api/variants/index.html' : decoded;
  const file = path.resolve(projectionRoot, '.' + projectionPath);
  if (!(file.startsWith(projectionRoot + path.sep) || file === path.join(projectionRoot, 'index.html')) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error('local projection asset missing');
  const body = fs.readFileSync(file);
  if (file.toLowerCase().endsWith('.json') || /^\/api\/(?:current-record|variants)\/?$/.test(decoded)) return {kind:'json', body:Buffer.from(JSON.stringify(stable(redact(JSON.parse(body.toString('utf8'))))))};
  if (file.toLowerCase().endsWith('.xml')) return {kind:'xml', body:Buffer.from(normalizeXml(body))};
  return {kind:'bytes', body};
}
function expectedFromFile(file) {
  const candidate = String(file);
  const absoluteInsideProjection = path.isAbsolute(candidate) && (candidate === projectionRoot || candidate.startsWith(projectionRoot + path.sep));
  const resolved = absoluteInsideProjection ? path.resolve(candidate) : path.resolve(projectionRoot, candidate.replace(/^[/\\]+/, ''));
  if (!resolved.startsWith(projectionRoot + path.sep) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) throw new Error('local projection asset missing');
  const body = fs.readFileSync(resolved);
  if (resolved.toLowerCase().endsWith('.json')) return {kind:'json', body:Buffer.from(JSON.stringify(stable(redact(JSON.parse(body.toString('utf8'))))))};
  if (resolved.toLowerCase().endsWith('.xml')) return {kind:'xml', body:Buffer.from(normalizeXml(body))};
  return {kind:'bytes', body};
}
function matches(local, remote) {
  if (local.kind === 'json') {
    try { return JSON.stringify(stable(redact(JSON.parse(remote.toString('utf8'))))) === local.body.toString('utf8'); }
    catch { return false; }
  }
  if (local.kind === 'xml') return normalizeXml(remote) === local.body.toString('utf8');
  return sha256(local.body) === sha256(remote);
}
async function request(route, cacheBusted = false, queryName = 'readback') {
  let current = new URL(route, origin);
  if (current.origin !== origin) throw new Error('unexpected destination origin');
  const token = cacheBusted ? `${process.env.GITHUB_RUN_ID || 'manual'}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` : null;
  // Core propagation and HTML variants already own their retry loops.
  // Keep a single budget across all redirects for each asset or alias GET.
  const limit = ['asset_check','alias_check'].includes(queryName) ? 3 : 1;
  let attempt = 1;
  for (let redirects = 0; redirects <= 8; redirects++) {
    if (cacheBusted) current.searchParams.set(queryName, token);
    let response;
    for (;;) {
      response = await fetch(current, {headers:cacheBusted ? {'Cache-Control':'no-cache, no-store',Pragma:'no-cache'} : {}, signal:AbortSignal.timeout(20000), redirect:'manual'});
      if (![502,503,504].includes(response.status) || attempt >= limit) break;
      await response.body?.cancel();
      await sleep(1000 * attempt++);
    }
    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`redirect without Location (HTTP ${response.status})`);
      const next = new URL(location, current);
      if (next.origin !== origin) throw new Error('redirect left canonical origin');
      if (redirects === 8) throw new Error('redirect limit exceeded');
      current = next;
      continue;
    }
    if (!response.ok) throw new Error(`HTTP/origin mismatch (${response.status})`);
    if (new URL(response.url).origin !== origin) throw new Error('final response left canonical origin');
    return {body:Buffer.from(await response.arrayBuffer()), final:response.url, attempt};
  }
  throw new Error('redirect limit exceeded');
}
function walkFiles(directory, result = []) {
  for (const entry of fs.readdirSync(directory, {withFileTypes:true})) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walkFiles(full, result);
    else if (entry.isFile()) result.push(full);
  }
  return result;
}
const toRoute = relative => '/' + relative.split(path.sep).map(encodeURIComponent).join('/');
const assertConfig = () => {
  if (!['VIP10','GROWTH10'].includes(code) || origin !== `https://growthguys${slug}.ca`) throw new Error('site configuration mismatch');
};
assertConfig();
if (expected.code !== code || !expected.record_reference || !expected.record_url) throw new Error('source identity missing');
if (!dateOnly && (!/^\/evidence\/[A-Za-z0-9_.\/-]+$/.test(expected.evidence_url || '') || !/^[a-f0-9]{64}$/.test(expected.evidence_sha256 || ''))) throw new Error('original_same_site_evidence_identity_required');
const recordDir = expected.record_url.endsWith('/') ? expected.record_url : `${expected.record_url}/`;

// Retry primary network readback during propagation; keep its final failures and still run all other audits.
const coreRoutes = ['/api/current-record.json','/','/verification-archive/','/verification-feed.json',`${recordDir}record.json`,'/sitemap.xml'];
let core = new Map();
for (let attempt = 1; attempt <= 10; attempt++) {
  const pairs = await Promise.all(coreRoutes.map(async route => {
    try { return [route, await request(route, true)]; }
    catch (error) { return [route, {error}]; }
  }));
  core = new Map(pairs);
  if (pairs.every(([, value]) => !value.error)) break;
  if (attempt < 10) await sleep(8000);
}
for (const [route, value] of core) if (value.error) fail('primary_surface', route, value.error.message);
const getBody = route => core.get(route)?.body;
let current, record, feed;
for (const [route, variable, label] of [['/api/current-record.json','current','current'],[`${recordDir}record.json`,'record','detail'],['/verification-feed.json','feed','feed']]) {
  const body = getBody(route);
  if (!body) continue;
  try {
    const value = JSON.parse(body.toString('utf8'));
    if (variable === 'current') current = value;
    if (variable === 'record') record = value;
    if (variable === 'feed') feed = value;
  } catch (error) { fail('record_projection', route, `invalid JSON (${error.message})`); }
}
for (const [label, value, route] of [['current',current,'/api/current-record.json'],['detail',record,`${recordDir}record.json`]]) {
  if (!value) continue;
  for (const field of privateFields) if (Object.hasOwn(value, field)) fail('privacy_projection', route, `private projection field present (${field})`);
  for (const field of dateOnly ? Object.keys(expected) : ['code','record_reference','observed_at','product_name','total_cad','evidence_url']) if (value[field] !== expected[field]) fail('record_projection', route, `${label} field mismatch (${field})`);
  if (dateOnly && Object.keys(value).sort().join(',')!==Object.keys(expected).sort().join(',')) fail('record_projection',route,'date-only record has unexpected fields');
}
const home = getBody('/')?.toString('utf8');
if (home) {
  if (dateOnly ? !(home.includes(expected.record_reference) && home.includes(expected.verification_date) && home.includes('Ipamorelin 10 mg') && home.includes('CAD $7.00')) : !(home.includes(expected.record_reference) && home.includes(expected.product_name) && home.includes(expected.total_cad))) fail('record_projection','/','homepage content projection mismatch');
  if (!(home.split('</head>')[0]?.includes(expected.record_reference) && home.includes(origin + '/'))) fail('record_projection','/','homepage metadata projection mismatch');
}
const archive = getBody('/verification-archive/')?.toString('utf8');
if (archive && !archive.includes(expected.record_reference)) fail('record_projection','/verification-archive/','archive missing current record');
if (feed && !(feed.records || feed.items || []).some(item => (item.recordReference || item.id) === expected.record_reference)) fail('record_projection','/verification-feed.json','feed missing current record');
const sitemap = getBody('/sitemap.xml')?.toString('utf8');
if (sitemap && !sitemap.includes(new URL(recordDir, origin).href)) fail('record_projection','/sitemap.xml','sitemap missing current record');

let evidenceReadback = {url:expected.evidence_url ? new URL(expected.evidence_url, origin).href : null, status:expected.evidence_url ? 'unconfirmed' : 'not_provided'};
if (dateOnly) {
  // A date-only personal confirmation does not claim a newly captured screenshot.
  // Still independently hash every retained historical original image.
  const originals=walkFiles(path.join(publicRoot,'evidence')).filter(file=>/\.(?:png|jpe?g|webp)$/i.test(file) && fs.existsSync(path.join(projectionRoot,path.relative(publicRoot,file))));
  let checked=0, cursor=0;
  await Promise.all(Array.from({length:8},async()=>{while(cursor<originals.length){const file=originals[cursor++],route=toRoute(path.relative(publicRoot,file));try{const result=await request(route,true);if(sha256(result.body)!==sha256(fs.readFileSync(file)))throw Error('historical original hash mismatch');checked++;}catch(error){fail('historical_evidence_readback',route,error.message);}}}));
  evidenceReadback={url:new URL(recordDir+'record.json',origin).href,status:'date_only_archive_match',historical_originals_checked:checked,historical_originals_total:originals.length};
}
if (expected.evidence_url) {
  const evidenceURL = new URL(expected.evidence_url, origin);
  if (evidenceURL.origin === origin) {
    try {
      const result = await request(evidenceURL.href, true);
      if (expected.evidence_sha256 && sha256(result.body) !== expected.evidence_sha256) fail('evidence_readback', evidenceURL.pathname, 'evidence hash mismatch');
      evidenceReadback = {url:evidenceURL.href,status:'match'};
    } catch (error) { fail('evidence_readback', evidenceURL.pathname, error.message); }
  } else evidenceReadback = {url:evidenceURL.href,status:'external_reference_not_fetched'};
}

const routeVariants = await confirmAllSlashVariants();
const publicAssets = await confirmAllPublicJsonXmlAssets();
const apiAliases = await confirmApiAliases();
const runId = process.env.GITHUB_RUN_ID || null;
if (failures.length) {
  console.error(JSON.stringify({status:'live_readback_failed',code,issueCount:failures.length,failures},null,2));
  process.exitCode = 1;
} else {
  const surfaces = ['/',`/${slug}/`,'/verification-archive/',`${recordDir}record.json`,'/api/current-record.json','/api/current-record','/owner-records/current.json','/verification-feed.json','/api/verification-feed.json','/feed.xml','/api/verification-history.json','/api/evidence-index.json','/sitemap.xml'];
  const receipt = {
    schema_version:1, site:code, canonical_origin:origin, publication_status:'live_publication_confirmed',
    current_record_reference:expected.record_reference, observed_at:expected.observed_at ?? null, published_at:expected.published_at || null,
    ...(dateOnly ? {verification_date:expected.verification_date,verification_date_precision:'date',confirmation_record_url:recordDir+'record.json'} : {}),
    confirmed_at:new Date().toISOString(), source_commit:process.env.GITHUB_SHA || null, workflow_run_id:runId,
    workflow_run_attempt:process.env.GITHUB_RUN_ATTEMPT || null,
    deployment_url:process.env.PAGES_DEPLOY_URL || null,
    workflow_run_url:runId ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${runId}` : null,
    primary_surface_checklist:surfaces.map(route=>({url:new URL(route,origin).href,record_reference:expected.record_reference,observed_at:expected.observed_at,status:'match'})),
    evidence_readback:{...evidenceReadback,record_reference:expected.record_reference,observed_at:expected.observed_at},
    api_alias_cache_readbacks:apiAliases, declared_route_variant_readbacks:routeVariants, exhaustive_public_asset_readbacks:publicAssets
  };
  fs.writeFileSync(path.join(repoRoot,'deployment-readback-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify({status:'published_and_live_confirmed',code,record_reference:expected.record_reference,observed_at:expected.observed_at,run_id:runId,confirmed_at:receipt.confirmed_at,htmlVariantCount:routeVariants.length,publicJsonXmlAssetCount:publicAssets.length,issueCount:0}));
}

async function confirmAllSlashVariants() {
  const routeMap = JSON.parse(fs.readFileSync(path.join(projectionRoot,'static-route-map.json'),'utf8'));
  const targets = new Map();
  for (const [route,file] of Object.entries(routeMap)) if (route !== '/' && route.endsWith('/') && typeof file === 'string' && file.endsWith('/index.html') && !route.split('/').includes('..')) targets.set(route,file);
  for (const file of walkFiles(projectionRoot)) {
    if (path.basename(file) !== 'index.html' || file === path.join(projectionRoot,'index.html')) continue;
    const relative = path.relative(projectionRoot,file);
    const route = '/' + relative.split(path.sep).slice(0,-1).map(encodeURIComponent).join('/') + '/';
    if (!targets.has(route)) targets.set(route,relative);
  }
  const queue = [['/','index.html'],...targets.entries()];
  const report = [];
  let cursor = 0;
  await Promise.all(Array.from({length:10},async()=>{
    while(cursor < queue.length) {
      const [route,file] = queue[cursor++];
      let local;
      try { local = expectedFromFile(file); }
      catch(error) { fail('html_variant',route,`local projection unavailable (${error.message})`); report.push({route,status:'unconfirmed',error:'local projection unavailable'}); continue; }
      const variants = route === '/' ? ['/','/index.html'] : [route,route.slice(0,-1),`${route}index.html`];
      const checks = await Promise.all(variants.flatMap(variant=>[false,true].map(async cacheBusted=>{
        let lastError = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
          try {
            const result=await request(variant,cacheBusted,'variant_check');
            if(!matches(local,result.body)) throw new Error('stale or different content');
            return {path:variant,cache_busted:cacheBusted,attempt,final:result.final,status:'match'};
          } catch(error) {
            lastError = error;
            const retryable = /HTTP\/origin mismatch \(5\d\d\)|timed out|timeout/i.test(String(error.message));
            if(!retryable || attempt === 3) break;
            await sleep(1000 * attempt);
          }
        }
        fail('html_variant',variant,`cache_busted=${cacheBusted}: ${lastError?.message || 'unknown readback failure'}`);
        return {path:variant,cache_busted:cacheBusted,status:'unconfirmed',error:lastError?.message || 'unknown readback failure'};
      })));
      report.push({route,status:checks.every(x=>x.status==='match')?'match':'unconfirmed',variants:checks});
    }
  }));
  return report;
}

async function confirmAllPublicJsonXmlAssets() {
  const discovered = walkFiles(projectionRoot).filter(file=>/\.(?:json|xml)$/i.test(file)).map(file=>toRoute(path.relative(projectionRoot,file))).sort();
  const requiredAliases = ['/api/current-record.json','/api/current-record','/api/current-record/','/current-record.json','/api/variants','/api/variants/','/owner-records/current.json','/verification-feed.json','/api/verification-feed.json','/feed.xml','/api/verification-history.json','/api/evidence-index.json','/sitemap.xml'];
  // Only require aliases that exist in this site-specific projection. Optional
  // feeds are still audited whenever the authoritative site actually publishes them.
  const applicableAliases = requiredAliases.filter(route => {
    const candidate = /^\/api\/current-record\/?$/.test(route) ? '/api/current-record.json'
      : /^\/api\/variants\/?$/.test(route) ? '/api/variants/index.html' : route;
    return code === 'VIP10' || fs.existsSync(path.resolve(projectionRoot, '.' + candidate));
  });
  const routes = [...new Set([...discovered,...applicableAliases])];
  const report = [];
  let cursor = 0;
  await Promise.all(Array.from({length:10},async()=>{
    while(cursor < routes.length) {
      const route = routes[cursor++];
      let local;
      try { local = localExpected(route); }
      catch(error) { fail('public_asset',route,`local projection unavailable (${error.message})`); report.push({route,status:'unconfirmed',error:'local projection unavailable'}); continue; }
      const checks = await Promise.all([false,true].map(async cacheBusted=>{
        try { const result=await request(route,cacheBusted,'asset_check'); if(!matches(local,result.body)) throw new Error('body/substantive content differs from clean projection'); return {cache_busted:cacheBusted,attempt:result.attempt,final:result.final,status:'match'}; }
        catch(error) { fail('public_asset',route,`cache_busted=${cacheBusted}: ${error.message}`); return {cache_busted:cacheBusted,status:'unconfirmed',error:error.message}; }
      }));
      report.push({route,status:checks.every(x=>x.status==='match')?'match':'unconfirmed',variants:checks});
    }
  }));
  return report;
}

async function confirmApiAliases() {
  const allAliases = ['/api/current-record.json','/api/current-record','/api/current-record/','/current-record.json','/api/variants','/api/variants/','/owner-records/current.json','/verification-feed.json','/api/verification-feed.json','/feed.xml','/api/verification-history.json','/api/evidence-index.json','/sitemap.xml'];
  const aliases = allAliases.filter(route => {
    const candidate = /^\/api\/current-record\/?$/.test(route) ? '/api/current-record.json'
      : /^\/api\/variants\/?$/.test(route) ? '/api/variants/index.html' : route;
    return code === 'VIP10' || fs.existsSync(path.resolve(projectionRoot, '.' + candidate));
  });
  const report = [];
  for(const route of aliases) {
    let local;
    try { local=localExpected(route); }
    catch(error) { fail('api_alias',route,`local projection unavailable (${error.message})`); report.push({url:new URL(route,origin).href,status:'unconfirmed',error:'local projection unavailable'}); continue; }
    for(const cacheBusted of [false,true]) {
      try { const result=await request(route,cacheBusted,'alias_check'); if(!matches(local,result.body)) throw new Error('body/substantive content differs from clean projection'); report.push({url:new URL(route,origin).href,cache_busted:cacheBusted,attempt:result.attempt,final:result.final,status:'match',record_reference:expected.record_reference,observed_at:expected.observed_at}); }
      catch(error) { fail('api_alias',route,`cache_busted=${cacheBusted}: ${error.message}`); report.push({url:new URL(route,origin).href,cache_busted:cacheBusted,status:'unconfirmed',error:error.message}); }
    }
  }
  return report;
}
