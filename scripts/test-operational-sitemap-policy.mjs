import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const validator = fileURLToPath(new URL('./validate-seo-snapshot.mjs', import.meta.url));
const origin = 'https://growthguysvip10.ca';
function fixture(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vip10-operational-sitemap-'));
  const map = {'/':'index.html','/evidence-system-status/':'evidence-system-status/index.html','/verification-ledger/':'verification-ledger/index.html'};
  for (const [route, relative] of Object.entries(map)) {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), {recursive:true});
    fs.writeFileSync(full, `<html><head><title>Documented page ${route} with real content</title><meta name="description" content="A retained documented page with readable facts and a stable public canonical address."><link rel="canonical" href="${origin}${route}"><meta property="og:url" content="${origin}${route}"></head><body><h1>Retained content</h1></body></html>`);
  }
  fs.writeFileSync(path.join(root,'static-route-map.json'), JSON.stringify(map));
  setSitemap(root, ['/']);
  try { run(root); } finally { fs.rmSync(root,{recursive:true,force:true}); }
}
function setSitemap(root, routes) {
  fs.writeFileSync(path.join(root,'sitemap.xml'), '<urlset>'+routes.map(route=>`<url><loc>${origin}${route}</loc></url>`).join('')+'</urlset>');
  fs.writeFileSync(path.join(root,'deployment-manifest.json'),JSON.stringify({canonicalOrigin:origin,canonicalSnapshot:{publicRouteCount:routes.length,sitemapUrlCount:routes.length}}));
}
function check(root) {
  const result=spawnSync(process.execPath,[validator,root],{encoding:'utf8'});
  return {status:result.status,text:result.stdout+result.stderr};
}
test('only the two explicitly excluded operational documents may remain outside sitemap',()=>fixture(root=>{
  const originals=['evidence-system-status/index.html','verification-ledger/index.html'].map(p=>fs.readFileSync(path.join(root,p)));
  assert.equal(check(root).status,0);
  originals.forEach((raw,i)=>assert.deepEqual(fs.readFileSync(path.join(root,['evidence-system-status/index.html','verification-ledger/index.html'][i])),raw));
}));
test('missing customer route still fails even when manifest counts agree',()=>fixture(root=>{
  setSitemap(root,[]); const result=check(root); assert.notEqual(result.status,0); assert.match(result.text,/indexable_route_missing_from_sitemap/);
}));
test('including an operational route now fails the explicit owner policy',()=>fixture(root=>{
  setSitemap(root,['/','/verification-ledger/']); const result=check(root); assert.notEqual(result.status,0); assert.match(result.text,/operational_route_in_sitemap/);
}));
test('operational wrong-host canonical still fails',()=>fixture(root=>{
  const p=path.join(root,'verification-ledger/index.html');fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(`rel="canonical" href="${origin}`, 'rel="canonical" href="https://wrong.example'));
  const result=check(root);assert.notEqual(result.status,0);assert.match(result.text,/route_canonical_wrong_host/);
}));
test('operational missing description still fails',()=>fixture(root=>{
  const p=path.join(root,'evidence-system-status/index.html');fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(/<meta name="description"[^>]*>/,''));
  const result=check(root);assert.notEqual(result.status,0);assert.match(result.text,/indexable_route_description_missing_or_duplicated/);
}));
test('unrelated canonical alias cannot use the operational omission exception',()=>fixture(root=>{
  const p=path.join(root,'index.html');fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(`rel="canonical" href="${origin}/"`,`rel="canonical" href="${origin}/verification-ledger/"`));
  const result=check(root);assert.notEqual(result.status,0);assert.match(result.text,/indexable_route_not_self_canonical/);
}));
