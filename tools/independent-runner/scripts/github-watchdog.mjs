import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWNER, SUPERVISOR, SITES, localTime, validDateKey, checkpointTiming, classifySite, incidentTransition, recoveryPlan, reserveRecovery, notificationBody, MERCHANT_STOP } from '../lib/github-watchdog.mjs';
import { githubApi, GitHubStateStore, requestOneShotRecovery, notifyIssue } from '../lib/github-watchdog-storage.mjs';
import { collectSite } from '../lib/github-watchdog-collector.mjs';
export async function watchdogMain(env = process.env, { collect = collectSite, apiOverride, storeOverride } = {}) {
  const mode = env.WATCHDOG_MODE || 'audit';
  if (!['audit', 'monitor'].includes(mode)) throw Error('watchdog_mode_invalid');
  const now = new Date().toISOString();
  const api = apiOverride || githubApi(env.GH_TOKEN);
  const receipt = { schemaVersion: 1, mode, executedAt: now, ...localTime(now), merchantContacted: false, productionRecordsModified: false, notificationDelivered: false, ownerReceived: false, merchantStop: MERCHANT_STOP, sites: {} };
  let timing = { checkpoint: env.WATCHDOG_CHECKPOINT || 'manual-diagnostic', dateKey: env.WATCHDOG_DATE || localTime(now).dateKey };
  if (env.GITHUB_EVENT_NAME === 'schedule') {
    const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    const self = await api(`repos/${SUPERVISOR}/actions/runs/${env.GITHUB_RUN_ID}`);
    if (String(self.id) !== env.GITHUB_RUN_ID || self.repository?.full_name !== SUPERVISOR || self.head_sha !== env.GITHUB_SHA || self.path !== '.github/workflows/github-watchdog.yml') throw Error('watchdog_self_run_identity_mismatch');
    timing = checkpointTiming({ schedule: event.schedule, runCreatedAt: self.created_at, executionAt: now });
  }
  validDateKey(timing.dateKey); receipt.timing = timing;
  if (mode === 'monitor' && (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== SUPERVISOR || env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_ACTOR !== OWNER || env.WATCHDOG_ENABLED !== 'true')) throw Error('owner_main_enable_gate_required');
  const store = storeOverride || new GitHubStateStore(api);
  let errors = 0;
  // Separate independent site incidents; failure in one cannot cancel the other.
  for (const profile of Object.keys(SITES)) {
    try {
      const observation = await collect({ api, profile, dateKey: timing.dateKey, now });
      const result = classifySite({ ...observation, checkpoint: timing.checkpoint, now });
      receipt.sites[profile] = { result, source: observation.source || null, preflight: observation.preflight, stageDiagnostics: observation.stageDiagnostics };
      if (mode === 'audit') continue;
      const state = await store.read(profile);
      let transition = incidentTransition(state, { profile, dateKey: timing.dateKey, result, source: observation.source, now, checkpoint: timing.checkpoint });
      const persistence = await store.write(profile, transition.state);
      receipt.sites[profile].persistence = persistence;
      const plan = recoveryPlan({ profile, incident: transition.incident, source: observation.source, currentRecord: observation.publicRecord, acceptedReceipt: observation.acceptedReceipt, publisherActive: observation.publisherActive, publisherInventoryComplete: observation.publisherInventoryComplete === true });
      receipt.sites[profile].recoveryPlan = plan;
      // Optional existing owner credential, never a new service or automatic
      // merchant observation. API refusal remains durably one-shot.
      if (plan.allowed && env.WATCHDOG_RECOVERY_ENABLED === 'true' && env.WATCHDOG_OWNER_TOKEN) {
        transition.state = await requestOneShotRecovery({ store, state: transition.state, key: transition.key, plan, api: githubApi(env.WATCHDOG_OWNER_TOKEN), now, runId: env.GITHUB_RUN_ID, reserve: reserveRecovery });
        transition.incident = transition.state.incidents[transition.key];
      }
      if (transition.notify && env.WATCHDOG_NOTIFICATIONS_ENABLED === 'true') {
        const diagnosticUrl = `https://github.com/${SUPERVISOR}/actions/runs/${env.GITHUB_RUN_ID}`;
        const notification = await notifyIssue({ api, store, state: transition.state, fingerprint: transition.fingerprint, now, title: `${SITES[profile].code}: ${timing.dateKey} ${result.stage} ${result.condition}`, body: notificationBody({ profile, dateKey: timing.dateKey, result, incident: transition.incident, checkpoint: timing.checkpoint, now, diagnosticUrl }) });
        receipt.sites[profile].notification = { status: notification.status, ownerReceived: false };
      }
    } catch (error) {
      errors++;
      receipt.sites[profile] = { result: { stage: 'authentication-or-storage', condition: 'BLOCKED', healthy: false, reason: /^[a-zA-Z0-9_:.-]+$/.test(error.message) ? error.message : 'safe_diagnostic_unavailable_raw_error_withheld' }, remainingBlocker: 'No recovery or notification is authorized without authenticated collection and durable reservation.' };
      if (mode === 'monitor') {
        try {
          const previous = await store.read(profile);
          const transition = incidentTransition(previous, { profile, dateKey: timing.dateKey, result: receipt.sites[profile].result, source: null, now, checkpoint: timing.checkpoint });
          receipt.sites[profile].persistence = await store.write(profile, transition.state);
          if (transition.notify && env.WATCHDOG_NOTIFICATIONS_ENABLED === 'true') {
            const diagnosticUrl = `https://github.com/${SUPERVISOR}/actions/runs/${env.GITHUB_RUN_ID}`;
            const notification = await notifyIssue({ api, store, state: transition.state, fingerprint: transition.fingerprint, now, title: `${SITES[profile].code}: watchdog collection blocked`, body: notificationBody({ profile, dateKey: timing.dateKey, result: receipt.sites[profile].result, incident: transition.incident, checkpoint: timing.checkpoint, now, diagnosticUrl }) });
            receipt.sites[profile].notification = { status: notification.status, ownerReceived: false };
          }
        } catch {
          receipt.sites[profile].notification = { status: 'durable_private_state_or_notification_permission_blocked', ownerReceived: false };
        }
      }
    }
  }
  receipt.status = errors ? 'diagnostic_completed_with_blockers' : 'diagnostic_completed_not_checkout_acceptance';
  const output = env.WATCHDOG_OUTPUT || 'private-results/watchdog/receipt.json';
  fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify({ status: receipt.status, mode, output, merchantContacted: false, productionRecordsModified: false, ownerReceived: false }));
  return { receipt, exitCode: errors ? 1 : 0 };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const result = await watchdogMain(); process.exitCode = result.exitCode; }
  catch { console.error('watchdog_configuration_or_authorization_blocked'); process.exitCode = 1; }
}
