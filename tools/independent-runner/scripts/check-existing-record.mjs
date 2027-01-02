import { assertRecordRoutes, verifiedStatus } from '../lib/checkout-readback.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const profile=process.env.RUNNER_PROFILE || process.argv[2];
if(!['vip10','growth10'].includes(profile)) throw Error('unknown_site_profile');
const code=profile.toUpperCase(), origin=`https://growthguys${profile}.ca`;
const output=path.resolve(process.env.RUNNER_OUTPUT || `private-results/${profile}`);
const nonce=`${process.env.GITHUB_RUN_ID || 'local'}-${Date.now()}`;
const expected=process.env.EXPECTED_RECORD_PATH ? JSON.parse(fs.readFileSync(process.env.EXPECTED_RECORD_PATH)) : null;
const get=async relative=>{
  let url=new URL(relative,origin);
  for(let hop=0;hop<4;hop++) {
    if(url.origin!==origin || url.username || url.password) throw Error('readback_foreign_origin');
    url.searchParams.set('audit',nonce+'-'+crypto.randomUUID());
    const r=await fetch(url,{cache:'no-store',redirect:'manual',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(30000)});
    if([301,302,303,307,308].includes(r.status) && r.headers.has('location')) {
      url=new URL(r.headers.get('location'),url); continue;
    }
    if(!r.ok)throw Error(`readback_http_${r.status}:${relative}`);
    return {url:r.url,bytes:Buffer.from(await r.arrayBuffer()),status:r.status};
  }
  throw Error('readback_redirect_limit');
};
const errors=[],surfaces=[];
const first=await get('/api/current-record.json');
const record=JSON.parse(first.bytes);
if(record.code!==code || !verifiedStatus(record.status) || !record.record_reference || !Number.isFinite(Date.parse(record.observed_at)))throw Error('accepted_current_record_required');
if (!expected || !/^[a-f0-9]{64}$/.test(expected.evidence_sha256 ?? '')) throw Error('accepted_source_and_digest_required');
const fields=['code','status','record_reference','observed_at','product_name','quantity','subtotal_cad','discount_cad','total_cad','currency','shipping_cad','tax_cad','payment_method',
  'currency_fee_discount_cad','payment_adjustment_label','published_at','evidence_url','record_url'];
for(const field of fields) {
  if(field==='status' ? !verifiedStatus(expected.status) : expected[field]!==record[field])
    errors.push('source_mismatch:'+field);
}
assertRecordRoutes(record,profile,expected);
for(const route of ['/api/current-record','/api/current-record/','/owner-records/current.json']) {
 try {const r=await get(route),obj=JSON.parse(r.bytes);for(const field of fields)if(obj[field]!==record[field])throw Error('alias_mismatch:'+field);surfaces.push({route,status:r.status,matched:true});}catch(e){errors.push(String(e.message));}
}
for(const route of ['/',record.record_url,`${record.record_url.replace(/\/$/,'')}`]) {
 try{const r=await get(route),html=r.bytes.toString();if(!html.includes(record.record_reference))throw Error('record_reference_absent:'+route);surfaces.push({route,status:r.status,matched:true});}catch(e){errors.push(String(e.message));}
}
let screenshotSha256=null;
try{const r=await get(record.evidence_url);screenshotSha256=crypto.createHash('sha256').update(r.bytes).digest('hex');if(expected && screenshotSha256!==expected.evidence_sha256)throw Error('evidence_sha256_mismatch');if(r.bytes.length<1000)throw Error('evidence_image_incomplete');surfaces.push({route:record.evidence_url,status:r.status,sha256:screenshotSha256});}catch(e){errors.push(String(e.message));}
const again=JSON.parse((await get('/api/current-record.json')).bytes);
if(JSON.stringify(again)!==JSON.stringify(record))errors.push('accepted_record_changed_during_readback');
const receipt={status:errors.length?'existing_record_readback_failed':'existing_accepted_record_readback_passed',profile,code,recordReference:record.record_reference,observedAt:record.observed_at,confirmedAt:new Date().toISOString(),sourceAndEvidenceMatched:!!expected&&!errors.length,merchantContact:false,newObservation:false,acceptancePerformed:false,publicationPerformed:false,currentRecordsModified:false,screenshotSha256,surfaces,errors};
fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'existing-record-receipt.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));if(errors.length)process.exitCode=1;
