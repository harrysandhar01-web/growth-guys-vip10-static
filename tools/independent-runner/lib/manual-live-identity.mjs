import fs from 'node:fs';
import path from 'node:path';
import { SITE_DESTINATIONS } from './checkout-capture-package.mjs';
import { vancouverDateKey } from './supervisor-window.mjs';
import { githubApi } from './github-watchdog-storage.mjs';
import { checkoutExecutionConfig } from './checkout-execution-config.mjs';
import { merchantAccess } from './checkout-merchant-access.mjs';

export const MANUAL_WORKFLOW = '.github/workflows/automated-checkout-accept.yml';
const OWNER = 'harrysandhar01-web';
const natural = x => /^[1-9]\d*$/.test(String(x || '')) && Number.isSafeInteger(Number(x));
const demand = (ok, reason) => { if (!ok) throw Error('manual_live_invalid:' + reason); };
function originalJson(file) {
  const absolute = path.resolve(file || '');
  demand(fs.realpathSync(absolute) === absolute && fs.lstatSync(absolute).isFile() && fs.statSync(absolute).size <= 1000000, 'bounded_original_json_required');
  return JSON.parse(fs.readFileSync(absolute, 'utf8'));
}

/** Pure API/payload binding for tests; production callers always obtain fresh API data. */
export function assertManualLiveContext(env, run) {
  const profile = env.RUNNER_PROFILE, cfg = SITE_DESTINATIONS[profile];
  demand(cfg && (!env.SITE_PROFILE || env.SITE_PROFILE === profile) && env.GITHUB_ACTIONS === 'true'
    && env.GITHUB_REPOSITORY === cfg.repository && env.GITHUB_REF === 'refs/heads/main'
    && env.GITHUB_ACTOR === OWNER && (!env.GITHUB_TRIGGERING_ACTOR || env.GITHUB_TRIGGERING_ACTOR === OWNER)
    && env.GITHUB_WORKFLOW_REF === `${cfg.repository}/${MANUAL_WORKFLOW}@refs/heads/main`
    && natural(env.GITHUB_RUN_ID) && natural(env.GITHUB_RUN_ATTEMPT) && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA || ''), 'authenticated_owner_same_site_main_required');
  demand(env.GITHUB_EVENT_NAME === 'workflow_dispatch' && !env.SCHEDULED_AT, 'manual_event_not_schedule_required');
  demand(env.GITHUB_EVENT_PATH, 'original_dispatch_payload_required');
  const event = originalJson(env.GITHUB_EVENT_PATH);
  demand(event.inputs?.mode === 'live' && !Object.hasOwn(event, 'schedule')
    && (!event.repository || event.repository.full_name === cfg.repository), 'exact_live_dispatch_payload_required');
  demand(String(run?.id) === env.GITHUB_RUN_ID && Number(run.run_attempt) === Number(env.GITHUB_RUN_ATTEMPT)
    && run.repository?.full_name === cfg.repository && run.head_repository?.full_name === cfg.repository
    && run.head_sha === env.GITHUB_SHA && run.actor?.login === OWNER && run.triggering_actor?.login === OWNER
    && run.head_branch === 'main' && run.path === MANUAL_WORKFLOW && run.event === 'workflow_dispatch', 'fresh_exact_manual_run_required');
  const created = new Date(run.created_at);
  demand(typeof run.created_at === 'string' && Number.isFinite(created.getTime()), 'authenticated_run_created_at_required');
  // An immutable API-created date, not the clock of a retry and not a nominal 21:01 tick.
  const dateKey = vancouverDateKey(run.created_at);
  demand(!env.RUNNER_DATE || env.RUNNER_DATE === dateKey, 'original_manual_date_required');
  return { schemaVersion: 1, profile, repository: cfg.repository, workflow: MANUAL_WORKFLOW,
    eventName: 'workflow_dispatch', mode: 'live', runId: env.GITHUB_RUN_ID, sourceRevision: env.GITHUB_SHA,
    runCreatedAt: created.toISOString(), dateKey, scheduledAt: null,
    reservationRef: `refs/heads/automation-manual-live/${profile}/${dateKey}` };
}
export function manualLiveCurrentDecision(record, identity) {
  demand(record?.code === SITE_DESTINATIONS[identity.profile]?.code
    && typeof record.observed_at === 'string' && Number.isFinite(Date.parse(record.observed_at)), 'authoritative_same_site_record_required');
  if (['Verified at Checkout', 'Verified at checkout', 'accepted'].includes(record.status) && vancouverDateKey(record.observed_at) >= identity.dateKey)
    return { shouldRun: false, reason: 'accepted_same_date_or_newer_no_repeat' };
  return { shouldRun: true, reason: 'authenticated_manual_live_original' };
}

export function assertManualLiveHost(env, profile, at = new Date()) {
  const access = merchantAccess(env, profile, 'https://growthguys.com', at);
  demand(access.authorized === true, 'actual_host_not_authorized_' + access.reason);
  return access;
}

async function checkManualCaptureClaims(api, root, identity) {
  const base = `${root}/git/ref/heads/automation-recovery/${identity.profile}/${identity.dateKey}`;
  for (const [claim, reason] of [
    ['missed-run-0', 'scheduled_date_already_reserved_no_manual_capture'],
    ['manual-publication', 'publication_already_reserved_no_manual_capture']
  ]) {
    try { await api(`${base}/${claim}`); }
    catch (error) { if (error.status === 404) continue; throw error; }
    demand(false, reason);
  }
}

// Only new browser work uses this guard. Restoring retained evidence stays independent.
export async function recheckManualCapture(identity, api) {
  const root = 'repos/' + identity.repository;
  const file = await api(root + '/contents/public/api/current-record.json?ref=main');
  demand(manualLiveCurrentDecision(decodeCurrentRecord(file), identity).shouldRun, 'accepted_since_admission_no_manual_capture');
  await checkManualCaptureClaims(api, root, identity);
}

function decodeCurrentRecord(file) {
  demand(file.encoding === 'base64' && typeof file.content === 'string' && Number.isSafeInteger(file.size) && file.size > 0 && file.size <= 1000000, 'bounded_authenticated_current_record_required');
  const bytes = Buffer.from(file.content, 'base64');
  demand(bytes.length === file.size && bytes.toString('base64') === file.content.replace(/[\r\n]/g, ''), 'current_record_encoding_mismatch');
  return JSON.parse(bytes);
}

/** No merchant/browser network, dispatch, payment, secrets or scheduled identity. */
export async function prepareManualLive(env = process.env, { apiOverride, clock = () => new Date().toISOString(), executionConfig } = {}) {
  demand(env.GITHUB_RUN_ATTEMPT === '1', 'full_manual_rerun_cannot_replace_original_timing');
  const api = apiOverride || githubApi(env.GH_TOKEN);
  const root = `repos/${env.GITHUB_REPOSITORY}`;
  const identity = assertManualLiveContext(env, await api(`${root}/actions/runs/${env.GITHUB_RUN_ID}`));
  const checkedAt = new Date(clock()).toISOString();
  demand(Date.parse(checkedAt) >= Date.parse(identity.runCreatedAt), 'execution_before_authenticated_creation');
  const readiness = executionConfig || checkoutExecutionConfig({ profile: identity.profile, at: checkedAt });
  demand(readiness.profile === identity.profile && readiness.accessReady === true, 'merchant_approval_and_declared_ready_host_required');
  const file = await api(`${root}/contents/public/api/current-record.json?ref=${identity.sourceRevision}`);
  const decision = manualLiveCurrentDecision(decodeCurrentRecord(file), identity);
  if (decision.shouldRun) {
    // One manual admission per site/date. A previous or uncertain reservation is
    // never reused by another run, even at the same code revision.
    let exists = true;
    try { await api(`${root}/git/ref/${identity.reservationRef.slice(5)}`); }
    catch (error) { if (error.status !== 404) throw error; exists = false; }
    demand(!exists, 'manual_date_already_reserved_no_new_capture');
    await checkManualCaptureClaims(api, root, identity);
    const ref = await api(`${root}/git/refs`, { method: 'POST', body: { ref: identity.reservationRef, sha: identity.sourceRevision } });
    demand(ref?.ref === identity.reservationRef && ref.object?.sha === identity.sourceRevision, 'atomic_manual_reservation_unconfirmed_no_capture');
  }
  const receipt = { ...identity, ...decision, checkedAt, originalAttempt: '1',
    merchantContacted: false, acceptancePerformed: false, publicationPerformed: false };
  const output = env.MANUAL_LIVE_RECEIPT || 'private-results/manual-live-identity.json';
  fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `should_run=${receipt.shouldRun}\ndate_key=${identity.dateKey}\nscheduled_at=\nrecovery_ref=\n`);
  return receipt;
}

/** Reauthenticate the exact original timing artifact and ref before restore/stages. */
export async function verifyManualLiveGuard(env = process.env, { apiOverride } = {}) {
  const api = apiOverride || githubApi(env.GH_TOKEN);
  const root = `repos/${env.GITHUB_REPOSITORY}`;
  const identity = assertManualLiveContext(env, await api(`${root}/actions/runs/${env.GITHUB_RUN_ID}`));
  demand(env.RUNNER_DATE === identity.dateKey, 'explicit_original_manual_date_required');
  const receipt = originalJson(env.MANUAL_LIVE_RECEIPT || 'private-results/manual-live-identity.json');
  for (const [key, value] of Object.entries(identity)) demand(receipt[key] === value, 'original_manual_receipt_identity_mismatch_' + key);
  demand(receipt.shouldRun === true && receipt.originalAttempt === '1' && receipt.merchantContacted === false
    && receipt.acceptancePerformed === false && receipt.publicationPerformed === false
    && Number.isFinite(Date.parse(receipt.checkedAt)) && Date.parse(receipt.checkedAt) >= Date.parse(identity.runCreatedAt)
    && Date.parse(receipt.checkedAt) <= Date.now(), 'original_manual_admission_required');
  const ref = await api(`${root}/git/ref/${identity.reservationRef.slice(5)}`);
  demand(ref?.ref === identity.reservationRef && ref.object?.sha === identity.sourceRevision, 'durable_original_manual_reservation_required');
  return identity;
}
