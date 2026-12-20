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

// Fixed historical assertions belong only to isolated copies. A later genuine
// current record/date must never break the next owner's publication policy test.
function copyHistoricalFixture(destination) {
  const archive=execFileSync('git',['archive','93a6ec969e4fa388a057e7503c93dc6d4f04e962','public'],{maxBuffer:64*1024*1024});
  const fixture=fs.mkdtempSync(path.join(os.tmpdir(),'vip10-original-policy-'));
  try {execFileSync('tar',['-x','-C',fixture],{input:archive});fs.renameSync(path.join(fixture,'public'),destination);}
  finally {fs.rmSync(fixture,{recursive:true,force:true});}
  const original=fs.readFileSync('public/owner-records/vip10-checkout-20261216052600-49727167244/record.json');
  for(const relative of ['api/current-record.json','owner-records/current.json','current-record.json']) {
    const target=path.join(destination,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,original);
  }
  const record=JSON.parse(original);
  fs.writeFileSync(path.join(destination,'owner-publication-state.json'),JSON.stringify({profile:'vip10',code:'VIP10',latest:record.record_reference,observedAt:record.observed_at,submittedAt:record.published_at}));
  execFileSync('python3',['-B','scripts/project-existing-current-record.py','--public-dir',destination],{stdio:'pipe'});
  fs.writeFileSync(path.join(destination,'api/checkout-confirmation.json'),JSON.stringify({code:'VIP10',verification_date:input.verification_date,status:APPROVED_STATUS},null,2)+'\n');
}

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
  const current=JSON.parse(fs.readFileSync('public/owner-records/vip10-checkout-20261219041048-50445443359/record.json'));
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
    copyHistoricalFixture(source);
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
    const source=path.join(root,'source'),out=path.join(root,'pages');copyHistoricalFixture(source);
    const historical='owner-records/vip10-checkout-20261216052600-49727167244/record.json';
    const before=fs.readFileSync(path.join(source,historical));
    publishAttestation(source,input,'harrysandhar01-web',now);
    execFileSync(process.execPath,['scripts/prepare-pages-tree.mjs',source,out],{stdio:'pipe'});
    const current=JSON.parse(fs.readFileSync(path.join(out,'api/current-record.json')));
    for (const relative of ['api/current-record.json','current-record.json','owner-records/current.json','api/current-record/index.html']) {
      const alias=JSON.parse(fs.readFileSync(path.join(out,relative)));
      assert.equal(alias.verification_date,'2026-12-17');
      assert.equal(alias.verification_date_precision,'date');
      assert.equal(alias.status,APPROVED_STATUS);
      assert.equal(alias.record_reference,'vip10-confirmation-20261217');
      assert.equal(Object.hasOwn(alias,'observed_at'),false);
      assert.equal(Object.hasOwn(alias,'total_cad'),false);
      assert.equal(Object.hasOwn(alias,'evidence_url'),false);
    }
    const variants=JSON.parse(fs.readFileSync(path.join(out,'api/variants/index.html')));
    assert.equal(variants.record.verification_date,'2026-12-17');
    assert.deepEqual(fs.readFileSync(path.join(source,historical)),before);
    const old=JSON.parse(fs.readFileSync(path.join(out,historical)));
    assert.equal(old.observed_at,'2026-12-16T05:26:00.000Z');assert.equal(old.total_cad,'311.60');
    const html=fs.readFileSync(path.join(out,'index.html'),'utf8');
    assert.ok(html.includes('2026-12-17'));assert.ok(!html.includes('311.60'));assert.ok(!html.includes('MOTS-c'));
    const rss=fs.readFileSync(path.join(out,'feed.xml'),'utf8');
    const item=rss.match(/<!-- CHECKOUT_CONFIRMATION_RSS_START -->[\s\S]*?<!-- CHECKOUT_CONFIRMATION_RSS_END -->/)[0];
    assert.ok(item.includes('2026-12-17'));assert.ok(!item.includes('<pubDate>'));assert.ok(!item.includes('311.60'));
    projectPublicStatuses(source,out);
    assert.equal(fs.readFileSync(path.join(out,'feed.xml'),'utf8'),rss);
    execFileSync(process.execPath,['scripts/validate-public-verification-status.mjs',out],{stdio:'pipe'});
    execFileSync(process.execPath,['scripts/validate-current-record-projection.mjs',out],{stdio:'pipe'});
    const currentFile=path.join(out,'api/current-record.json'),original=fs.readFileSync(currentFile);
    fs.writeFileSync(currentFile,JSON.stringify({...current,verification_date:'2026-12-16'}));
    assert.throws(()=>execFileSync(process.execPath,['scripts/validate-current-record-projection.mjs',out],{stdio:'pipe'}));
    fs.writeFileSync(currentFile,JSON.stringify({...current,total_cad:'999.00'}));
    assert.throws(()=>execFileSync(process.execPath,['scripts/validate-current-record-projection.mjs',out],{stdio:'pipe'}));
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

test('native build rejects contradictory current dates in each homepage block and every current API alias',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'vip10-current-dates-'));
  try {
    const source=path.join(root,'source'),out=path.join(root,'pages');copyHistoricalFixture(source);
    const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    const before=new Map(fs.readdirSync(source,{recursive:true}).filter(f=>fs.statSync(path.join(source,f)).isFile()).map(f=>[f,sha(path.join(source,f))]));
    execFileSync(process.execPath,['scripts/prepare-pages-tree.mjs',source,out],{stdio:'pipe'});
    const validate=()=>execFileSync(process.execPath,['scripts/validate-public-verification-status.mjs',out],{stdio:'pipe'});
    validate();
    const mutate=(relative,change,message)=>{
      const file=path.join(out,relative),original=fs.readFileSync(file,'utf8');
      const changed=change(original);assert.notEqual(changed,original,'mutation did not reach '+message);
      try {fs.writeFileSync(file,changed);assert.throws(validate,undefined,message);}
      finally {fs.writeFileSync(file,original);}
    };
    const home=fs.readFileSync(path.join(out,'index.html'),'utf8');
    const blockClasses=['current-record-refresh','verification-artifact','status-band','promo-proof-card','evidence-visual-summary','ledger-section'];
    for(const css of blockClasses) {
      const opening=new RegExp('<(?:section|div)\\b[^>]*class="[^"]*\\b'+css+'\\b[^>]*>');
      const start=home.search(opening);assert.ok(start>=0,css);
      const status=home.indexOf('<p class="current-checkout-confirmation">',start);
      const end=home.indexOf('</p>',status)+4;assert.ok(status>=start,css);
      const line=home.slice(status,end);assert.ok(line.includes('Last verified: '));assert.ok(line.includes('December 17, 2026'));
      mutate('index.html',text=>text.slice(0,status)+line.replace('December 17, 2026','December 16, 2026')+text.slice(end),css+' visible current status');
      const tag=home.match(opening)[0];
      assert.ok(tag.includes('data-verification-date="2026-12-17"'),css+' independently dated');
      mutate('index.html',text=>text.replace(tag,tag.replace('data-verification-date="2026-12-17"','data-verification-date="2026-12-16"')),css+' machine status date');
    }
    mutate('index.html',text=>text.replace('Verified at Checkout on December 17, 2026.','Verified at Checkout on December 16, 2026.'),'hero current date');
    const badges=[...home.matchAll(/<a\b[^>]*class="[^"]*\bverified-at-checkout\b[^>]*>[\s\S]*?<\/a>/g)];
    assert.equal(badges.length,2,'hero and ledger badges');
    for(const [i,badge] of badges.entries()) {
      assert.ok(badge[0].includes('Original commercial observation: December 16, 2026'));
      mutate('index.html',text=>text.slice(0,badge.index)+badge[0].replace('Last verified: December 17, 2026','Last verified: December 16, 2026')+text.slice(badge.index+badge[0].length),'badge '+i);
    }
    mutate('index.html',text=>text.replace('VIP10 · Verified at Checkout · December 17, 2026','VIP10 · Verified at Checkout · December 16, 2026'),'evidence matrix Code cell');
    mutate('index.html',text=>text.replace('Original checkout snapshot · December 16, 2026','Current checkout snapshot'),'unscoped commercial snapshot');
    for(const name of ['verification:date','verification:checkout-date']) {
      mutate('index.html',text=>text.replace(new RegExp('(<meta\\b[^>]*name="'+name+'"[^>]*content=")2026-12-17'),'$12026-12-16'),name);
    }
    mutate('index.html',text=>text.replace('"temporalCoverage":"2026-12-17"','"temporalCoverage":"2026-12-16"'),'Claim schema');
    mutate('index.html',text=>text.replace('Verified at Checkout December 17, 2026','Verified at Checkout December 16, 2026'),'SEO current verification claim');
    mutate('index.html',text=>text.replace('</main>','<p>VIP10: Verified at Checkout on December 16, 2026.</p></main>'),'new uninstrumented stale claim');
    const system=fs.readFileSync(path.join(out,'evidence-system-status/index.html'),'utf8');
    assert.ok(!system.includes('Verified at Checkout · December 16, 2026'),'nested current system status date');
    mutate('evidence-system-status/index.html',text=>text.replace('Last verified: December 17, 2026','Last verified: December 16, 2026'),'nested system status');
    for(const relative of ['api/current-record.json','current-record.json','owner-records/current.json','api/current-record/index.html']) {
      mutate(relative,text=>JSON.stringify({...JSON.parse(text),verification_date:'2026-12-16'}),relative);
    }
    mutate('api/variants/index.html',text=>{
      const value=JSON.parse(text);value.record.verification_date='2026-12-16';return JSON.stringify(value);
    },'variants nested date');
    for(const relative of ['verification-feed.json','api/verification-feed.json','api/verification-history.json','api/variants/index.html']) {
      mutate(relative,text=>{
        const value=JSON.parse(text);value.checkout_confirmation.verification_date='2026-12-16';return JSON.stringify(value);
      },relative+' checkout confirmation');
    }
    for(const relative of ['vip10/index.html','growth-guys-discount-code/index.html','does-vip10-work/index.html','how-we-verify/index.html','verification-archive/index.html','verification-history/index.html']) {
      mutate(relative,text=>text.replace('data-verification-date="2026-12-17"','data-verification-date="2026-12-16"'),relative+' current module');
    }
    // Correct old/current dates coexist without redating the old commercial event.
    const original=JSON.parse(fs.readFileSync(path.join(source,'api/current-record.json')));
    const deployed=JSON.parse(fs.readFileSync(path.join(out,'api/current-record.json')));
    for(const key of ['record_reference','record_url','observed_at','published_at','evidence_url','product','product_name','quantity',
      'line_items','subtotal_cad','discount_cad','discount_percent','shipping_cad','currency_fee_discount_cad','total_cad',
      'product_url','tax_cad','charge_usd','observed_time_precision']) assert.deepEqual(deployed[key],original[key],key);
    assert.equal(deployed.verification_date,'2026-12-17');assert.equal(deployed.quantity,3);assert.equal(deployed.total_cad,'311.60');
    assert.ok(home.includes('2026-12-16T05:26:00.000Z'));assert.ok(home.includes('2026-12-16T05:32:01.184Z'));
    assert.ok(home.includes('Original commercial observation: December 16, 2026'));assert.ok(home.includes('MOTS-c'));
    assert.ok(!/Verified Daily|Verified at Checkout on December 16, 2026|Current checkout snapshot/.test(home));
    for(const [relative,hash] of before) {
      assert.equal(sha(path.join(source,relative)),hash,'source changed: '+relative);
      if(/\.(?:png|jpe?g|webp|woff2?)$/i.test(relative) && fs.existsSync(path.join(out,relative))) assert.equal(sha(path.join(out,relative)),hash,'image/font changed: '+relative);
    }
    const historic=JSON.parse(fs.readFileSync(path.join(out,'owner-records',original.record_reference,'record.json')));
    assert.equal(Object.hasOwn(historic,'verification_date'),false,'do not redate archived commercial record');
    assert.equal(historic.observed_at,'2026-12-16T05:26:00.000Z');
    mutate('current-record.json',text=>JSON.stringify({...JSON.parse(text),total_cad:'999.00'}),'alias commercial tampering');
    mutate('api/checkout-confirmation.json',text=>JSON.stringify({...JSON.parse(text),verification_date:'2026-02-30'}),'impossible accepted calendar date');
    validate();
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});
