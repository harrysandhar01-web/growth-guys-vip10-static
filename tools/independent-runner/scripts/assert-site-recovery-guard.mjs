import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITES } from '../lib/github-watchdog.mjs';
import { assertRecoveryContext } from '../lib/github-site-recovery.mjs';
import { githubApi } from '../lib/github-watchdog-storage.mjs';

// Run before restore/capture in the scheduled capture-and-accept lane. The ref
// cannot prove capture success; it binds authorization to this exact site/date/run.
export async function assertSiteRecoveryGuard(env = process.env, { apiOverride } = {}) {
  const api = apiOverride || githubApi(env.GH_TOKEN);
  const profile = env.RUNNER_PROFILE, site = SITES[profile];
  if (!site || env.GITHUB_REPOSITORY !== site.repository) throw Error('same_site_guard_required');
  const root = `repos/${site.repository}`;
  const self = await api(`${root}/actions/runs/${env.GITHUB_RUN_ID}`);
  assertRecoveryContext(env, self);
  const file = path.resolve(env.RECOVERY_RECEIPT || 'private-results/site-recovery.json');
  if (fs.realpathSync(file) !== file || !fs.lstatSync(file).isFile() || fs.statSync(file).size > 1000000) throw Error('bounded_original_checkpoint_receipt_required');
  const receipt = JSON.parse(fs.readFileSync(file));
  const expected = `refs/heads/automation-recovery/${profile}/${env.RUNNER_DATE}/missed-run-0`;
  if (receipt.schemaVersion !== 1 || receipt.profile !== profile || receipt.checkpointRunId !== env.GITHUB_RUN_ID || receipt.checkpointSourceSha !== env.GITHUB_SHA || receipt.timing?.dateKey !== env.RUNNER_DATE || receipt.shouldRun !== true || receipt.reservation?.allowed !== true || receipt.reservation?.ref !== expected || receipt.localExecution?.guard?.reservationRef !== expected || receipt.localExecution?.guard?.sourceSha !== env.GITHUB_SHA || receipt.localExecution?.guard?.dateKey !== env.RUNNER_DATE || receipt.localExecution?.guard?.profile !== profile) throw Error('checkpoint_run_date_SHA_reservation_guard_mismatch');
  const ref = await api(`${root}/git/ref/${expected.slice(5)}`);
  if (ref.ref !== expected || ref.object?.sha !== env.GITHUB_SHA) throw Error('durable_checkpoint_reservation_required');
  return { status: 'exact_site_checkpoint_reservation_verified_not_execution', profile, dateKey: env.RUNNER_DATE, runId: env.GITHUB_RUN_ID, sourceSha: env.GITHUB_SHA, merchantContacted: false };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(await assertSiteRecoveryGuard())); }
  catch { console.error('site_recovery_guard_blocked'); process.exitCode = 1; }
}
