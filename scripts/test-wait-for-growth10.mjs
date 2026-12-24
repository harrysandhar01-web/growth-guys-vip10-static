import test from 'node:test';
import assert from 'node:assert/strict';
import { waitForGrowth } from './wait-for-growth10.mjs';

const start = '2026-12-24T04:01:00Z';
const tick = Date.parse(start);
for (const scenario of ['success', 'outage', 'stale', 'wrong code', 'late']) {
  test(scenario, async () => {
    let time = scenario === 'late' ? tick + 181000 : tick;
    let calls = 0;
    const result = await waitForGrowth(start, {
      now: () => time, pause: async ms => { time += ms; },
      request: async () => {
        calls++;
        if (scenario === 'outage') throw Error();
        return {ok:true, json:async () => ({
          code:scenario === 'wrong code' ? 'VIP10' : 'GROWTH10',
          status:'Verified at Checkout',
          observed_at:scenario === 'stale' || calls === 1 ? new Date(tick-1).toISOString() : start
        })};
      }
    });
    assert.equal(calls, scenario === 'late' ? 0 : scenario === 'success' ? 2 : 12);
    assert.equal(result.endsWith('published'), scenario === 'success');
  });
}
