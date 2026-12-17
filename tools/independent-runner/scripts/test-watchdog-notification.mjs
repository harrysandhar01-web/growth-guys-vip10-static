import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { githubApi, GitHubStateStore, notifyIssue } from '../lib/github-watchdog-storage.mjs';
import { OWNER, SUPERVISOR } from '../lib/github-watchdog.mjs';
import { notificationEvidence } from '../lib/github-notification-receipt.mjs';

export async function notificationTestMain(env = process.env, { apiOverride, storeOverride, clock = () => new Date().toISOString(), output = 'private-results/watchdog/notification-test.json' } = {}) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== SUPERVISOR || env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_ACTOR !== OWNER || !/^\d+$/.test(env.GITHUB_RUN_ID || '')) throw Error('real_owner_main_notification_test_required');
  const now = clock(), run = env.GITHUB_RUN_ID;
  const receipt = { schemaVersion: 1, controlledTest: true, runId: run, executedAt: now, status: 'not_attempted', stage: 'setup', issueUrl: null, statePersisted: false, ownerReceived: false, merchantContacted: false, productionRecordsModified: false };
  try {
    const api = apiOverride || githubApi(env.GH_TOKEN), store = storeOverride || new GitHubStateStore(api);
    receipt.stage = 'private-state-read';
    const state = await store.read('vip10') || { schemaVersion: 1, profile: 'vip10', incidents: {}, notifications: [], recurringFailures: {} };
    const diagnostic = `https://github.com/${SUPERVISOR}/actions/runs/${run}`;
    receipt.stage = 'durable-reservation-and-notification';
    const result = await notifyIssue({ api, store, state, fingerprint: createHash('sha256').update('controlled-notification-test:' + run).digest('hex'), now, title: 'Controlled engineering test: private watchdog notification', body: `@${OWNER}\n\nControlled failure-notification TEST at ${now}. This is not a merchant failure or a checkout verification. No merchant request, coupon observation, accepted record, production site or subscriber was changed.\n\nExecution: ${diagnostic}\n\nPlease distinguish GitHub issue creation from receipt by you. Owner receipt remains unconfirmed.` });
    const entry = result.state.notifications.at(-1);
    Object.assign(receipt, { status: result.status, stage: 'notification-result', issueUrl: entry.issueUrl || null, statePersisted: true }, notificationEvidence(entry));
  } catch (error) {
    receipt.status = 'blocked';
    receipt.error = /^[a-zA-Z0-9_.:-]+$/.test(error.message || '') ? error.message : 'private_notification_setup_or_storage_failed';
  }
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
  return { receipt, failed: !['API_accepted_owner_receipt_unconfirmed', 'deduplicated'].includes(receipt.status) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await notificationTestMain();
  console.log(JSON.stringify(result.receipt));
  if (result.failed) process.exitCode = 1;
}
