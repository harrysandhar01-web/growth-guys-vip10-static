import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export const DATE_ONLY_STATUS = 'Verified at Checkout';
export const confirmationReference = date => 'vip10-confirmation-' + date.replaceAll('-', '');
export function dateOnlyRecord(confirmation) {
  return {...confirmation, verification_date_precision:'date',
    record_reference:confirmationReference(confirmation.verification_date),
    record_url:'/owner-records/' + confirmationReference(confirmation.verification_date) + '/'};
}
export function boundDateOnly(root, record, confirmation) {
  if (!confirmation || !record || record.code !== 'VIP10' || record.status !== DATE_ONLY_STATUS ||
      Object.keys(confirmation).sort().join(',') !== 'code,status,verification_date' ||
      confirmation.code !== 'VIP10' || confirmation.status !== DATE_ONLY_STATUS ||
      !/^\d{4}-\d{2}-\d{2}$/.test(confirmation.verification_date || '')) return false;
  const date = new Date(confirmation.verification_date + 'T12:00:00Z');
  if (!Number.isFinite(+date) || date.toISOString().slice(0,10) !== confirmation.verification_date ||
      confirmation.verification_date > new Date().toISOString().slice(0,10)) return false;
  const expected = dateOnlyRecord(confirmation);
  if (Object.keys(record).sort().join(',') !== Object.keys(expected).sort().join(',') ||
      Object.keys(expected).some(key => record[key] !== expected[key])) return false;
  const file = path.join(root, expected.record_url, 'record.json');
  if (!fs.existsSync(file)) return false;
  const archived = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Object.keys(archived).length === Object.keys(expected).length &&
    Object.keys(expected).every(key => archived[key] === expected[key]);
}
const read = (root, rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const write = (root, rel, value) => {
  const file = path.join(root,rel); fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,JSON.stringify(value,null,2)+'\n');
};
export function projectDateOnlyCurrent(root, confirmation, {modifiedAt, html = true} = {}) {
  const current = read(root,'api/current-record.json');
  if (!boundDateOnly(root,current,confirmation)) throw Error('date_only_archive_binding_required');
  const metadataFile = path.join(root,'date-only-publication.json');
  if (!modifiedAt && fs.existsSync(metadataFile)) modifiedAt = read(root,'date-only-publication.json').page_modified_at;
  if (!Number.isFinite(Date.parse(modifiedAt))) throw Error('actual_page_modification_time_required');
  const metadata = {record_reference:current.record_reference,page_modified_at:modifiedAt};
  write(root,'date-only-publication.json',metadata);
  for (const rel of ['api/current-record.json','current-record.json','owner-records/current.json']) write(root,rel,current);
  const alias = path.join(root,'api/current-record');
  if (fs.existsSync(alias) && fs.statSync(alias).isDirectory()) write(root,'api/current-record/index.html',current);
  else fs.writeFileSync(alias,JSON.stringify(current,null,2)+'\n');
  write(root,'api/variants/index.html',{schema_version:1,site:'VIP10',code:'VIP10',canonical:'/api/current-record.json',
    aliases:['/api/current-record','/api/current-record/','/current-record.json','/api/variants','/api/variants/'],
    unsupported_static_variants:['/api/current-record.json/','/current-record.json/'],
    record_reference:current.record_reference,verification_date:confirmation.verification_date,status:DATE_ONLY_STATUS,
    checkout_confirmation:confirmation,record:current});
  const feed = read(root,'verification-feed.json');
  feed.scope = 'Current VIP10 checkout confirmation and retained checkout and cart records, each with its original date and scope.';
  const row = {recordReference:current.record_reference,recordUrl:current.record_url,code:'VIP10',
    verification_date:confirmation.verification_date,verification_date_precision:'date',status:DATE_ONLY_STATUS,observation_scope:'checkout_confirmation'};
  feed.records = feed.records.filter(item => item.recordReference !== current.record_reference);
  feed.records.push(row);
  // Derived qualifiers belong to the feed, never a rewrite of the retained cart record.
  for (const item of feed.records) {
    const rel = String(item.recordUrl || '').replace(/^\//,'')+'record.json';
    const file = path.join(root,rel);
    if (!fs.existsSync(file)) continue;
    const original = read(root,rel);
    if (original.observation_type !== 'cart') continue;
    item.observation_scope = 'cart';
    for (const [key,source] of Object.entries({quantity:'quantity',paymentAdjustment:'payment_adjustment_cad',
      paymentAdjustmentLabel:'payment_adjustment_label',totalIsEstimated:'total_is_estimated',shippingDisplay:'shipping_display'})) {
      if (original[source] !== undefined) item[key] = original[source];
    }
  }
  const carts = feed.records.filter(item => item.observation_scope === 'cart' || /cart/i.test(item.recordType || ''));
  const byDate = item => item.verification_date || item.observedOn || item.checkedAt || '';
  const latestCart = carts.toSorted((a,b)=>byDate(b).localeCompare(byDate(a)))[0] || null;
  feed.health = {retainedRecordCount:feed.records.length,currentCheckoutConfirmation:row,
    latestRecordedRecord:row,lastAcceptedResult:row,latestCartObservation:latestCart,
    outcomes:{checkoutConfirmations:feed.records.filter(item=>item.observation_scope==='checkout_confirmation').length,
      cartObservations:carts.length,otherRetainedRecords:feed.records.length-carts.length-feed.records.filter(item=>item.observation_scope==='checkout_confirmation').length}};
  delete feed.ledger;
  feed.checkout_confirmation = confirmation;
  feed.current_record_reference = current.record_reference;
  feed.current_verification_date = confirmation.verification_date;
  feed.built_at = modifiedAt;
  for (const rel of ['verification-feed.json','api/verification-feed.json']) write(root,rel,feed);
  for (const rel of ['api/verification-history.json','api/evidence-index.json']) {
    if (!fs.existsSync(path.join(root,rel))) continue;
    const index = read(root,rel);
    index.current_record_reference = current.record_reference;
    delete index.current_observed_at;
    index.current_verification_date = confirmation.verification_date;
    index.checkout_confirmation = confirmation;
    if (index.records) {
      for (const item of index.records) item.current = item.record_reference === current.record_reference;
      if (!index.records.some(item=>item.record_reference===current.record_reference)) index.records.unshift({
        record_reference:current.record_reference,record_url:'https://growthguysvip10.ca'+current.record_url,
        verification_date:confirmation.verification_date,verification_date_precision:'date',
        source_status:DATE_ONLY_STATUS,observation_scope:'checkout_confirmation',current:true,evidence_urls:[]});
      index.record_count = index.records.length;
    }
    write(root,rel,index);
  }
  const rssFile = path.join(root,'feed.xml');
  if (fs.existsSync(rssFile)) {
    let rss = fs.readFileSync(rssFile,'utf8').replace(/<!-- CHECKOUT_CONFIRMATION_RSS_START -->[\s\S]*?<!-- CHECKOUT_CONFIRMATION_RSS_END -->/g,'');
    const items=[];
    rss=rss.replace(/<item>[\s\S]*?<\/item>/g,item=>{items.push(item);return '<!-- RETAINED_RSS_ITEM_'+(items.length-1)+' -->';});
    rss=rss.replace(/<description>[\s\S]*?<\/description>/,'<description>VIP10 checkout confirmations and retained checkout and cart observations, with original dates and scopes.</description>');
    rss=rss.replace(/<!-- RETAINED_RSS_ITEM_(\d+) -->/g,(_,i)=>items[Number(i)]);
    rss = rss.replace(/<lastBuildDate>[\s\S]*?<\/lastBuildDate>/,'<lastBuildDate>'+new Date(modifiedAt).toUTCString()+'</lastBuildDate>');
    const url='https://growthguysvip10.ca'+current.record_url;
    const item='<!-- CHECKOUT_CONFIRMATION_RSS_START --><item><guid isPermaLink="true">'+url+'</guid><title>VIP10: '+DATE_ONLY_STATUS+' — '+confirmation.verification_date+'</title><link>'+url+'</link><description>VIP10: '+DATE_ONLY_STATUS+' on '+confirmation.verification_date+'.</description></item><!-- CHECKOUT_CONFIRMATION_RSS_END -->';
    fs.writeFileSync(rssFile,rss.replace('<channel>','<channel>'+item));
  }
  if (html) execFileSync('python3',['-B',fileURLToPath(new URL('./project-date-only-current.py',import.meta.url)),root],{stdio:'pipe'});
  return metadata;
}
export function validateDateOnlyCurrent(root, confirmation) {
  const current = read(root,'api/current-record.json');
  if (!boundDateOnly(root,current,confirmation)) throw Error('date_only_archive_binding_required');
  for (const rel of ['current-record.json','owner-records/current.json',fs.statSync(path.join(root,'api/current-record')).isDirectory()?'api/current-record/index.html':'api/current-record']) {
    const value=read(root,rel);
    if (JSON.stringify(value)!==JSON.stringify(current)) throw Error('current_checkout_confirmation_date_mismatch:'+rel);
  }
  const variants=read(root,'api/variants/index.html');
  if (JSON.stringify(variants.record)!==JSON.stringify(current) || variants.verification_date!==confirmation.verification_date || variants.record_reference!==current.record_reference) throw Error('current_variants_identity_mismatch');
  for (const rel of ['verification-feed.json','api/verification-feed.json','api/verification-history.json','api/evidence-index.json']) {
    const value=read(root,rel);
    if (value.current_record_reference!==current.record_reference || JSON.stringify(value.checkout_confirmation)!==JSON.stringify(confirmation)) throw Error('current_feed_checkout_confirmation_mismatch:'+rel);
  }
  const feed=read(root,'verification-feed.json');
  if (feed.health.retainedRecordCount!==feed.records.length || feed.health.lastAcceptedResult.verification_date!==confirmation.verification_date) throw Error('date_only_feed_health_mismatch');
  execFileSync('python3',['-B',fileURLToPath(new URL('./project-date-only-current.py',import.meta.url)),root,'--validate'],{stdio:'pipe'});
  return {status:'date_only_current_consistent',record_reference:current.record_reference,verification_date:confirmation.verification_date,retained_record_count:feed.records.length};
}
