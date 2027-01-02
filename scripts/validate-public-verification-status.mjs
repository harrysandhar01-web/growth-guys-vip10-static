import {operationalPages} from './operational-pages.mjs';
import {boundDateOnly, validateDateOnlyCurrent} from './date-only-current.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {APPROVED_STATUS, forbiddenStatus, finalCheckout, loadCheckoutConfirmation} from './public-verification-status.mjs';
const root = path.resolve(process.argv[2] || '.pages-deploy');
let files = 0;
const qualified = new Set();
const acceptedConfirmation = loadCheckoutConfirmation(root);
const activeRecord = JSON.parse(fs.readFileSync(path.join(root,'api/current-record.json')));
const dateOnly = boundDateOnly(root,activeRecord,acceptedConfirmation);
if (dateOnly) qualified.add(activeRecord.record_reference);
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
    if(forbiddenStatus.test(text) || /verified at checkout/i.test(text.replaceAll(APPROVED_STATUS,'').replaceAll('Verified at checkout.',''))) throw Error('forbidden_public_status:' + relative);
    if(/id=["']owner-confirmation|owner-confirmation-schema/.test(text)) throw Error('legacy_owner_claim:' + relative);
    if(file.endsWith('.json') || /^[\s]*[\[{]/.test(text)) {let value;try{value=JSON.parse(text);}catch{throw Error('invalid_public_json:' + relative);}inspect(value);}
  }
};
walk(root);
const confirmation = loadCheckoutConfirmation(root);
operationalPages(root, confirmation, true);
if (dateOnly) {
  console.log(JSON.stringify({...validateDateOnlyCurrent(root,confirmation),files,qualified_record_count:qualified.size}));
  process.exit(0);
}
if (confirmation) {
  const read = relative => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
  const current = read('api/current-record.json');
  const dateFields = new Set(['verification_date', 'verification_date_precision']);
  const original = read('owner-records/' + current.record_reference + '/record.json');
  const inspectCurrent = (record, relative) => {
    if (record.status !== APPROVED_STATUS || record.verification_date !== confirmation.verification_date ||
        record.verification_date_precision !== 'date' ||
        JSON.stringify(record.checkout_confirmation) !== JSON.stringify(confirmation)) {
      throw Error('current_checkout_confirmation_date_mismatch:' + relative);
    }
    for (const key of Object.keys(original)) {
      if (!dateFields.has(key) && JSON.stringify(record[key]) !== JSON.stringify(original[key])) {
        throw Error('accepted_archive_current_mismatch:' + key + ':' + relative);
      }
    }
  };
  for (const relative of ['api/current-record.json', 'current-record.json', 'owner-records/current.json',
    fs.existsSync(path.join(root, 'api/current-record/index.html')) ? 'api/current-record/index.html' : 'api/current-record']) {
    inspectCurrent(read(relative), relative);
  }
  const variants = read('api/variants/index.html');
  inspectCurrent(variants.record, 'api/variants/index.html:record');
  if (variants.status !== APPROVED_STATUS || variants.record_reference !== current.record_reference ||
      variants.verification_date !== current.verification_date || variants.verification_date_precision !== current.verification_date_precision ||
      variants.observed_at !== original.observed_at) throw Error('current_variants_identity_mismatch');
  for (const relative of ['api/variants/index.html', 'verification-feed.json', 'api/verification-feed.json', 'api/verification-history.json']) {
    if (JSON.stringify(read(relative).checkout_confirmation) !== JSON.stringify(confirmation)) {
      throw Error('current_feed_checkout_confirmation_mismatch:' + relative);
    }
  }
  execFileSync('python3', ['-B', fileURLToPath(new URL('./project-existing-current-record.py', import.meta.url)),
    '--public-dir', root, '--validate-public-confirmation'], {encoding:'utf8'});
}
console.log(JSON.stringify({status:'public_status_policy_valid',files,approved_status:APPROVED_STATUS,qualified_record_count:qualified.size}));
