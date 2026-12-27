import { SITES, OWNER, MERCHANT_STOP, validDateKey } from './github-watchdog.mjs';
import { PRIMARY_SCHEDULES, SEASONAL_CHECKPOINTS, vancouverLocalTime, vancouverScheduledAt, scheduledRunDecision, seasonalCheckpointTiming } from './supervisor-window.mjs';

// Git refs are atomic, durable reservations, not mutable evidence or public posts.
// Only profile/date/source IDs appear in their names; the object is an existing commit.
export async function reserveSiteRecovery({ api, profile, dateKey, kind, sourceRunId, sha }) {
  validDateKey(dateKey);
  if (!SITES[profile] || !['missed-run', 'publication', 'source', 'cancel'].includes(kind) || !/^\d+$/.test(String(sourceRunId)) || !/^[a-f0-9]{40}$/.test(sha || '') || (kind !== 'missed-run' && String(sourceRunId) === '0')) throw Error('recovery_reservation_identity_invalid');
  const root = `repos/${SITES[profile].repository}`;
  const name = `heads/automation-recovery/${profile}/${dateKey}/${kind}-${sourceRunId}`;
  try { await api(`${root}/git/ref/${name}`); return { allowed: false, status: 'already_reserved_no_retry' }; }
  catch (error) { if (error.status !== 404) throw error; }
  try {
    const receipt = await api(`${root}/git/refs`, { method: 'POST', body: { ref: `refs/${name}`, sha } });
    if (receipt?.ref !== `refs/${name}` || receipt?.object?.sha !== sha) throw Error('atomic_ref_receipt_unconfirmed_no_dispatch');
  }
  catch (error) { return { allowed: false, status: 'reservation_failed_or_uncertain_no_dispatch', reason: error.message }; }
  return { allowed: true, status: 'durably_reserved', ref: `refs/${name}` };
}

export function missedRunDecision({ profile, dateKey, schedule, now, runCreatedAt, runs, inventoryComplete, currentRecord, merchantStop = MERCHANT_STOP }) {
  validDateKey(dateKey);
  const deny = reason => ({ shouldRun: false, reason, dateKey, merchantContacted: false });
  if (!SITES[profile] || (!SEASONAL_CHECKPOINTS[schedule] && !PRIMARY_SCHEDULES.includes(schedule))) throw Error('recovery_checkpoint_required');
  vancouverLocalTime(now); // Invalid input must fail closed, not become an overdue run.
  const scheduledAt = vancouverScheduledAt(dateKey);
  // Existing callers provide an explicit business date; newer callers can also
  // provide authenticated created_at for delayed checkpoints. Never gate by
  // the local hour at execution, which may be across either midnight.
  const candidate = new Date(scheduledAt);
  const [minute, hour] = schedule.split(' ').map(Number);
  candidate.setUTCHours(hour, minute, 0, 0);
  // A checkpoint is due at its own authenticated cron minute, not at the
  // primary 21:01 tick. This prevents a future checkpoint from dispatching
  // the recovery engine early while preserving the existing business date.
  if (new Date(now) < candidate) return deny('not_due');
  if (['preflight', 'readiness'].includes(SEASONAL_CHECKPOINTS[schedule])) return deny('not_due');
  const timing = (PRIMARY_SCHEDULES.includes(schedule) ? scheduledRunDecision : seasonalCheckpointTiming)({ eventName: 'schedule', schedule, runCreatedAt: runCreatedAt ?? candidate.toISOString(), executionAt: runCreatedAt === undefined ? candidate.toISOString() : now });
  if (!timing.shouldRun) return deny('inactive_seasonal_schedule_candidate');
  if (timing.dateKey !== dateKey) return deny('nominal_business_date_mismatch');
  if (!inventoryComplete || !Array.isArray(runs)) return deny('complete_due_run_inventory_required');
  if (!currentRecord || currentRecord.code !== SITES[profile].code || !Number.isFinite(Date.parse(currentRecord.observed_at))) return deny('authoritative_same_site_current_record_required');
  if (['Verified at Checkout', 'Verified at checkout', 'accepted'].includes(currentRecord.status) && vancouverLocalTime(currentRecord.observed_at).dateKey === dateKey) return deny('accepted_same_date_no_repeat');
  if (['Verified at Checkout', 'Verified at checkout', 'accepted'].includes(currentRecord.status) && vancouverLocalTime(currentRecord.observed_at).dateKey > dateKey) return deny('newer_accepted_record_no_repeat');
  if (merchantStop?.cleared !== true) return deny('known_HTTP403_security_stop_no_retry');
  // Runs supplied here have been authenticated and exclude completed skipped checkpoint lanes.
  if (runs.length) return deny('due_run_exists_no_full_run_retry');
  return { shouldRun: true, reason: 'missing_primary_run_existing_engine_fallback', dateKey, scheduledAt, executionAt: new Date(now).toISOString(), precisionGuaranteed: false, merchantContacted: false };
}

export function assertRecoveryContext(env, self) {
  const profile = env.RUNNER_PROFILE;
  if (!SITES[profile] || env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== SITES[profile].repository || env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_ACTOR !== OWNER || !/^\d+$/.test(env.GITHUB_RUN_ID || '') || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '')) throw Error('owner_same_site_main_recovery_required');
  if (String(self.id) !== env.GITHUB_RUN_ID || self.repository?.full_name !== env.GITHUB_REPOSITORY || self.head_repository?.full_name !== env.GITHUB_REPOSITORY || self.head_sha !== env.GITHUB_SHA || self.actor?.login !== OWNER || self.triggering_actor?.login !== OWNER || self.head_branch !== 'main' || self.path !== '.github/workflows/automated-checkout-accept.yml' || self.event !== 'schedule') throw Error('authenticated_existing_engine_checkpoint_required');
  return profile;
}

export async function ownerLaneBlocker(api, profile, publicRecord, checkpointRunId) {
  const root = 'repos/' + SITES[profile].repository;
  try {
    const states = ['queued', 'in_progress', 'waiting', 'pending', 'requested'];
    // Owner manual publication also runs on pushes. Query every trigger in
    // the same five bounded reads, including scheduled and workflow_run jobs.
    const inventories = await Promise.all(states.map(status =>
      api(root + '/actions/runs?branch=main&per_page=100&status=' + status)));
    for (const list of inventories) {
      if (!Array.isArray(list?.workflow_runs) || list.workflow_runs.length !== list.total_count ||
          list.total_count > 100) return 'owner_jobs_unconfirmed';
      for (const run of list.workflow_runs) {
        // Only exclude the scheduled checkpoint already authenticated by assertRecoveryContext.
        if (checkpointRunId != null && String(run?.id) === String(checkpointRunId) &&
            run.event === 'schedule' && run.path === '.github/workflows/automated-checkout-accept.yml') continue;
        if (typeof run?.path !== 'string' || !run.path.startsWith('.github/workflows/')) return 'owner_jobs_unconfirmed';
        if (/^\.github\/workflows\/(?:owner-(?:checkout-accept|manual-publish(?:-exact)?|(?:attested-)?checkout-publish|publish-current-growth10)|automated-checkout-(?:accept|publish))\.yml$/.test(run.path)) {
          return 'owner_checkout_or_publication_pending';
        }
      }
    }
    const file = await api(root + '/contents/public/api/current-record.json?ref=main');
    if (file?.type !== 'file' || file.encoding !== 'base64') return 'owner_record_unconfirmed';
    const owner = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
    if (owner?.code !== SITES[profile].code || typeof owner.record_reference !== 'string' ||
        !owner.record_reference.trim() || typeof owner.status !== 'string' ||
        owner.status.toLowerCase() !== publicRecord.status.toLowerCase() ||
        !['code', 'record_reference', 'observed_at', 'published_at', 'evidence_url']
          .every(key => owner[key] === publicRecord[key])) return 'owner_public_record_disagreement';
    return null;
  } catch {
    return 'owner_lane_inventory_unavailable';
  }
}

// The nonpublishing owner workflow can finish before either public record advances.
// Only guard checkout recovery here. Existing evidence can still be published.
export async function checkoutReplayBlocker(api, profile, publicRecord, checkpointRunId, dateKey) {
  validDateKey(dateKey);
  const blocker = await ownerLaneBlocker(api, profile, publicRecord, checkpointRunId);
  if (blocker) return blocker;
  if (!['accepted', 'verified at checkout'].includes(publicRecord.status.trim().toLowerCase()))
    return 'unsettled_current_record_no_repeat';
  const site = SITES[profile];
  try {
    const file = await api('repos/' + site.repository + '/contents/operations/accepted-checkout.json?ref=main');
    if (file?.type !== 'file' || file.encoding !== 'base64') return 'owner_acceptance_unconfirmed';
    const record = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
    if (record.status !== 'authoritative_acceptance' || record.profile !== profile ||
        record.code !== site.code || typeof record.observed_at !== 'string' ||
        new Date(record.observed_at).toISOString() !== record.observed_at) return 'owner_acceptance_unconfirmed';
    return vancouverLocalTime(record.observed_at).dateKey >= dateKey ? 'owner_accepted_no_repeat' : null;
  } catch {
    return 'owner_acceptance_unconfirmed';
  }
}
