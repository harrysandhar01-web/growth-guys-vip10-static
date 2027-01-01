import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {readManualCheckout} from './read-manual-checkout.mjs';
import {captureDateKey} from './validate-checkout-evidence-v2.mjs';

const {code}=JSON.parse(fs.readFileSync('public/api/current-record.json'));
const zone='America/Toronto';
for (const [day, hour] of [['2026-03-08',5],['2026-03-09',4],['2026-11-01',4],['2026-11-02',5],['2026-12-31',5]]) {
  test(day+' Toronto day controls both owner and automated intake', t=>{
    const dir=fs.mkdtempSync('operations/manual-checkout/test-');
    t.after(()=>fs.rmSync(dir,{recursive:true}));
    const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jJ3sAAAAASUVORK5CYII=', 'base64');
    fs.writeFileSync(dir+'/checkout.png',image);
    const observed_at=day+'T0'+hour+':00:00.123Z';
    const before=new Date(Date.parse(observed_at)-124).toISOString();
    assert.notEqual(captureDateKey(before),day);
    assert.equal(captureDateKey(observed_at),day);
    const base={code,checkout_code_applied:true,public_safe_image:true,image:'checkout.png',product:'Fixture',quantity:1,subtotal:'30.00',discount:'3.00',total:'27.00',notification_minute:observed_at.slice(0,16)+'Z'};
    const read=(input,prior=before)=>{
      const file=dir+'/observation.json';
      fs.writeFileSync(file,JSON.stringify(input));
      return readManualCheckout(file,code,{code,observed_at:prior},new Date('2027-01-01Z'));
    };
    assert.equal(read(base).verification_date,day);
    const exact={...base,run_type:'automated',public_safe_provenance:true,observed_at,date_convention:zone,public_date_convention:zone,verification_date:day,public_verification_date:day,source_image_sha256:createHash('sha256').update(image).digest('hex')};
    assert.equal(read(exact).observed_at,observed_at);
    const manual={...exact,run_type:'manual',public_safe_provenance:undefined};
    assert.equal(read(manual).observed_at, observed_at);
    assert.throws(()=>read({...manual,verification_date:'2026-01-01'}),/invalid_exact_manual/);
    assert.throws(()=>read({...manual,source_image_sha256:'0'.repeat(64)}),/hash/);
    assert.throws(()=>read(exact,observed_at.replace('.123','.001')),/duplicate/);
    assert.throws(()=>read({...exact,public_date_convention:'UTC'}));
    assert.throws(()=>read({...exact,source_image_sha256:'0'.repeat(64)}),/hash/);
    assert.throws(()=>read({...exact,observed_at:before,notification_minute:before.slice(0,16)+'Z'},'2026-01-01T00:00:00Z'),/provenance|date_mismatch/);
  });
}

test('an archived original cannot be submitted as a later observation', t=>{
  const dir=fs.mkdtempSync('operations/manual-checkout/replay-');
  t.after(()=>fs.rmSync(dir,{recursive:true}));
  const current=JSON.parse(fs.readFileSync('public/api/current-record.json'));
  const image=current.evidence_url.split('/').pop();
  fs.copyFileSync('public'+current.evidence_url, dir+'/'+image);
  const file=dir+'/observation.json';
  fs.writeFileSync(file,JSON.stringify({code,checkout_code_applied:true,public_safe_image:true,image,
    notification_minute:'2026-12-30T06:00Z'}));
  assert.throws(()=>readManualCheckout(file,code,{code,observed_at:'2026-12-29T06:00:00Z'},new Date('2026-12-31Z')),/archived_checkout_image/);
});
