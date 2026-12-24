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
