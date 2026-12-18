import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {APPROVED_STATUS, finalCheckout, projectJson, cleanStatusText, projectPublicStatuses} from './public-verification-status.mjs';
import {publishAttestation, validateAttestation} from './publish-owner-checkout-attestation.mjs';
const now = new Date('2026-12-18T10:00:00Z');
const input = {code:'VIP10',verification_date:'2026-12-17',checkout_confirmed:true};

test('screenshot-optional date-only checkout confirmation is minimal and authenticated',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vip10-attestation-'));
  try {
    assert.throws(()=>publishAttestation(root,input,'attacker',now),/authenticated/);
    const first=publishAttestation(root,input,'harrysandhar01-web',now);
    assert.deepEqual(first.value,{code:'VIP10',verification_date:'2026-12-17',status:APPROVED_STATUS});
    const bytes=fs.readFileSync(path.join(root,'api/checkout-confirmation.json'));
    assert.equal(publishAttestation(root,input,'harrysandhar01-web',now).changed,false);
    assert.deepEqual(fs.readFileSync(path.join(root,'api/checkout-confirmation.json')),bytes);
    assert.throws(()=>publishAttestation(root,{...input,verification_date:'2026-12-16'},'harrysandhar01-web',now),/backwards/);
    assert.ok(!bytes.toString().includes('observed_at'));
    assert.ok(!bytes.toString().includes('evidence_url'));
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
test('false checkout, cart-only claims, wrong code, impossible and future dates fail closed',()=>{
  for(const update of [{checkout_confirmed:false},{code:'GROWTH10'},{verification_date:'2026-02-30'},
    {verification_date:'2026-12-19'},{verification_date:'2026-12-17T00:00:00Z'},{verification_date:''}]) {
    assert.throws(()=>validateAttestation({...input,...update},now));
  }
});
test('a status string or cart-only owner claim cannot authorize checkout status',()=>{
  const current=JSON.parse(fs.readFileSync('public/api/current-record.json'));
  assert.equal(finalCheckout(current,path.resolve('public')),true);
  assert.equal(finalCheckout({...current,observation_type:'cart'},path.resolve('public')),false);
  assert.equal(finalCheckout({...current,observation_type:undefined},path.resolve('public')),false);
  assert.equal(finalCheckout({...current,estimated_total:true},path.resolve('public')),false);
  assert.equal(finalCheckout({...current,evidence_sha256:'0'.repeat(64)},path.resolve('public')),false);
  const ids=new Set([current.record_reference]);
  for(const fake of [{record_reference:'cart',status:'Verified at Checkout',observation_type:'cart'},
    {record_reference:current.record_reference,status:'Verified at Checkout',source:'owner_confirmation'},
    {status:'Owner Confirmed'},{status:'Verified at Cart'}]) assert.equal(Object.hasOwn(projectJson(fake,ids),'status'),false);
  assert.equal(projectJson(current,ids).status,APPROVED_STATUS);
});
test('all forbidden variation labels disappear, not renamed into another status',()=>{
  for(const term of ['Owner Confirmed','Owner Verified','Verified at Cart','Manually Verified','Latest Retained Checkout Record',
    'Internal Confirmation','Verified Daily','Verified working at checkout','Verified cart-only observation','Documented cart result']) {
    assert.equal(cleanStatusText(term,false),'');
  }
  assert.equal(cleanStatusText('verified at checkout',true),APPROVED_STATUS);
  assert.equal(cleanStatusText('Verified at Checkout',false),'');
});
test('final Pages boundary protects original source and every image while cleaning all public projections',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vip10-policy-'));
  try {
    const source=path.join(root,'public'),out=path.join(root,'pages');
    fs.cpSync('public',source,{recursive:true});
    const hashes=dir=>new Map(fs.readdirSync(dir,{recursive:true}).filter(f=>fs.statSync(path.join(dir,f)).isFile()).map(f=>[f,crypto.createHash('sha256').update(fs.readFileSync(path.join(dir,f))).digest('hex')]));
    const before=hashes(source);
    execFileSync(process.execPath,['scripts/prepare-pages-tree.mjs',source,out],{stdio:'pipe'});
    assert.deepEqual(hashes(source),before);
    execFileSync(process.execPath,['scripts/validate-public-verification-status.mjs',out],{stdio:'pipe'});
    assert.equal(fs.existsSync(path.join(out,'owner-confirmation.json')),false);
    const current=JSON.parse(fs.readFileSync(path.join(source,'api/current-record.json')));
    const deployed=JSON.parse(fs.readFileSync(path.join(out,'api/current-record.json')));
    for(const k of ['record_reference','observed_at','published_at','subtotal_cad','discount_cad','total_cad','evidence_url']) assert.equal(deployed[k],current[k]);
    assert.equal(deployed.status,APPROVED_STATUS);
    const image=current.evidence_url.slice(1);
    assert.equal(hashes(out).get(image),before.get(image));
    const cart=JSON.parse(fs.readFileSync(path.join(out,'owner-records/vip10-owner-20261123052000-45119593055/record.json')));
    assert.equal(Object.hasOwn(cart,'status'),false);
    assert.equal(cart.total_cad,'36.00');
    const snapshot=hashes(out);
    projectPublicStatuses(source,out);
    assert.deepEqual(hashes(out),snapshot);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('date-only confirmation never redates original product, amounts, screenshot or evidence record',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vip10-confirmed-projection-'));
  try{
    const source=path.join(root,'source'),out=path.join(root,'pages');fs.cpSync('public',source,{recursive:true});
    publishAttestation(source,input,'harrysandhar01-web',now);
    execFileSync(process.execPath,['scripts/prepare-pages-tree.mjs',source,out],{stdio:'pipe'});
    const current=JSON.parse(fs.readFileSync(path.join(out,'api/current-record.json')));
    for (const relative of ['api/current-record.json','current-record.json','owner-records/current.json','api/current-record/index.html']) {
      const alias=JSON.parse(fs.readFileSync(path.join(out,relative)));
      assert.equal(alias.verification_date,'2026-12-17');
      assert.equal(alias.verification_date_precision,'date');
      assert.equal(alias.checkout_confirmation.verification_date,alias.verification_date);
      assert.equal(alias.status,APPROVED_STATUS);
      assert.equal(alias.observed_at,'2026-12-16T05:26:00.000Z');
      assert.equal(alias.total_cad,'311.60');
    }
    const variants=JSON.parse(fs.readFileSync(path.join(out,'api/variants/index.html')));
    assert.equal(variants.record.verification_date,'2026-12-17');
    assert.equal(current.observed_at,'2026-12-16T05:26:00.000Z');assert.equal(current.total_cad,'311.60');
    const html=fs.readFileSync(path.join(out,'index.html'),'utf8');
    const block=html.match(/<!-- CHECKOUT_CONFIRMATION_START -->[\s\S]*?<!-- CHECKOUT_CONFIRMATION_END -->/)[0];
    assert.ok(block.includes('2026-12-17'));assert.ok(!block.includes('311.60'));assert.ok(!block.includes('checkout.jpg'));assert.ok(!block.includes('MOTS-c'));
    const rss=fs.readFileSync(path.join(out,'feed.xml'),'utf8');
    const item=rss.match(/<!-- CHECKOUT_CONFIRMATION_RSS_START -->[\s\S]*?<!-- CHECKOUT_CONFIRMATION_RSS_END -->/)[0];
    assert.ok(item.includes('2026-12-17'));assert.ok(!item.includes('<pubDate>'));assert.ok(!item.includes('311.60'));
    projectPublicStatuses(source,out);
    assert.equal(fs.readFileSync(path.join(out,'feed.xml'),'utf8'),rss);
    execFileSync(process.execPath,['scripts/validate-public-verification-status.mjs',out],{stdio:'pipe'});
    execFileSync(process.execPath,['scripts/validate-current-record-projection.mjs',out],{stdio:'pipe'});
    const currentFile=path.join(out,'api/current-record.json'),original=fs.readFileSync(currentFile);
    fs.writeFileSync(currentFile,JSON.stringify({...current,verification_date:'2026-12-16'}));
    assert.throws(()=>execFileSync(process.execPath,['scripts/validate-current-record-projection.mjs',out],{stdio:'pipe'}),/current_checkout_confirmation_date_mismatch/);
    fs.writeFileSync(currentFile,JSON.stringify({...current,total_cad:'999.00'}));
    assert.throws(()=>execFileSync(process.execPath,['scripts/validate-current-record-projection.mjs',out],{stdio:'pipe'}),/accepted_archive_current_mismatch:total_cad/);
    fs.writeFileSync(currentFile,original);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('native workflow supplies actual deploy and readback outcomes to the completion gate',()=>{
  const raw=fs.readFileSync('.github/workflows/owner-attested-checkout-publish.yml','utf8');
  assert.ok(raw.includes('id: live_readback'));
  assert.ok(raw.includes('PUBLICATION_READBACK_OUTCOME: ${{ steps.live_readback.outcome }}'));
  assert.ok(raw.includes('PUBLICATION_DEPLOYMENT_OUTCOME: ${{ steps.deploy.outcome }}'));
  assert.ok(!raw.includes('continue-on-error'));
  assert.ok(!raw.includes('PUBLICATION_REQUIRED: false'));
});
