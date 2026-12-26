import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

for (const scenario of ['current', 'confirmation', 'stale alias', 'API correction', 'API duplicate', 'newer accepted', 'newer verified', 'duplicate', 'wrong evidence', 'preview']) {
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
    const build = () => execFileSync(process.execPath,['scripts/build-public-record-indexes.mjs',root],{stdio:'pipe'});
    if (['API correction','API duplicate','newer accepted','newer verified'].includes(scenario)) {
      const before = aliases.map(read);
      assert.throws(build, scenario.startsWith('newer ') ? /newer_accepted_feed_record/ : /api_feed_history_conflict/);
      assert.deepEqual(aliases.map(read), before);
      return;
    }
    build();
    const first = read(aliases[0]);
    build();
    for (const file of aliases) assert.equal(read(file),first);
    const result = JSON.parse(first);
    assert.deepEqual(result.records,records);
    if (!['current','confirmation','stale alias'].includes(scenario)) return assert.deepEqual(result,feed);
    assert.deepEqual(result.checkout_confirmation, scenario === 'confirmation' ?
      {code:'VIP10',verification_date:'2026-12-23'} : undefined);
    assert.equal(result.current_verification_date,'2026-12-23');
    assert.equal(result.health.retainedRecordCount,2);
    for (const key of ['currentCheckoutConfirmation','latestRecordedRecord','lastAcceptedResult'])
      assert.deepEqual(result.health[key],row);
  });
}
