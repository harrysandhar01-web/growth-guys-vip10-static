import { execFileSync } from 'node:child_process';
import { STATE_BRANCH, SUPERVISOR, notificationDue } from './github-watchdog.mjs';
export class SafeApiError extends Error { constructor(status, operation) { super(`github_API_${status || 'unavailable'}_${operation}`); this.status = status; } }
export function githubApi(token, { execute = execFileSync } = {}) {
  if (!token) throw Error('github_token_missing');
  return async (endpoint, { method = 'GET', body, raw = false } = {}) => {
    const receiptRead = method === 'GET' && body === undefined && !raw && (endpoint === 'user' || /^notifications\?all=true&per_page=100&page=\d+$/.test(endpoint));
    if (!receiptRead && !/^repos\/harrysandhar01-web\/[a-zA-Z0-9._-]+(?:\/|$)/.test(endpoint)) throw Error('API_endpoint_not_owner_scoped');
    const args = ['api', endpoint, '--method', method];
    if (body !== undefined) args.push('--input', '-');
    let attempts = 0;
    while (true) {
      attempts++;
      try {
        const value = execute('gh', args, { env: { ...process.env, GH_TOKEN: token }, input: body === undefined ? undefined : JSON.stringify(body), encoding: raw ? undefined : 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60000, maxBuffer: (raw ? 40 : 12) * 1024 * 1024 });
        return raw ? value : value.trim() ? JSON.parse(value) : null;
      } catch (error) {
        const status = Number(/HTTP (\d{3})/.exec(String(error.stderr || ''))?.[1]) || null;
        if (method === 'GET' && attempts < 3 && [429, 502, 503, 504].includes(status)) { await new Promise(resolve => setTimeout(resolve, attempts * 1000)); continue; }
        // Never log raw CLI errors, headers, tokens, merchant data or bodies.
        throw new SafeApiError(status, method);
      }
    }
  };
}
export class GitHubStateStore {
  constructor(api) { this.api = api; this.metadata = new Map(); }
  async requirePrivate() {
    const repo = await this.api(`repos/${SUPERVISOR}`);
    if (repo.full_name !== SUPERVISOR || repo.private !== true) throw Error('private_owner_supervisor_required');
  }
  async read(profile) {
    if (!['vip10', 'growth10'].includes(profile)) throw Error('state_profile_invalid');
    await this.requirePrivate();
    try {
      const file = await this.api(`repos/${SUPERVISOR}/contents/incidents/${profile}.json?ref=${STATE_BRANCH}`);
      if (!file.sha || file.encoding !== 'base64' || file.size > 2 * 1024 * 1024) throw Error('state_file_invalid');
      this.metadata.set(profile, { sha: file.sha });
      const state = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
      if (state.schemaVersion !== 1 || state.profile !== profile) throw Error('state_identity_mismatch');
      return state;
    } catch (error) {
      if (error.status !== 404) throw error;
      // A missing file is empty only if the dedicated retained branch exists.
      await this.api(`repos/${SUPERVISOR}/git/ref/heads/${STATE_BRANCH}`);
      this.metadata.set(profile, { sha: null }); return null;
    }
  }
  async write(profile, state) {
    const metadata = this.metadata.get(profile);
    if (!metadata || state.profile !== profile || state.schemaVersion !== 1) throw Error('durable_state_read_before_CAS_write_required');
    const content = Buffer.from(JSON.stringify(state, null, 2) + '\n').toString('base64');
    const body = { message: `Watchdog durable ${profile} incident transition`, branch: STATE_BRANCH, content };
    if (metadata.sha) body.sha = metadata.sha;
    const receipt = await this.api(`repos/${SUPERVISOR}/contents/incidents/${profile}.json`, { method: 'PUT', body });
    if (!receipt.content?.sha || !receipt.commit?.sha) throw Error('durable_state_commit_receipt_missing');
    this.metadata.set(profile, { sha: receipt.content.sha }); return { stateCommitSha: receipt.commit.sha, blobSha: receipt.content.sha };
  }
}
export async function requestOneShotRecovery({ store, state, key, plan, api, now, runId, reserve }) {
  const reserved = reserve(state, key, plan, now, runId);
  // Essential durable write must succeed BEFORE a potentially ambiguous POST.
  await store.write(reserved.profile, reserved);
  try {
    await api(`repos/${plan.repository}/actions/workflows/${plan.workflow}/dispatches`, { method: 'POST', body: { ref: 'main', inputs: { source_run_id: String(plan.sourceRunId) } } });
    reserved.incidents[key].recovery.status = 'requested_not_confirmed';
    reserved.incidents[key].recovery.requestedAt = now;
  } catch (error) {
    reserved.incidents[key].recovery.status = 'failed_or_uncertain_no_retry';
    reserved.incidents[key].recovery.result = error.message;
  }
  await store.write(reserved.profile, reserved); return reserved;
}
export async function notifyIssue({ api, store, state, fingerprint, body, title, now }) {
  const next = structuredClone(state);
  let entry = next.notifications.find(item => item.fingerprint === fingerprint);
  const marker = `<!-- watchdog-notification:${fingerprint} -->`;
  if (entry && ['reserved', 'failed_or_uncertain_no_duplicate'].includes(entry.status)) {
    // A crash after POST can leave only the durable reservation. Read back an
    // exact marker; never replay an ambiguous create to obtain its acknowledgement.
    for (let page = 1; page <= 3; page++) {
      const rows = await api(`repos/${SUPERVISOR}/issues?state=all&per_page=100&page=${page}`);
      if (!Array.isArray(rows) || rows.length > 100) throw Error('notification_reconciliation_inventory_invalid');
      const matches = rows.filter(issue => !issue.pull_request && issue.body?.includes(marker) && Number.isSafeInteger(issue.number) && issue.html_url === `https://github.com/${SUPERVISOR}/issues/${issue.number}`);
      if (matches.length > 1) throw Error('notification_reconciliation_identity_ambiguous');
      if (matches.length === 1) {
        entry.status = 'API_accepted_owner_receipt_unconfirmed'; entry.issueNumber = matches[0].number; entry.issueUrl = matches[0].html_url; entry.reconciledAt = now;
        await store.write(next.profile, next);
        return { state: next, status: entry.status, reconciled: true };
      }
      if (rows.length < 100) break;
    }
    entry.lastReconciledAt = now;
    await store.write(next.profile, next);
    return { state: next, status: 'uncertain_no_duplicate_receipt_unconfirmed' };
  }
  if (entry && !notificationDue(entry, now)) return { state, status: 'deduplicated' };
  if (!entry) {
    if (typeof title !== 'string' || typeof body !== 'string') throw Error('notification_content_required');
    entry = { fingerprint, title, body, status: 'reserved', attempts: 0, ownerReceived: false };
    next.notifications.push(entry);
  }
  entry.status = 'reserved'; entry.attemptedAt = now; entry.attempts = (entry.attempts || 0) + 1;
  await store.write(next.profile, next);
  try {
    const issue = await api(`repos/${SUPERVISOR}/issues`, { method: 'POST', body: { title: entry.title || title, body: `${entry.body || body}\n\n${marker}` } });
    if (!Number.isSafeInteger(issue?.number) || issue.number < 1 || issue.html_url !== `https://github.com/${SUPERVISOR}/issues/${issue.number}`) throw Error('notification_API_receipt_invalid');
    entry.status = 'API_accepted_owner_receipt_unconfirmed'; entry.issueNumber = issue.number; entry.issueUrl = issue.html_url;
    delete entry.nextAttemptAt; delete entry.error;
  } catch (error) {
    entry.status = error.status === 429 ? 'temporary_refusal_not_delivered' : 'failed_or_uncertain_no_duplicate';
    entry.error = error instanceof SafeApiError ? error.message : 'notification_API_receipt_invalid';
    if (error.status === 429) entry.nextAttemptAt = new Date(Date.parse(now) + 10 * 60000).toISOString();
  }
  await store.write(next.profile, next);
  return { state: next, status: entry.status };
}
