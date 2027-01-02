import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { SITES } from '../lib/github-watchdog.mjs';
import { assertRecoveryContext } from '../lib/github-site-recovery.mjs';
import { githubApi } from '../lib/github-watchdog-storage.mjs';
import { inventory, archiveFiles } from '../lib/github-watchdog-collector.mjs';
import { stateArtifactIdentity, stateRestoreSource } from '../lib/checkout-state-restore-policy.mjs';
import { bindRecoveryState } from '../lib/github-stage-recovery.mjs';
import { extractCompletedState } from '../lib/runner-state-artifact.mjs';
import { verifyManualLiveGuard } from '../lib/manual-live-identity.mjs';

// Unlike a repo-wide latest-artifact restore, a GitHub failed-job rerun must
// restore ONLY its original ended attempt. Missing state fails closed on reruns.
export async function restoreExactSiteRunnerState(env = process.env, { apiOverride } = {}) {
  const profile = env.RUNNER_PROFILE, site = SITES[profile];
  if (!site || env.GITHUB_REPOSITORY !== site.repository || !/^[1-9]\d*$/.test(env.GITHUB_RUN_ATTEMPT || '')) throw Error('same_site_natural_attempt_required');
  const api = apiOverride || githubApi(env.GH_TOKEN), root = `repos/${site.repository}`;
  const run = await api(`${root}/actions/runs/${env.GITHUB_RUN_ID}`);
  const manualIdentity = env.GITHUB_EVENT_NAME === 'workflow_dispatch' ? await verifyManualLiveGuard(env, { apiOverride: api }) : null;
  if (!manualIdentity) assertRecoveryContext(env, run);
  if (Number(run.run_attempt) !== Number(env.GITHUB_RUN_ATTEMPT)) throw Error('exact_current_run_attempt_required');
  const output = path.resolve(env.RUNNER_STATE_DIR || 'private-state');
  if (fs.existsSync(output) && (!fs.lstatSync(output).isDirectory() || fs.realpathSync(output) !== output || fs.readdirSync(output).length)) throw Error('empty_exact_state_destination_required');
  if (Number(env.GITHUB_RUN_ATTEMPT) === 1) {
    fs.mkdirSync(output, { recursive: true, mode: 0o700 });
    return { status: 'initial_site_engine_no_other_source_state_imported', merchantContacted: false, handoffOnly: false, profile, dateKey: env.RUNNER_DATE };
  }
  const list = await inventory(api, `${root}/actions/runs/${env.GITHUB_RUN_ID}/artifacts`, 'artifacts');
  if (!list.complete) throw Error('complete_original_attempt_artifacts_required');
  const priorAttempt = Number(env.GITHUB_RUN_ATTEMPT) - 1;
  const matches = list.rows.filter(item => { const identity = stateArtifactIdentity(item, profile); return identity?.runId === env.GITHUB_RUN_ID && identity.attempt === priorAttempt; });
  if (matches.length !== 1 || stateRestoreSource(matches[0], run, env).allowed !== true) throw Error('unique_immediately_prior_original_state_required');
  const archive = await api(`${root}/actions/artifacts/${matches[0].id}/zip`, { raw: true });
  const source = { sourceAuthenticated: true, profile, repository: site.repository, runId: env.GITHUB_RUN_ID, sourceSha: env.GITHUB_SHA };
  const bound = bindRecoveryState({ profile, dateKey: env.RUNNER_DATE, source, run: { ...run, run_attempt: priorAttempt, sourceAuthenticated: true }, artifact: matches[0], files: archiveFiles(archive, { maxEntries: 3000 }), manualIdentity });
  // Terminal and interrupted capture ledgers are retained but never reset. The
  // runner makes its same-date accepted guard and terminal/budget checks again.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'exact-site-state-'));
  try {
    const zip = path.join(temp, 'original-state.zip'); fs.writeFileSync(zip, archive, { mode: 0o600 });
    fs.mkdirSync(output, { recursive: true, mode: 0o700 });
    const extraction = extractCompletedState(zip, output, true);
    return { status: 'exact_original_ended_attempt_restored', profile, dateKey: env.RUNNER_DATE, sourceRunId: env.GITHUB_RUN_ID, sourceSha: env.GITHUB_SHA, sourceAttempt: priorAttempt, artifactId: matches[0].id, ledgerSha256: bound.ledgerSha256, handoffOnly: bound.handoffBound === true && bound.terminal === false && bound.securityStop === false, merchantContacted: false, ...extraction };
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await restoreExactSiteRunnerState();
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `handoff_only=${result.handoffOnly === true}\n`);
    console.log(JSON.stringify(result));
  }
  catch { console.error('exact_original_attempt_restore_blocked'); process.exitCode = 1; }
}
