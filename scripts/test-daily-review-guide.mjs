import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {buildDailyReviewGuide,GUIDE_ROUTE} from './build-daily-review-guide.mjs';
const root=path.resolve('public');
const origin='https://'+fs.readFileSync(path.join(root,'CNAME'),'utf8').trim();
const code=origin==='https://growthguysgrowth10.ca'?'GROWTH10':'VIP10';
const guide=fs.readFileSync(path.join(root,GUIDE_ROUTE,'index.html'),'utf8');
test('cadence has a separate guide URL and never becomes a checkout result label',()=>{
 assert.ok(guide.includes('daily'));
 assert.ok(!/Verified Daily|Verified at Checkout|verification:current-record|data-verification-date|checkout-confirmation|checkout-status-schema/i.test(guide));
 assert.ok(guide.includes('<link rel="canonical" href="'+origin+GUIDE_ROUTE+'">'));
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'published-cadence-separation-'));
 try {
  execFileSync(process.execPath,['scripts/prepare-pages-tree.mjs',root,path.join(tmp,'pages')],{stdio:'pipe'});
  for(const file of ['index.html',code.toLowerCase()+'/index.html']){
   const html=fs.readFileSync(path.join(tmp,'pages',file),'utf8');
   assert.ok(!/verification-cadence|Daily verification is our review cadence|Verified Daily/i.test(html));
  }
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('guide is indexed with its own unique title, heading, metadata and canonical route',()=>{
 const map=JSON.parse(fs.readFileSync(path.join(root,'static-route-map.json')));
 assert.equal(map[GUIDE_ROUTE],GUIDE_ROUTE+'index.html');
 assert.ok(fs.readFileSync(path.join(root,'sitemap.xml'),'utf8').includes('<loc>'+origin+GUIDE_ROUTE+'</loc>'));
 assert.equal((guide.match(/<h1>/g)||[]).length,1);
 assert.ok(guide.includes('name="description"'));assert.ok(guide.includes('content="index,follow"'));
 const schema=JSON.parse(guide.match(/<script type="application\/ld\+json">([^<]*)<\/script>/)[1]);
 assert.equal(schema.mainEntityOfPage,origin+GUIDE_ROUTE);assert.equal(schema['@type'],'Article');
});
test('regeneration is idempotent and retains every pre-existing guide-index title and heading',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'daily-review-guide-'));
 try {
  for(const rel of ['static-route-map.json','sitemap.xml','deployment-manifest.json','guides/index.html']){const dest=path.join(tmp,rel);fs.mkdirSync(path.dirname(dest),{recursive:true});fs.copyFileSync(path.join(root,rel),dest);}
  const before=fs.readFileSync(path.join(tmp,'guides/index.html'),'utf8');
  buildDailyReviewGuide(tmp,code,origin,new Date('2026-12-18T11:00:00Z'));
  const after=fs.readFileSync(path.join(tmp,'guides/index.html'),'utf8');
  for(const tag of ['title','h1'])assert.deepEqual(after.match(new RegExp('<'+tag+'\\b[^>]*>[\\s\\S]*?</'+tag+'>','g')),before.match(new RegExp('<'+tag+'\\b[^>]*>[\\s\\S]*?</'+tag+'>','g')));
  const state=new Map(fs.readdirSync(tmp,{recursive:true}).filter(f=>fs.statSync(path.join(tmp,f)).isFile()).map(f=>[f,fs.readFileSync(path.join(tmp,f))]));
  assert.equal(buildDailyReviewGuide(tmp,code,origin,new Date('2026-12-19T11:00:00Z')).changed,false);
  for(const [rel,bytes] of state)assert.deepEqual(fs.readFileSync(path.join(tmp,rel)),bytes,rel);
  assert.equal((after.match(/DAILY_REVIEW_GUIDE_LINK -->/g)||[]).length,1);
 }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('the guide builder rejects wrong codes and crossed site identities',()=>{
 assert.throws(()=>buildDailyReviewGuide(root,'OTHER',origin),/unsupported_site_code/);
 assert.throws(()=>buildDailyReviewGuide(root,code,'https://example.com'),/same_site_required/);
});
