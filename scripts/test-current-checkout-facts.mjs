import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {currentCheckoutFacts} from './current-checkout-facts.mjs';
import {readManualCheckout} from './read-manual-checkout.mjs';

const root = path.resolve(new URL('..', import.meta.url).pathname);
// Rehearse the genuine Card publication with today's builders in an isolated
// tree. Later payment methods must never replace this regression fixture.
const fixture = fs.mkdtempSync(path.join(os.tmpdir(),'vip-card-source-'));
test.after(()=>fs.rmSync(fixture,{recursive:true,force:true}));
const snapshot = '04cd08927d3a32e9ea556f29095e08766216994e';
const archive = path.join(fixture,'source.tar');
execFileSync('git',['archive','-o',archive,snapshot,'public','operations/manual-checkout','scripts/read-manual-checkout.mjs'],{cwd:root});
execFileSync('tar',['-xf',archive,'-C',fixture]);
fs.unlinkSync(archive);
const publicRoot = path.join(fixture, 'public');
const prepared = path.join(fixture,'.pages-deploy');
execFileSync(process.execPath,[path.join(root,'scripts/build-public-record-indexes.mjs'),publicRoot],{cwd:fixture});
execFileSync(process.execPath,[path.join(root,'scripts/prepare-pages-tree.mjs'),publicRoot,prepared],{cwd:fixture});
const record = JSON.parse(fs.readFileSync(path.join(publicRoot, 'api/current-record.json')));
const originalPath = 'operations/manual-checkout/2026-12-29-vip10-ghk-cu-042707/observation.json';
const expected = {product_url:'https://growthguys.com/shop/ghk-cu-70mg/', payment_adjustment_label:'Currency fee discount (2.5%)', displayed_card_amount_usd:'27.61', card_amount_is_display_only:true};

test('current known facts match the exact original, without replacing source amounts or timestamps', () => {
  const before = fs.readFileSync(path.join(publicRoot, record.record_url, 'record.json'));
  assert.deepEqual(currentCheckoutFacts(publicRoot, record), expected);
  assert.equal(record.record_reference, 'vip10-checkout-20261230042707-52679308446');
  assert.equal(record.observed_at, '2026-12-30T04:27:07.250Z');
  assert.equal(record.published_at, '2026-12-30T04:29:52.476Z');
  assert.equal(record.payment_method, 'Card');
  assert.equal(record.charge_usd, null); assert.equal(record.tax_cad, null);
  assert.deepEqual(fs.readFileSync(path.join(publicRoot, record.record_url, 'record.json')), before);
});

test('known-field, payment-method, amount and image conflicts fail closed; another event supplies nothing', () => {
  for (const changes of [{payment_method:'Interac e-Transfer'}, {total_cad:'99.00'}, {payment_adjustment_label:'Interac e-Transfer discount'}, {product_url:'https://growthguys.com/shop/another/'}, {displayed_card_amount_usd:'99.00'}])
    assert.throws(() => currentCheckoutFacts(publicRoot, {...record, ...changes}), /conflict/);
  assert.deepEqual(currentCheckoutFacts(publicRoot, {...record, observed_at:'2026-12-31T04:27:07.250Z'}), {});
  assert.deepEqual(currentCheckoutFacts(publicRoot, {code:'VIP10',verification_date_precision:'date'}), {});
});

test('reader retains explicit known fields and never promotes a displayed USD amount into a charge', async () => {
  const when = new Date('2026-12-30T05:00:00Z');
  // Historical Vancouver provenance is ineligible for a new Toronto cycle.
  assert.throws(()=>readManualCheckout(originalPath,'VIP10',record,when),/invalid_explicit_automated_browser_provenance/);
  const legacy = await import(path.join(fixture,'scripts/read-manual-checkout.mjs'));
  const candidate = legacy.readManualCheckout(originalPath, 'VIP10', record, when);
  for (const [field, value] of Object.entries(expected)) assert.equal(candidate[field], value);
  assert.equal(candidate.charge_usd, null); assert.equal(candidate.reused, true);
  assert.equal(candidate.currency_fee_discount, '0.51'); assert.equal(candidate.bitcoin_adjustment, null);
});

test('mutable commercial alias uses a full current record, but date-only current never erases it', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vip10-current-facts-'));
  try {
    fs.mkdirSync(path.join(temp, 'api'));
    fs.writeFileSync(path.join(temp, 'api/current-record.json'), JSON.stringify(record));
    fs.writeFileSync(path.join(temp, 'api/commercial-record.json'), '{"record_reference":"old"}');
    const sync = () => execFileSync(process.execPath, [path.join(root,'scripts/sync-api-aliases.mjs'),temp], {stdio:'pipe'});
    sync(); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(temp,'api/commercial-record.json'))), record);
    fs.writeFileSync(path.join(temp,'api/current-record.json'), JSON.stringify({code:'VIP10',verification_date_precision:'date',record_reference:'date-only'}));
    sync(); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(temp,'api/commercial-record.json'))), record);
  } finally {fs.rmSync(temp,{recursive:true,force:true});}
});

test('prepared current APIs, commercial alias and dated current projection expose the same known facts', () => {
  const output = prepared;
  for (const relative of ['api/current-record.json','api/current-record/index.html','current-record.json','owner-records/current.json','api/commercial-record.json',record.record_url + 'record.json']) {
    const value = JSON.parse(fs.readFileSync(path.join(output,relative)));
    for (const [field, amount] of Object.entries(expected)) assert.equal(value[field],amount,relative + ':' + field);
    for (const field of ['record_reference','observed_at','published_at','subtotal_cad','discount_cad','shipping_cad','currency_fee_discount_cad','total_cad','payment_method','charge_usd','tax_cad']) assert.equal(value[field],record[field],relative + ':' + field);
    assert.equal(Object.hasOwn(value,'source_task'),false);
    assert.equal(Object.hasOwn(value,'browser_route'),false);
  }
  const variants=JSON.parse(fs.readFileSync(path.join(output,'api/variants/index.html')));
  for (const [field,value] of Object.entries(expected)) assert.equal(variants.record[field],value);
});

test('current Card field preservation does not alter historical public Card omissions', () => {
  const archives = path.join(publicRoot,'owner-records');
  const older = fs.readdirSync(archives,{withFileTypes:true}).filter(x=>x.isDirectory() && x.name!==record.record_reference)
    .map(x=>path.join(archives,x.name,'record.json')).filter(x=>fs.existsSync(x))
    .map(x=>({file:x,value:JSON.parse(fs.readFileSync(x))})).find(x=>x.value.payment_method==='Card');
  assert.ok(older,'historical Card source fixture missing');
  const projection = JSON.parse(fs.readFileSync(path.join(prepared,path.relative(publicRoot,older.file))));
  assert.equal(Object.hasOwn(projection,'payment_method'),false);
  assert.equal(JSON.parse(fs.readFileSync(older.file)).payment_method,'Card','historical source relabeled');
});

test('history uses the original current checkout adjustment label without changing older rows', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vip-history-'));
  t.after(() => fs.rmSync(temp, {recursive:true, force:true}));
  const source = path.join(temp, 'public');
  fs.mkdirSync(path.join(source, 'api'), {recursive:true});
  fs.mkdirSync(path.join(source, 'owner-records'));
  for (const file of ['CNAME','api/current-record.json','verification-feed.json'])
    fs.copyFileSync(path.join(publicRoot,file), path.join(source,file));
  const build = () => {
    execFileSync(process.execPath, [path.join(root,'scripts/build-public-record-indexes.mjs'),source]);
    return JSON.parse(fs.readFileSync(path.join(source,'api/verification-history.json'))).records;
  };
  const before = build();
  const directory = path.dirname(originalPath);
  fs.cpSync(path.join(root,directory), path.join(temp,directory), {recursive:true});
  const after = build();
  assert.equal(after.find(row => row.current).payment_adjustment_label, expected.payment_adjustment_label);
  assert.deepEqual(after.filter(row => !row.current), before.filter(row => !row.current));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(source,'api/current-record.json'))), record);
});

test('latest checkout stays consistent across prepared history and API aliases', () => {
  const source = path.join(root,'public');
  const latest = JSON.parse(fs.readFileSync(path.join(source,'api/current-record.json')));
  const facts = currentCheckoutFacts(source,latest);
  const read = name => JSON.parse(fs.readFileSync(path.join(root,'.pages-deploy',name)));
  const rows = read('api/verification-history.json').records.filter(row=>row.current);
  assert.equal(rows.length,1);
  assert.equal(rows[0].record_reference,latest.record_reference);
  const label = facts.payment_adjustment_label ?? latest.payment_adjustment_label;
  assert.equal(rows[0].payment_adjustment_label ?? null,label ?? null);
  for(const value of [read('api/current-record.json'),read('api/commercial-record.json'),
      read('api/variants/index.html').record,read(latest.record_url+'record.json')]) {
    for(const field of ['record_reference','observed_at','published_at','payment_method','total_cad','discount_cad','shipping_cad'])
      assert.equal(value[field],latest[field],field);
    for(const [field,expectedValue] of Object.entries(facts)) assert.equal(value[field],expectedValue,field);
  }
});

test('Toronto reader keeps the exact January 2 Interac evidence and accepted total', () => {
  const accepted = JSON.parse(fs.readFileSync(path.join(root,'public/owner-records/vip10-checkout-20270102092236-53278304509/record.json')));
  const checkout = readManualCheckout('operations/manual-checkout/2027-01-02-vip10-ghk-cu-092236/observation.json',
    'VIP10',accepted,new Date('2027-01-02T09:30:00Z'));
  assert.equal(checkout.reused,true);
  assert.equal(checkout.observed_at,accepted.observed_at);
  assert.equal(checkout.total,accepted.total_cad);
  assert.equal(checkout.payment_method,'Interac e-Transfer');
  assert.equal(checkout.payment_adjustment_label,null,'reader must not invent a missing label');
  assert.equal(accepted.payment_adjustment_label,'Interac e-Transfer discount');
  assert.equal(checkout.charge_usd,null);
});
