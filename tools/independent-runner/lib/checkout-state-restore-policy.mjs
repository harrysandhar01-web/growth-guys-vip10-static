const WORKFLOWS = ['.github/workflows/independent-checkout-runner.yml', '.github/workflows/automated-checkout-accept.yml'];
const integer = value => /^[1-9]\d*$/.test(String(value || '')) && Number.isSafeInteger(Number(value));

export function stateArtifactIdentity(artifact, profile) {
  if (!['vip10','growth10'].includes(profile)) return null;
  const match = new RegExp(`^checkout-state-${profile}-([1-9]\\d*)(?:-attempt-([1-9]\\d*))?$`).exec(artifact?.name || '');
  if (!match || !integer(artifact.id) || artifact.expired !== false || String(artifact.workflow_run?.id) !== match[1]) return null;
  const attempt = match[2] ? Number(match[2]) : 1;
  if (!Number.isSafeInteger(attempt) || (match[2] && attempt < 2)) return null;
  return { runId: match[1], attempt };
}

/** A previous attempt has ended before a GitHub rerun starts, even though the run is in_progress again. */
export function stateRestoreSource(artifact, run, env) {
  const identity = stateArtifactIdentity(artifact, env.RUNNER_PROFILE);
  const repo = env.GITHUB_REPOSITORY;
  if (!identity || String(run?.id) !== identity.runId || run.repository?.full_name !== repo || run.head_repository?.full_name !== repo
    || run.actor?.login !== 'harrysandhar01-web' || run.triggering_actor?.login !== 'harrysandhar01-web'
    || !/^[a-f0-9]{40}$/.test(run.head_sha || '') || artifact.workflow_run?.head_sha !== run.head_sha
    || run.head_branch !== 'main' || !WORKFLOWS.includes(run.path)) return { allowed:false, reason:'state_source_identity_unconfirmed' };
  if (identity.runId !== env.GITHUB_RUN_ID) {
    return run.status === 'completed' ? { allowed:true, kind:'completed_other_run', sourceAttempt:identity.attempt }
      : { allowed:false, reason:'state_source_other_run_not_completed' };
  }
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REF !== 'refs/heads/main' || !integer(env.GITHUB_RUN_ATTEMPT)
    || Number(env.GITHUB_RUN_ATTEMPT) <= 1 || !integer(run.run_attempt) || Number(run.run_attempt) !== Number(env.GITHUB_RUN_ATTEMPT)
    || identity.attempt >= Number(env.GITHUB_RUN_ATTEMPT) || run.head_sha !== env.GITHUB_SHA
    || env.GITHUB_WORKFLOW_REF !== `${repo}/${run.path}@refs/heads/main`) return { allowed:false, reason:'state_source_prior_attempt_unconfirmed' };
  return { allowed:true, kind:'authenticated_same_run_prior_attempt', sourceAttempt:identity.attempt, currentAttempt:Number(env.GITHUB_RUN_ATTEMPT) };
}
