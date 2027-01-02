#!/usr/bin/env node
import { githubApi } from '../lib/github-watchdog-storage.mjs';
import { recheckManualCapture, prepareManualLive, verifyManualLiveGuard, assertManualLiveHost } from '../lib/manual-live-identity.mjs';
try {
  const action = process.argv[2];
  if (!['prepare', 'verify', 'verify-host'].includes(action)) throw Error('manual_live_action_invalid');
  const result = await (action === 'prepare' ? prepareManualLive() : verifyManualLiveGuard());
  if (action === 'verify-host') {
    assertManualLiveHost(process.env, result.profile);
    await recheckManualCapture(result, githubApi(process.env.GH_TOKEN));
  }
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(String(error.message || error));
  process.exitCode = 2;
}
