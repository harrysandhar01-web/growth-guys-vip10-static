import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import test from 'node:test';

// Fixed clock and dummy evidence exist only in disposable unit-test fixtures.
// Nothing here is merchant evidence or public acceptance; no network is used.
const scriptRoot = path.dirname(fileURLToPath(import.meta.url));
const publisher = path.join(scriptRoot, 'publish-cart-observation.mjs');
const profile = scriptRoot.includes('/growth10/') ? 'growth10' : 'vip10';
const code = profile === 'growth10' ? 'GROWTH10' : 'VIP10';
const domain = profile === 'growth10' ? 'growthguysgrowth10.ca' : 'growthguysvip10.ca';
const original = Buffer.from('explicit-unit-fixture-not-merchant-photo');
const digest = createHash('sha256').update(original).digest('hex');
const recordPath = 'owner-records/' + profile + '-cart-' + digest.slice(0,24) + '/record.json';
const frozen = `const NativeDate=Date; class FixedDate extends NativeDate { constructor(...args){super(...(args.length?args:['2026-12-18T05:20:57Z']));} static now(){return new NativeDate('2026-12-18T05:20:57Z').getTime();}} globalThis.Date=FixedDate;`;

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'cart-timezone-fixture-'));
  const write = (name, value) => { const file=path.join(root,'public',name); fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(file,typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value)); };
  const current = JSON.stringify({code,record_reference:'protected-fixture-current',observed_at:'2026-12-16T05:23:00.000Z',status:'Verified at checkout'});
  write('api/current-record.json',current); write('index.html','<html><body>protected fixture homepage</body></html>');
  write('evidence/fixture/original.jpg',original); write('verification-feed.json',{records:[]});
  write('feed.xml','<rss><channel></channel></rss>'); write('sitemap.xml','<urlset></urlset>');
  write('verification-archive/index.html','<html><body>retained fixture archive</body></html>');
  write('static-route-map.json',{}); write('deployment-manifest.json',{canonicalSnapshot:{publicRouteCount:1}});
  return {root,current};
}
function invoke(root, overrides={}) {
  const env={...process.env,EVIDENCE_URL:'/evidence/fixture/original.jpg',OBSERVED_EASTERN:'2026-12-18',CART_OBSERVATION_TIMEZONE:'America/Toronto',PRODUCT_NAME:'Explicit fixture',QUANTITY:'1',CART_SUBTOTAL:'30',DISCOUNT_AMOUNT:'3',DISPLAYED_TOTAL:'27',DISPLAYED_SHIPPING:'Calculated at checkout',GITHUB_OUTPUT:'',...overrides};
  return spawnSync(process.execPath,['--input-type=module','-e',frozen+`const {publishCartObservation}=await import(${JSON.stringify(publisher)}); publishCartObservation(${JSON.stringify(profile)},${JSON.stringify({code,domain})});`],{cwd:root,env,encoding:'utf8'});
}
function runWith(fn) { const f=fixture(); try {fn(f);} finally {fs.rmSync(f.root,{recursive:true,force:true});} }

test('explicit Toronto date passes without fabricated capture time and leaves current/homepage byte-exact',()=>runWith(({root,current})=>{
 const r=invoke(root);assert.equal(r.status,0,r.stderr);
 const record=JSON.parse(fs.readFileSync(path.join(root,'public',recordPath)));
 assert.equal(record.observed_on,'2026-12-18');assert.equal(record.observed_timezone,'America/Toronto');assert.equal(record.observed_at,null);assert.equal(record.timestamp_precision,'date');
 assert.equal(record.quantity,1);assert.equal(record.total_is_estimated,true);assert.equal(record.shipping_calculated_at_checkout,true);assert.equal(record.evidence_sha256,digest);
 assert.equal(fs.readFileSync(path.join(root,'public/api/current-record.json'),'utf8'),current);
 assert.equal(fs.readFileSync(path.join(root,'public/index.html'),'utf8'),'<html><body>protected fixture homepage</body></html>');
 const page=fs.readFileSync(path.join(root,'public',recordPath.replace('record.json','index.html')),'utf8');assert.ok(page.includes('December 18, 2026 (America/Toronto)'));assert.ok(page.includes('Estimated cart total'));assert.ok(!page.includes('Verified at checkout'));
 const feed=JSON.parse(fs.readFileSync(path.join(root,'public/verification-feed.json')));assert.equal(feed.records[0].observedTimezone,'America/Toronto');
}));
test('Vancouver remains the default and rejects the next local calendar day',()=>runWith(({root})=>{
 const r=invoke(root,{CART_OBSERVATION_TIMEZONE:''});assert.notEqual(r.status,0);assert.match(r.stderr,/invalid_cart_observation_date_or_minute/);
}));
test('default Vancouver current date succeeds',()=>runWith(({root})=>{
 const r=invoke(root,{CART_OBSERVATION_TIMEZONE:'',OBSERVED_EASTERN:'2026-12-17'});assert.equal(r.status,0,r.stderr);
 assert.equal(JSON.parse(fs.readFileSync(path.join(root,'public',recordPath))).observed_timezone,'America/Vancouver');
}));
test('explicit UTC date succeeds and is labelled',()=>runWith(({root})=>{
 const r=invoke(root,{CART_OBSERVATION_TIMEZONE:'UTC'});assert.equal(r.status,0,r.stderr);
 assert.equal(JSON.parse(fs.readFileSync(path.join(root,'public',recordPath))).observed_timezone,'UTC');
}));
test('unknown timezone fails closed',()=>runWith(({root})=>{
 const r=invoke(root,{CART_OBSERVATION_TIMEZONE:'Unknown/Zone'});assert.notEqual(r.status,0);assert.match(r.stderr,/invalid_cart_observation_timezone/);
}));
test('future date still rejected in selected timezone',()=>runWith(({root})=>{
 const r=invoke(root,{OBSERVED_EASTERN:'2026-12-19'});assert.notEqual(r.status,0);assert.match(r.stderr,/invalid_cart_observation_date_or_minute/);
}));
test('same exact original is idempotent and historical entries are not duplicated',()=>runWith(({root})=>{
 assert.equal(invoke(root).status,0);const before=fs.readFileSync(path.join(root,'public',recordPath));assert.equal(invoke(root).status,0);
 assert.deepEqual(fs.readFileSync(path.join(root,'public',recordPath)),before);assert.equal(JSON.parse(fs.readFileSync(path.join(root,'public/verification-feed.json'))).records.length,1);
}));
