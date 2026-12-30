import {normalizeSubmission} from './date-intake.mjs';
import {dateOnlyRecord, boundDateOnly} from './date-only-current.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export function validateAttestation({code, verification_date, checkout_confirmed, date_convention}, now = new Date()) {
  if (code !== 'VIP10' || checkout_confirmed !== true) throw Error('explicit_successful_VIP10_checkout_required');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(verification_date || '')) throw Error('verification_date_must_be_calendar_date');
  const date = new Date(verification_date + 'T12:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== verification_date) throw Error('invalid_verification_date');
  const submission = normalizeSubmission({code, checkoutConfirmed:checkout_confirmed,
    verificationDate:verification_date, datePrecision:'date', dateConvention:date_convention ?? 'America/Toronto',
    ownerAuthorizationRef:'owner-dispatch'}, {receivedAt:now.toISOString()});
  if (submission.disposition !== 'accepted') throw Error('future_checkout_confirmation_not_allowed');
  return {code, verification_date, status:'Verified at Checkout'};
}
export function publishAttestation(root, input, actor, now = new Date()) {
  if (actor !== 'harrysandhar01-web') throw Error('authenticated_owner_dispatch_required');
  const value = validateAttestation(input, now);
  const file = path.join(root,'api/checkout-confirmation.json');
  const currentFile = path.join(root,'api/current-record.json');
  const current = fs.existsSync(currentFile) ? JSON.parse(fs.readFileSync(currentFile,'utf8')) : null;
  if (current && current.code !== value.code) throw Error('current_code_binding_mismatch');
  const currentDate = current?.verification_date || current?.public_verification_date || (current?.observed_at && new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Toronto'}).format(new Date(current.observed_at)));
  if (currentDate && currentDate > value.verification_date) throw Error('checkout_confirmation_cannot_move_backwards');
  if (fs.existsSync(file)) {
    const previous=JSON.parse(fs.readFileSync(file,'utf8'));
    if (previous.verification_date > value.verification_date) throw Error('checkout_confirmation_cannot_move_backwards');
    if (JSON.stringify(previous)===JSON.stringify(value) && (!current || boundDateOnly(root,current,value))) return {changed:false,value};
  }
  const record = dateOnlyRecord(value);
  const archiveFile = path.join(root,record.record_url,'record.json');
  const bytes=JSON.stringify(record,null,2)+'\n';
  if (fs.existsSync(archiveFile) && fs.readFileSync(archiveFile,'utf8')!==bytes) throw Error('immutable_confirmation_conflict');
  if (current?.observed_at) {
    const retained=path.join(root,'owner-records',current.record_reference,'record.json');
    if (!fs.existsSync(retained)) throw Error('historical_commercial_archive_required');
    const commercial=path.join(root,'api/commercial-record.json');
    // Refresh the alias from the last full archive before publishing a date-only record.
    fs.copyFileSync(retained,commercial);
  }
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.mkdirSync(path.dirname(archiveFile),{recursive:true});
  if (!fs.existsSync(archiveFile)) {
    fs.writeFileSync(archiveFile,bytes,{flag:'wx'});
    const date=value.verification_date;
    const url='https://growthguysvip10.ca'+record.record_url;
    const html='<!doctype html><html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>VIP10 checkout confirmation — '+date+'</title><meta name="description" content="VIP10: Verified at Checkout on '+date+'. Dated code confirmation and links to retained history."><link rel="canonical" href="'+url+'"><meta property="og:url" content="'+url+'"><meta property="og:title" content="VIP10: Verified at Checkout — '+date+'"><script type="application/ld+json">'+JSON.stringify({'@context':'https://schema.org','@type':'Claim',text:'VIP10: Verified at Checkout',temporalCoverage:date,citation:url+'record.json'})+'</script></head><body><main><h1>VIP10: Verified at Checkout</h1><p><time datetime="'+date+'">'+date+'</time></p><p><a href="/vip10/">VIP10 promo code</a> · <a href="/verification-archive/">Browse history</a></p></main></body></html>\n';
    fs.writeFileSync(path.join(path.dirname(archiveFile),'index.html'),html,{flag:'wx'});
  }
  fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
  for (const rel of ['api/current-record.json','current-record.json','owner-records/current.json']) {
    const target=path.join(root,rel);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);
  }
  fs.writeFileSync(path.join(root,'date-only-publication.json'),JSON.stringify({record_reference:record.record_reference,page_modified_at:now.toISOString()},null,2)+'\n');
  return {changed:true,value,record_reference:record.record_reference};
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(publishAttestation(path.resolve('public'),{
    date_convention:process.env.DATE_CONVENTION,code:process.env.CHECKOUT_CODE,
    verification_date:process.env.VERIFICATION_DATE,checkout_confirmed:process.env.CHECKOUT_CONFIRMED==='true'
  },process.env.GITHUB_ACTOR)));
}
