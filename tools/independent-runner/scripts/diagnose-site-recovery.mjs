import { businessDate } from '../lib/supervisor-window.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITES, OWNER, localTime, MERCHANT_STOP, classifySite } from '../lib/github-watchdog.mjs';
import { githubApi } from '../lib/github-watchdog-storage.mjs';
import { collectSite } from '../lib/github-watchdog-collector.mjs';

// Existing-engine, owner-requested diagnostic only. Never invoke recoveryMain,
// reserve a real recovery budget, contact the merchant or publish a record.
export async function diagnoseSiteRecovery(env = process.env, { apiOverride, collect = collectSite, clock = () => new Date().toISOString() } = {}) {
  const profile = env.RUNNER_PROFILE;
  if (!SITES[profile] || env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== SITES[profile].repository || env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_ACTOR !== OWNER || !/^\d+$/.test(env.GITHUB_RUN_ID || '') || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '')) throw Error('owner_same_site_main_diagnostic_required');
  const rawApi = apiOverride || githubApi(env.GH_TOKEN);
  const root = `repos/${env.GITHUB_REPOSITORY}`;
  const api = (endpoint, options) => {
    if (!endpoint.startsWith(root + '/')) throw Error('cross_repository_diagnostic_forbidden');
    return rawApi(endpoint, options);
  };
  const self = await api(`${root}/actions/runs/${env.GITHUB_RUN_ID}`);
  if (String(self.id) !== env.GITHUB_RUN_ID || self.repository?.full_name !== env.GITHUB_REPOSITORY || self.head_repository?.full_name !== env.GITHUB_REPOSITORY || self.head_sha !== env.GITHUB_SHA || self.actor?.login !== OWNER || self.triggering_actor?.login !== OWNER || self.head_branch !== 'main' || self.path !== '.github/workflows/automated-checkout-accept.yml' || self.event !== 'workflow_dispatch') throw Error('authenticated_existing_engine_diagnostic_required');
  const event = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  if (event.inputs?.mode !== 'recovery-diagnostic') throw Error('explicit_recovery_diagnostic_required');
  const now = clock();
  const receipt = { schemaVersion: 1, profile, runId: env.GITHUB_RUN_ID, sourceRevision: env.GITHUB_SHA, observedAt: now, merchantContacted: false, productionRecordsModified: false, publicationRequested: false, ownerReceived: false, productionAcceptance: false, credential: 'built_in_own_repository_GITHUB_TOKEN', checks: {} };
  // An isolated diagnostic ref proves Contents-write/CAS without consuming any
  // real incident or missed-run reservation. Keep it as durable audit evidence.
  const name = `heads/automation-diagnostics/${profile}/${env.GITHUB_RUN_ID}`;
  try {
    const created = await api(`${root}/git/refs`, { method: 'POST', body: { ref: `refs/${name}`, sha: env.GITHUB_SHA } });
    if (created.ref !== `refs/${name}` || created.object?.sha !== env.GITHUB_SHA) throw Error('diagnostic_ref_receipt_mismatch');
    const retained = await api(`${root}/git/ref/${name}`);
    if (retained.ref !== created.ref || retained.object?.sha !== env.GITHUB_SHA) throw Error('diagnostic_ref_readback_mismatch');
    receipt.checks.contentsWrite = { status: 'real_atomic_ref_created_and_read_back', ref: created.ref, sha: retained.object.sha };
    try {
      await api(`${root}/git/refs`, { method: 'POST', body: { ref: `refs/${name}`, sha: env.GITHUB_SHA } });
      receipt.checks.duplicateReservation = { status: 'unexpected_duplicate_accepted' };
    } catch (error) {
      receipt.checks.duplicateReservation = { status: error.status === 422 ? 'real_duplicate_rejected' : 'unconfirmed', httpStatus: error.status || null };
    }
  } catch (error) { receipt.checks.contentsWrite = { status: 'blocked', httpStatus: error.status || null }; }
  try {
    const observation = await collect({ api, profile, dateKey: businessDate(now), now, excludeRunId: env.GITHUB_RUN_ID });
    receipt.checks.inventory = { status: 'real_authenticated_inventory_collected', result: classifySite({ ...observation, checkpoint: 'readiness', now }), captureInventoryComplete: observation.captureInventoryComplete === true, publisherInventoryComplete: observation.publisherInventoryComplete === true, publicReference: observation.publicRecord?.record_reference || null, observedAt: observation.publicRecord?.observed_at || null };
  } catch (error) { receipt.checks.inventory = { status: 'blocked', httpStatus: error.status || null }; }
  // One safe existing-engine preflight proves Actions-write; it is not a
  // merchant run, acceptance, publication, missed-run recovery or delivery.
  try {
    await api(`${root}/actions/workflows/automated-checkout-accept.yml/dispatches`, { method: 'POST', body: { ref: 'main', inputs: { mode: 'preflight' } } });
    receipt.checks.actionsWrite = { status: 'real_safe_preflight_dispatch_API_accepted_execution_unconfirmed' };
  } catch (error) { receipt.checks.actionsWrite = { status: 'blocked_or_uncertain_no_retry', httpStatus: error.status || null }; }
  receipt.merchantSecurityStop = MERCHANT_STOP;
  const output = env.RECOVERY_RECEIPT || 'private-results/site-recovery.json';
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n');
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, 'should_run=false\n');
  return receipt;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await diagnoseSiteRecovery())); }
  catch (error) { console.error(/^[a-zA-Z0-9_:.-]+$/.test(error.message) ? error.message : 'site_diagnostic_blocked_raw_details_withheld'); process.exitCode = 1; }
}
