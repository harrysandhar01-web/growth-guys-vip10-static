import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const profile=process.env.RUNNER_PROFILE || process.argv[2];
if(!['vip10','growth10'].includes(profile)) throw Error('unknown_site_profile');
const code=profile.toUpperCase(), origin=`https://growthguys${profile}.ca`;
const output=path.resolve(process.env.RUNNER_OUTPUT || `private-results/${profile}`);
const nonce=`${process.env.GITHUB_RUN_ID || 'local'}-${Date.now()}`;
const get=async relative=>{ const url=new URL(relative,origin);url.searchParams.set('audit',nonce);const r=await fetch(url,{cache:'no-store',headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error(`readback_http_${r.status}:${relative}`);return {url:r.url,bytes:Buffer.from(await r.arrayBuffer()),status:r.status}; };
const errors=[],surfaces=[];
const first=await get('/api/current-record.json');
const record=JSON.parse(first.bytes);
if(record.code!==code || !['Verified at Checkout','Verified at checkout'].includes(record.status) || !record.record_reference || !Number.isFinite(Date.parse(record.observed_at)))throw Error('accepted_current_record_required');
for(const route of ['/api/current-record','/api/current-record/','/owner-records/current.json']) {
 try {const r=await get(route),obj=JSON.parse(r.bytes);for(const field of ['code','record_reference','observed_at','product_name','subtotal_cad','discount_cad','total_cad'])if(obj[field]!==record[field])throw Error('alias_mismatch:'+field);surfaces.push({route,status:r.status,matched:true});}catch(e){errors.push(String(e.message));}
}
for(const route of ['/',record.record_url,`${record.record_url.replace(/\/$/,'')}`]) {
 try{const r=await get(route),html=r.bytes.toString();if(!html.includes(record.record_reference))throw Error('record_reference_absent:'+route);surfaces.push({route,status:r.status,matched:true});}catch(e){errors.push(String(e.message));}
}
let screenshotSha256=null;
try{const r=await get(record.evidence_url);screenshotSha256=crypto.createHash('sha256').update(r.bytes).digest('hex');if(r.bytes.length<1000)throw Error('evidence_image_incomplete');surfaces.push({route:record.evidence_url,status:r.status,sha256:screenshotSha256});}catch(e){errors.push(String(e.message));}
const again=JSON.parse((await get('/api/current-record.json')).bytes);
if(JSON.stringify(again)!==JSON.stringify(record))errors.push('accepted_record_changed_during_readback');
const receipt={status:errors.length?'existing_record_readback_failed':'existing_accepted_record_readback_passed',profile,code,recordReference:record.record_reference,observedAt:record.observed_at,confirmedAt:new Date().toISOString(),merchantContact:false,newObservation:false,acceptancePerformed:false,publicationPerformed:false,currentRecordsModified:false,screenshotSha256,surfaces,errors};
fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'existing-record-receipt.json'),JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));if(errors.length)process.exitCode=1;
