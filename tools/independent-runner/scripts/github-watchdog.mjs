import { businessDate } from '../lib/supervisor-window.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWNER, SUPERVISOR, SITES, localTime, validDateKey, checkpointTiming, classifySite, incidentTransition, recoveryPlan, retainRecoveryExecutions, notificationBody, MERCHANT_STOP } from '../lib/github-watchdog.mjs';
import { githubApi, GitHubStateStore, notifyIssue } from '../lib/github-watchdog-storage.mjs';
import { collectSite } from '../lib/github-watchdog-collector.mjs';
import { notificationEvidence } from '../lib/github-notification-receipt.mjs';
import { collectRecoveryOutcomes } from '../lib/github-stage-recovery.mjs';
const safeReason = error => /^[a-zA-Z0-9_:.-]+$/.test(error.message) ? error.message : 'safe_diagnostic_unavailable_raw_error_withheld';
function writeReceipt(env, receipt, exitCode) {
  const output = env.WATCHDOG_OUTPUT || 'private-results/watchdog/receipt.json';
  fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify({ status: receipt.status, mode: receipt.mode, output, merchantContacted: false, productionRecordsModified: false, ownerReceived: false }));
  return { receipt, exitCode };
}
export async function watchdogMain(env = process.env, { collect = collectSite, collectOutcomes = collectRecoveryOutcomes, apiOverride, storeOverride, clock = () => new Date().toISOString() } = {}) {
  const mode = env.WATCHDOG_MODE || 'audit';
  if (!['audit', 'monitor'].includes(mode)) throw Error('watchdog_mode_invalid');
  const now = clock();
  const api = apiOverride || githubApi(env.GH_TOKEN);
  const receipt = { schemaVersion: 1, mode, executedAt: now, ...localTime(now), merchantContacted: false, productionRecordsModified: false, notificationDelivered: false, ownerReceived: false, merchantStop: MERCHANT_STOP, sites: {} };
  let timing = { checkpoint: env.WATCHDOG_CHECKPOINT || 'manual-diagnostic', dateKey: env.WATCHDOG_DATE || businessDate(now) };
  if (env.GITHUB_EVENT_NAME === 'schedule') {
    const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    const self = await api(`repos/${SUPERVISOR}/actions/runs/${env.GITHUB_RUN_ID}`);
    if (String(self.id) !== env.GITHUB_RUN_ID || self.repository?.full_name !== SUPERVISOR || self.head_repository?.full_name !== SUPERVISOR || self.head_sha !== env.GITHUB_SHA || self.head_branch !== 'main' || self.actor?.login !== OWNER || self.triggering_actor?.login !== OWNER || self.event !== 'schedule' || self.path !== '.github/workflows/github-watchdog.yml') throw Error('watchdog_self_run_identity_mismatch');
    timing = checkpointTiming({ schedule: event.schedule, runCreatedAt: self.created_at, executionAt: now });
  }
  validDateKey(timing.dateKey); receipt.timing = timing;
  if (mode === 'monitor' && (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== SUPERVISOR || env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_ACTOR !== OWNER || env.WATCHDOG_ENABLED !== 'true')) throw Error('owner_main_enable_gate_required');
  if (env.GITHUB_EVENT_NAME === 'schedule' && timing.shouldRun === false) {
    // The authenticated self-run GET above is the only permitted remote operation.
    // Never create/read state, collect either site, reconcile or send notifications.
    receipt.status = 'inactive_seasonal_schedule_candidate';
    receipt.timingOnly = true;
    return writeReceipt(env, receipt, 0);
  }
  const store = storeOverride || new GitHubStateStore(api);
  let errors = 0;
  // Separate independent site incidents; failure in one cannot cancel the other.
  for (const profile of Object.keys(SITES)) {
    let observation; let result;
    const site = receipt.sites[profile] = {};
    try {
      observation = await collect({ api, profile, dateKey: timing.dateKey, now, includeRecoveryExecutions: true });
      result = classifySite({ ...observation, checkpoint: timing.checkpoint, now });
      Object.assign(site, { result, source: observation.source || null, preflight: observation.preflight, stageDiagnostics: observation.stageDiagnostics, checkpointDiagnostics: observation.checkpointDiagnostics });
    } catch (error) {
      errors++;
      result = { stage: 'authentication-or-storage', condition: 'BLOCKED', healthy: false, reason: safeReason(error) };
      site.result = result;
      site.remainingBlocker = 'No recovery is authorized without authenticated collection and durable reservation.';
    }
    if (mode === 'audit') continue;
    let transition;
    try {
      const previous = await store.read(profile);
      let recoveryOutcomes = [];
      if (observation) {
        try { recoveryOutcomes = await collectOutcomes({ api, profile, dateKey: timing.dateKey, observation }); }
        catch (error) { site.recoveryOutcomeError = safeReason(error); }
      }
      transition = incidentTransition(previous, { profile, dateKey: timing.dateKey, result, source: observation?.source, now, checkpoint: timing.checkpoint, recoveryOutcomes });
      transition.state = retainRecoveryExecutions(transition.state, observation?.recoveryExecutions);
      transition.incident = transition.state.incidents[transition.key];
      site.persistence = await store.write(profile, transition.state);
      site.resolvedIncidentIds = transition.resolvedIncidentIds;
      site.recoveryPlan = recoveryPlan({ profile, incident: transition.incident, source: observation?.source, currentRecord: observation?.publicRecord, acceptedReceipt: observation?.acceptedReceipt, publisherActive: observation?.publisherActive, publisherInventoryComplete: observation?.publisherInventoryComplete === true, result });
      site.recoveryExecution = { owner: 'existing_site_acceptance_workflow', crossRepositoryDispatch: false, credentialDependency: 'site_built_in_GITHUB_TOKEN_only', status: result.healthy ? 'independent_authenticated_publication_readback_confirmed' : observation?.recoveryExecutions?.length ? 'authenticated_checkpoint_receipts_collected_not_execution_success' : 'site_checkpoint_execution_not_inferred_from_supervisor_audit', acknowledgements: observation?.recoveryExecutions || [], outcomes: recoveryOutcomes, confirmations: transition.resolvedIncidentIds.map(id => Object.values(transition.state.incidents).find(item => item.id === id)?.recoveryConfirmation).filter(Boolean), inventoryComplete: observation?.recoveryExecutionInventoryComplete === true };
      site.ownerAlert = transition.ownerAlert;
      site.notification = { status: transition.notify ? 'exhausted_specific_owner_action_ready' : 'routine_recovered_or_duplicate_internal_only', ownerReceived: false };
    } catch (error) {
      errors++;
      site.persistenceError = safeReason(error);
      site.notification = { status: 'durable_private_state_blocked_no_notification_side_effect', ownerReceived: false };
      continue;
    }
    if (env.WATCHDOG_NOTIFICATIONS_ENABLED !== 'true') continue;
    try {
      let state = transition.state;
      // Bounded reconciliation survives a lost issue POST acknowledgement. Only
      // ambiguous old entries are reconciled read-only. Legacy routine 429 alerts
      // are NOT retried. New owner-action retries remain gated by current exhaustion.
      const pending = state.notifications.filter(item => ['reserved', 'failed_or_uncertain_no_duplicate'].includes(item.status)).sort((a, b) => Date.parse(a.lastReconciledAt || a.attemptedAt || 0) - Date.parse(b.lastReconciledAt || b.attemptedAt || 0)).slice(0, 3);
      site.notificationMaintenance = [];
      for (const item of pending) {
        try {
          const notification = await notifyIssue({ api, store, state, fingerprint: item.fingerprint, title: item.title, body: item.body, now });
          state = notification.state;
          site.notificationMaintenance.push({ fingerprint: item.fingerprint, status: notification.status, ...notificationEvidence(state.notifications.find(entry => entry.fingerprint === item.fingerprint)) });
        } catch (error) {
          errors++;
          site.notificationMaintenance.push({ fingerprint: item.fingerprint, status: 'acknowledgement_maintenance_blocked', reason: safeReason(error), ownerReceived: false });
          // A failed acknowledgement read must not suppress a genuine owner action. Read
          // latest CAS state first if any reservation/result write was ambiguous.
          state = await store.read(profile);
          if (!state) throw Error('durable_notification_state_unavailable');
        }
      }
      if (transition.notify) {
        const diagnosticUrl = `https://github.com/${SUPERVISOR}/actions/runs/${env.GITHUB_RUN_ID}`;
        const notification = await notifyIssue({ api, store, state, fingerprint: transition.fingerprint, now, title: `${SITES[profile].code}: merchant authorization required after safe recovery exhausted`, body: notificationBody({ profile, dateKey: timing.dateKey, result, incident: transition.incident, checkpoint: timing.checkpoint, now, diagnosticUrl, ownerAction: transition.ownerAlert.action }) });
        site.notification = { status: notification.status, ...notificationEvidence(notification.state.notifications.find(item => item.fingerprint === transition.fingerprint)) };
      }
    } catch (error) {
      errors++;
      // Notification failure must not replace evidence/incident state with a
      // fictitious collection failure or create a second notification attempt.
      site.notification = { status: 'private_notification_blocked', reason: safeReason(error), ownerReceived: false };
    }
  }
  receipt.status = errors ? 'diagnostic_completed_with_blockers' : 'diagnostic_completed_not_checkout_acceptance';
  return writeReceipt(env, receipt, errors ? 1 : 0);
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { const result = await watchdogMain(); process.exitCode = result.exitCode; }
  catch { console.error('watchdog_configuration_or_authorization_blocked'); process.exitCode = 1; }
}
