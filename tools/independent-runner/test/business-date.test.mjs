import test from 'node:test';
import assert from 'node:assert/strict';
import {businessDate, cycleDate, captureAt, supervisorWindowDecision} from '../lib/supervisor-window.mjs';
import {localDate, alreadyVerified} from '../lib/checkout-runner-integrity.mjs';
test('Vancouver cycle never promotes pre-midnight checkout', () => {
  assert.equal(cycleDate('2026-12-30T04:01Z'), '2026-12-30');
  for (const timestamp of ['2026-12-30T04:27:07.250Z','2026-12-30T04:29:11.557Z'])
    assert.equal(localDate(timestamp), '2026-12-29');
});
for (const [day,hour] of [['2026-03-08',5],['2026-03-09',4],['2026-11-01',4],['2026-11-02',5],['2026-12-30',5]]) {
  test(day + ' midnight and unique active capture', () => {
    const start = new Date(day+'T0'+hour+':00Z');
    assert.notEqual(businessDate(new Date(+start-1)), day);
    assert.equal(businessDate(start), day);
    assert.equal(captureAt(day,15), new Date(+start+900000).toISOString());
    for (const tick of [4,5]) {
      const result = supervisorWindowDecision(day+'T0'+tick+':01Z');
      assert.equal(result.shouldRun, tick===hour);
      if(result.shouldRun) assert.equal(result.dateKey, day);
    }
  });
}

test('December 31 reservations and duplicate checks use the Toronto observation', () => {
  const key = cycleDate('2026-12-31T04:01:00Z');
  assert.equal(key, '2026-12-31');
  assert.equal(captureAt(key), '2026-12-31T05:01:00.000Z');
  for (const code of ['VIP10','GROWTH10']) {
    const record = {code, status:'Verified at Checkout', verification_date:key};
    assert.equal(alreadyVerified({...record, observed_at:'2026-12-31T04:59:59.999Z'}, code, key), false);
    assert.equal(alreadyVerified({...record, observed_at:'2026-12-31T05:00:00.000Z'}, code, key), true);
    assert.equal(alreadyVerified({...record, observed_at:'2026-12-31T05:00:00.000Z'}, 'OTHER', key), false);
  }
});
