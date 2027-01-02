import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {boundDateOnly} from './date-only-current.mjs';
const root=path.resolve('public');
const read=rel=>JSON.parse(fs.readFileSync(path.join(root,rel)));
const confirmation=read('api/checkout-confirmation.json'),current=read('api/current-record.json');
if (process.env.GITHUB_ACTOR!=='harrysandhar01-web' || process.env.GITHUB_EVENT_NAME!=='workflow_dispatch' ||
    process.env.GITHUB_REF!=='refs/heads/main' || process.env.CHECKOUT_CODE!=='VIP10' ||
    process.env.CHECKOUT_CONFIRMED!=='true' || process.env.VERIFICATION_DATE!==confirmation.verification_date ||
    !boundDateOnly(root,current,confirmation)) throw Error('exact_authorized_date_only_dispatch_required');
const originals=execFileSync('git',['ls-files','-z','evidence/','owner-uploads/','operations/','public/evidence/','public/owner-records/','public/verification-archive/'],{encoding:'utf8'}).split('\0').filter(Boolean);
let checked=0;
for(const rel of originals) {
  if (rel==='public/owner-records/current.json' || rel==='public/verification-archive/index.html') continue;
  const prior=execFileSync('git',['show','HEAD:'+rel]);
  if (!fs.existsSync(rel) || !fs.readFileSync(rel).equals(prior)) throw Error('historical_original_changed:'+rel);
  checked++;
}
const changed=execFileSync('git',['ls-files','--others','--exclude-standard','-z','public/owner-records/'],{encoding:'utf8'}).split('\0').filter(Boolean);
const allowed=new Set(['public'+current.record_url+'record.json','public'+current.record_url+'index.html']);
for(const rel of changed) if(!allowed.has(rel)) throw Error('unauthorized_new_archive:'+rel);
const commercial='public/api/commercial-record.json';
if (fs.existsSync(commercial)) {
  const previous=JSON.parse(execFileSync('git',['show','HEAD:public/api/current-record.json'],{encoding:'utf8'}));
  if (previous.observed_at) {
    const retained=execFileSync('git',['show','HEAD:public/owner-records/'+previous.record_reference+'/record.json']);
    if (!fs.readFileSync(commercial).equals(retained)) throw Error('commercial_archive_copy_mismatch');
  }
}
console.log(JSON.stringify({status:'date_only_preservation_guard_passed',historical_files_unchanged:checked,new_archive:current.record_reference}));
