import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

// Both repositories retain their own 21:01 reservation. Never require a
// successful first publication to let the second checkout proceed.
export async function waitForGrowth(start, {now = Date.now, request = fetch, pause = sleep} = {}) {
  const tick = Date.parse(start);
  if (!Number.isFinite(tick) || tick > now()) return 'invalid timing, proceeding independently';
  const deadline = Math.min(tick + 180000, now() + 120000);
  while (now() < deadline) {
    try {
      const response = await request('https://growthguysgrowth10.ca/api/current-record.json', {
        redirect: 'error', cache: 'no-store',
        signal: AbortSignal.timeout(Math.min(5000, Math.max(1, deadline - now())))
      });
      if (response.ok) {
        const row = await response.json();
        const observed = Date.parse(row.observed_at);
        if (row.code === 'GROWTH10' && row.status?.toLowerCase() === 'verified at checkout'
            && observed >= tick && observed <= now()) return 'GROWTH10 published';
      }
    } catch { /* first-site outage cannot cancel VIP10 */ }
    await pause(Math.max(0, Math.min(10000, deadline - now())));
  }
  return 'GROWTH10 unconfirmed at sequencing cutoff, proceeding independently';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await waitForGrowth(process.env.SCHEDULED_AT);
  console.log(result.endsWith('independently') ? '::warning::' + result : result);
}
