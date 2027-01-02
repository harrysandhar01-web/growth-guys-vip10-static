import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

for (const scenario of ['current', 'confirmation', 'stale alias', 'API correction', 'API duplicate', 'newer accepted', 'newer verified', 'missing zone', 'invalid time', 'prior date', 'same date', 'duplicate', 'wrong evidence', 'preview']) {
  test('VIP10 feed projection: ' + scenario, t => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vip-feed-'));
    t.after(() => fs.rmSync(root, {recursive:true, force:true}));
    fs.mkdirSync(path.join(root, 'api'));
    fs.mkdirSync(path.join(root, 'owner-records'));
    const write = (file, value) => fs.writeFileSync(path.join(root,file), JSON.stringify(value));
    const read = file => fs.readFileSync(path.join(root,file),'utf8');
    fs.writeFileSync(path.join(root,'CNAME'),'growthguysvip10.ca');
    const id = 'vip10-checkout-test';
    const row = {recordReference:id, code:'VIP10', checkedAt:'2026-12-24T04:14:43.166Z',
      recordUrl:'/owner-records/'+id+'/', evidenceUrl:'/evidence/test.webp', status:'accepted'};
    write('api/current-record.json', {code:'VIP10', record_reference:id, observed_at:row.checkedAt,
      record_url:row.recordUrl, evidence_url:row.evidenceUrl, observation_type:'checkout', verification_date:'2026-12-23',
      checkout_confirmation: scenario === 'confirmation' ? {code:'VIP10',verification_date:'2026-12-23'} : undefined});
    if (scenario === 'wrong evidence') row.evidenceUrl = '/evidence/other.webp';
    if (scenario === 'preview') row.status = 'local_validation_only';
    const records = [row, {recordReference:'older', observation_scope:'cart'}];
    if (scenario === 'duplicate') records.push(row);
    const feed = {records, checkout_confirmation:{code:'VIP10',verification_date:'2026-12-22'}, current_record_reference:'older', health:{retainedRecordCount:1}};
    const aliases = ['verification-feed.json','api/verification-feed.json'];
    for (const file of aliases) write(file,feed);
    if (scenario === 'stale alias') write(aliases[1], {...feed, records:records.slice(1)});
    if (scenario === 'API correction') write(aliases[1], {...feed, records:[{...row, evidenceUrl:'/corrected.webp'}]});
    if (scenario === 'API duplicate') write(aliases[1], {...feed, records:[row,row]});
    if (scenario.startsWith('newer ')) {
      records.push({...row,status:scenario === 'newer verified' ? 'Verified at Checkout' : 'accepted',recordReference:'newer',checkedAt:'2026-12-25T05:00:00Z'});
      for (const file of aliases) write(file,feed);
    }
    if (['missing zone', 'invalid time'].includes(scenario)) {
      records.push({...row, recordReference:'unknown', checkedAt:scenario === 'missing zone' ? '2026-12-25T05:00:00' : 'invalidZ'});
      for (const file of aliases) write(file,feed);
    }
    if (['prior date', 'same date'].includes(scenario)) {
      records[1] = {recordReference:'dated', status:'Verified at Checkout', observation_scope:'checkout_confirmation',
        verification_date_precision:'date', verification_date:scenario === 'prior date' ? '2026-12-22' : '2026-12-23'};
      for (const file of aliases) write(file,feed);
    }
    const outputs = [...aliases, 'api/verification-history.json', 'api/evidence-index.json'];
    for (const file of outputs.slice(2)) write(file, {preserve:file});
    const build = () => execFileSync(process.execPath,['scripts/build-public-record-indexes.mjs',root],{stdio:'pipe'});
    if (['missing zone', 'invalid time', 'same date'].includes(scenario)) {
      const before = outputs.map(read);
      assert.throws(build, /accepted_feed_time_unconfirmed/);
      assert.deepEqual(outputs.map(read), before);
      return;
    }
    if (['API correction','API duplicate','newer accepted','newer verified'].includes(scenario)) {
      const before = outputs.map(read);
      assert.throws(build, scenario.startsWith('newer ') ? /newer_accepted_feed_record/ : /api_feed_history_conflict/);
      assert.deepEqual(outputs.map(read), before);
      return;
    }
    build();
    const first = read(aliases[0]);
    build();
    for (const file of aliases) assert.equal(read(file),first);
    const result = JSON.parse(first);
    assert.deepEqual(result.records,records);
    if (!['current','confirmation','stale alias','prior date'].includes(scenario)) return assert.deepEqual(result,feed);
    assert.deepEqual(result.checkout_confirmation, scenario === 'confirmation' ?
      {code:'VIP10',verification_date:'2026-12-23'} : undefined);
    assert.equal(result.current_verification_date,'2026-12-23');
    assert.equal(result.health.retainedRecordCount,2);
    for (const key of ['currentCheckoutConfirmation','latestRecordedRecord','lastAcceptedResult'])
      assert.deepEqual(result.health[key],row);
  });
}

test('VIP10 checkout feed preserves the archived observation and evidence on both routes', () => {
  const read = file => JSON.parse(fs.readFileSync(path.join('public', file), 'utf8'));
  const current = read('api/current-record.json');
  if (!current.observed_at && current.verification_date_precision === 'date') {
    assert.equal(current.code, 'VIP10');
    return;
  }
  assert.equal(current.code, 'VIP10');
  assert.match(current.record_reference, /^vip10-checkout-\d{14}-\d+$/);
  const original = read('owner-records/' + current.record_reference + '/record.json');
  for (const key of ['observed_at', 'observed_time_precision', 'timestamp_precision', 'evidence_url'])
    assert.equal(current[key], original[key], key);
  assert.ok(['minute', 'second', 'milliseconds'].includes(current.timestamp_precision));
  assert.match(current.observed_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  if (current.timestamp_precision === 'minute') assert.ok(current.observed_at.endsWith(':00.000Z'));
  const feed = read('verification-feed.json');
  assert.deepEqual(feed, read('api/verification-feed.json'));
  assert.equal(feed.current_record_reference, current.record_reference);
  assert.equal(feed.health.retainedRecordCount, feed.records.length);
  const rows = feed.records.filter(row => row.recordReference === current.record_reference);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].checkedAt, original.observed_at);
  assert.equal(rows[0].evidenceUrl, original.evidence_url);
});
