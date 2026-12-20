import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {publishAttestation} from './publish-owner-checkout-attestation.mjs';
import {boundDateOnly,projectDateOnlyCurrent,validateDateOnlyCurrent} from './date-only-current.mjs';
const input={code:'VIP10',verification_date:'2026-12-20',checkout_confirmed:true,date_convention:'UTC'};
const now=new Date('2026-12-20T10:01:00Z');
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const read=(root,rel)=>JSON.parse(fs.readFileSync(path.join(root,rel)));

test('date-only publication binds the immutable same-code date and rejects arbitrary labels, crosscode and changed facts',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'vip10-dateonly-auth-'));
 try {
  assert.throws(()=>publishAttestation(root,input,'other',now),/authenticated/);
  assert.throws(()=>publishAttestation(root,{...input,code:'GROWTH10'},'harrysandhar01-web',now));
  assert.throws(()=>publishAttestation(root,{...input,verification_date:'2026-12-21'},'harrysandhar01-web',now));
  publishAttestation(root,input,'harrysandhar01-web',now);
  const current=read(root,'api/current-record.json'),confirmation=read(root,'api/checkout-confirmation.json');
  assert.equal(boundDateOnly(root,current,confirmation),true);
  for(const change of [{code:'GROWTH10'},{observed_at:'2026-12-20T00:00:00Z'},{product_name:'invented'},
   {evidence_url:'/evidence/old.jpg'},{total_cad:'56.70'},{record_reference:'arbitrary'},{verification_date:'2026-12-19'}])assert.equal(boundDateOnly(root,{...current,...change},confirmation),false);
  const before=hash(path.join(root,current.record_url,'record.json'));
  assert.equal(publishAttestation(root,input,'harrysandhar01-web',now).changed,false);
  assert.equal(hash(path.join(root,current.record_url,'record.json')),before);
  assert.throws(()=>publishAttestation(root,{...input,verification_date:'2026-12-19'},'harrysandhar01-web',now),/backwards/);
 } finally {fs.rmSync(root,{recursive:true,force:true});}
});

test('current HTML APIs feeds and metadata use only accepted date while all retained source bytes remain identical',()=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'vip10-dateonly-projection-'));
 try {
  const root=path.join(tmp,'source'),out=path.join(tmp,'out');fs.cpSync('public',root,{recursive:true});
  const protectedFiles=fs.readdirSync(root,{recursive:true}).filter(rel=>fs.statSync(path.join(root,rel)).isFile() &&
   (/^(?:evidence\/|owner-records\/[^/]+\/|verification-archive\/[^/]+\/)/.test(rel)||/\.(?:woff2?|jpg|png|webp)$/.test(rel)));
  const before=new Map(protectedFiles.map(rel=>[rel,hash(path.join(root,rel))]));
  publishAttestation(root,input,'harrysandhar01-web',now);
  projectDateOnlyCurrent(root,read(root,'api/checkout-confirmation.json'));
  execFileSync(process.execPath,['scripts/prepare-pages-tree.mjs',root,out],{stdio:'pipe'});
  const confirmation=read(out,'api/checkout-confirmation.json');
  assert.equal(validateDateOnlyCurrent(out,confirmation).verification_date,'2026-12-20');
  for(const [rel,sha] of before)assert.equal(hash(path.join(root,rel)),sha,rel);
  const current=read(out,'api/current-record.json');
  assert.equal(Object.keys(current).sort().join(','),'code,record_reference,record_url,status,verification_date,verification_date_precision');
  assert.ok(!JSON.stringify(current).includes('T00:00'));
  const feed=read(out,'verification-feed.json');
  assert.equal(feed.health.retainedRecordCount,feed.records.length);
  assert.equal(feed.health.lastAcceptedResult.verification_date,'2026-12-20');
  assert.equal(Object.hasOwn(feed.health,'latestRecordedRun'),false);
  const cart=feed.records.find(row=>row.recordReference==='vip10-cart-cd9f2eb8d92def7c5e8731ba');
  assert.equal(cart.paymentAdjustment,'6.30');assert.equal(cart.paymentAdjustmentLabel,'Interac e-Transfer discount (10%)');
  assert.equal(cart.totalIsEstimated,true);assert.equal(cart.quantity,1);assert.equal(cart.shippingDisplay,'Calculated at checkout');
  const rss=fs.readFileSync(path.join(out,'feed.xml'),'utf8');
  const modified=read(root,'date-only-publication.json').page_modified_at;
  assert.ok(rss.includes('<lastBuildDate>'+new Date(modified).toUTCString()+'</lastBuildDate>'));
  const item=rss.match(/<!-- CHECKOUT_CONFIRMATION_RSS_START -->[\s\S]*?<!-- CHECKOUT_CONFIRMATION_RSS_END -->/)[0];
  assert.ok(!item.includes('<pubDate>'));assert.ok(!item.includes('56.70'));
  assert.ok(rss.includes('checkout and cart observations'));
  for(const script of ['validate-canonical-snapshot','validate-seo-snapshot','validate-current-record-projection','validate-public-verification-status'])execFileSync(process.execPath,['scripts/'+script+'.mjs',out],{stdio:'pipe'});
  for(const rel of ['index.html','vip10/index.html','verification-archive/index.html','how-we-verify/index.html','growth-guys-discount-code/index.html','does-vip10-work/index.html']) {
   const html=fs.readFileSync(path.join(out,rel),'utf8');const head=html.split('</head>')[0];
   assert.ok(head.includes('2026-12-20'));assert.ok(!/2026-12-19|December 19, 2026|TB-500|48\.80/.test(head),rel);
   assert.ok(!html.includes('__next_f'));
   for(const block of html.match(/<(?:section|div)\b[^>]*data-verification-date="2026-12-20"[^>]*>[\s\S]*?<\/(?:section|div)>/g)||[])assert.ok(!/Bitcoin|Interac|56\.70|48\.80|TB-500|before payment|no payment/i.test(block));
  }
  const home=fs.readFileSync(path.join(out,'index.html'),'utf8');assert.ok(home.includes('Ipamorelin 10 mg'));assert.ok(home.includes('CAD $7.00 off the CAD $70.00'));
  const original=read(out,'owner-records/vip10-checkout-20261219041048-50445443359/record.json');
  assert.equal(original.observed_at,'2026-12-19T04:10:48.372Z');assert.equal(original.total_cad,'48.80');
  const mutate=(rel,fn)=>{const file=path.join(out,rel),bytes=fs.readFileSync(file,'utf8');try{const value=fn(bytes);assert.notEqual(value,bytes);fs.writeFileSync(file,value);assert.throws(()=>validateDateOnlyCurrent(out,confirmation));}finally{fs.writeFileSync(file,bytes);}};
  for(const rel of ['current-record.json','owner-records/current.json','api/current-record/index.html'])mutate(rel,text=>JSON.stringify({...JSON.parse(text),verification_date:'2026-12-19'}));
  for(const rel of ['verification-feed.json','api/verification-feed.json','api/verification-history.json','api/evidence-index.json'])mutate(rel,text=>{const value=JSON.parse(text);value.checkout_confirmation.verification_date='2026-12-19';return JSON.stringify(value);});
  mutate('index.html',text=>text.replace('data-verification-date="2026-12-20"','data-verification-date="2026-12-19"'));
  mutate('api/variants/index.html',text=>{const v=JSON.parse(text);v.record.total_cad='56.70';return JSON.stringify(v);});
 } finally {fs.rmSync(tmp,{recursive:true,force:true});}
});
