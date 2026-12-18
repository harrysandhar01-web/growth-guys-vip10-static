import fs from 'node:fs';
import path from 'node:path';
import {APPROVED_STATUS, forbiddenStatus, finalCheckout} from './public-verification-status.mjs';
const root = path.resolve(process.argv[2] || '.pages-deploy');
let files = 0;
const qualified = new Set();
for (const dir of fs.readdirSync(path.join(root,'owner-records'),{withFileTypes:true})) {
  if (!dir.isDirectory()) continue;
  const file = path.join(root,'owner-records',dir.name,'record.json');
  if (fs.existsSync(file)) { const r = JSON.parse(fs.readFileSync(file)); if (finalCheckout(r,root)) qualified.add(r.record_reference); }
}
const inspect = (value, inherited = null) => {
  if (Array.isArray(value)) return value.forEach(x=>inspect(x,inherited));
  if (!value || typeof value !== 'object') return;
  const id = value.record_reference || value.recordReference || value.id || inherited;
  for (const [key,item] of Object.entries(value)) {
    if (/^(status|source_status|recordType|verification_status|verificationStatus|verification_label|verificationLabel)$/.test(key)) {
      if (item !== APPROVED_STATUS) throw Error('nonapproved_public_status:' + key + ':' + item);
      if (!qualified.has(id) && !(value.code === 'VIP10' && /^\d{4}-\d{2}-\d{2}$/.test(value.verification_date || ''))) throw Error('unsupported_public_status:' + id);
    }
    inspect(item,id);
  }
};
const walk = dir => {
  for (const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    const file=path.join(dir,entry.name), relative=path.relative(root,file);
    if(entry.isDirectory()) {walk(file);continue;}
    if(!/\.(html|json|xml|txt|js)$/.test(file) || relative.startsWith('evidence/') && !relative.endsWith('.json')) continue;
    files++;
    const text=fs.readFileSync(file,'utf8');
    forbiddenStatus.lastIndex=0;
    if(forbiddenStatus.test(text) || /verified at checkout/i.test(text.replaceAll(APPROVED_STATUS,''))) throw Error('forbidden_public_status:' + relative);
    if(/id=["']owner-confirmation|owner-confirmation-schema/.test(text)) throw Error('legacy_owner_claim:' + relative);
    if(file.endsWith('.json') || /^[\s]*[\[{]/.test(text)) {let value;try{value=JSON.parse(text);}catch{throw Error('invalid_public_json:' + relative);}inspect(value);}
  }
};
walk(root);
console.log(JSON.stringify({status:'public_status_policy_valid',files,approved_status:APPROVED_STATUS,qualified_record_count:qualified.size}));
