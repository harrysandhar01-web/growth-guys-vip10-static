import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ORIGINS = { VIP10: 'https://growthguysvip10.ca', GROWTH10: 'https://growthguysgrowth10.ca' };
const REPOS = { VIP10: 'harrysandhar01-web/growth-guys-vip10-static', GROWTH10: 'harrysandhar01-web/growth-guys-growth10-static' };
export function stateStore(config, env, api = (endpoint, method = 'GET', body) => {
  const args = ['api', endpoint, '--method', method];
  if (body) args.push('--input', '-');
  return JSON.parse(execFileSync('gh', args, { encoding: 'utf8', input: body ? JSON.stringify(body) : undefined, stdio: ['pipe', 'pipe', 'pipe'] }));
}) {
  if (REPOS[config.siteCode] !== env.GITHUB_REPOSITORY || env.GITHUB_ACTIONS !== 'true' || env.GITHUB_ACTOR !== 'harrysandhar01-web' || env.GITHUB_REF !== 'refs/heads/main' || !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '')) throw Error('indexnow_state_exact_owner_repository_required');
  const base = 'repos/' + env.GITHUB_REPOSITORY;
  const branch = 'indexnow-state/' + config.siteCode.toLowerCase();
  const endpoint = base + '/contents/operations/indexnow/state.json';
  let missingBranch = false, sha;
  try { api(base + '/git/ref/heads/' + branch); }
  catch (error) {
    if (!String(error.stderr || error.message).includes('404')) throw error;
    missingBranch = true;
  }
  let prior = {};
  if (!missingBranch) {
    const file = api(endpoint + '?ref=' + encodeURIComponent(branch));
    sha = file.sha;
    prior = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
  }
  return { prior, branch, persist: state => {
    if (missingBranch) api(base + '/git/refs', 'POST', { ref: 'refs/heads/' + branch, sha: env.GITHUB_SHA });
    const body = { message: 'Retain accepted IndexNow receipt state for ' + config.siteCode, branch, content: Buffer.from(JSON.stringify(state, null, 2) + '\n').toString('base64') };
    if (sha) body.sha = sha;
    const result = api(endpoint, 'PUT', body);
    return { branch, commit: result.commit.sha, fileSha: result.content.sha };
  } };
}
export function payload(config) {
  if (ORIGINS[config.siteCode] !== config.origin) throw Error('indexnow_exact_site_origin_required');
  if (!/^[a-f0-9]{32}$/.test(config.key)) throw Error('indexnow_valid_ownership_key_required');
  if (!Array.isArray(config.urlPaths) || !config.urlPaths.length || config.urlPaths.length > 10000) throw Error('indexnow_bounded_public_urls_required');
  const urlList = [...new Set(config.urlPaths.map(p => {
    if (typeof p !== 'string' || !/^\/(?:[a-z0-9-]+\/)*$/.test(p) || /^\/(?:api|evidence|owner-records|_next)(?:\/|$)/.test(p)) throw Error('indexnow_public_canonical_route_required');
    return config.origin + p;
  }))];
  return { host: new URL(config.origin).hostname, key: config.key, keyLocation: config.origin + '/' + config.key + '.txt', urlList };
}
export function contentFingerprint(html) {
  // A timestamp or dated record-link change alone must not trigger a submission.
  return createHash('sha256').update(html
    .replace(/\b(?:vip10|growth10)-(?:checkout|owner)-[a-z0-9-]+\b/gi, 'original-record-reference')
    .replace(/\b\d{4}-\d{2}-\d{2}(?:T[0-9:.+-]+Z?)?\b/g, 'original-observation-date')
    .replace(/\b(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2},? \d{4}\b/gi, 'original-observation-date')
    .replace(/\s+/g, ' ').trim()).digest('hex');
}
export function snapshots(config, root = '.pages-deploy') {
  const request = payload(config), fingerprints = {};
  for (const [i, p] of config.urlPaths.entries()) {
    const html = fs.readFileSync(path.join(root, p, 'index.html'), 'utf8');
    const canonical = [...html.matchAll(/<link\b[^>]*>/gi)].find(m => /\brel=["']canonical["']/i.test(m[0]));
    const href = canonical?.[0].match(/\bhref=["']([^"']+)["']/i)?.[1];
    if (href !== config.origin + p || /<meta\b[^>]*content=["'][^"']*noindex/i.test(html)) throw Error('indexnow_indexable_exact_canonical_required');
    fingerprints[config.origin + p] = contentFingerprint(html);
  }
  return fingerprints;
}
// The manual workflow commits the new public record after dispatch. VIP10
// records the dispatch SHA in its readback and passes HEAD to IndexNow.
// GROWTH10 does the reverse. Bind both identities to the same publication.
function publishedRevision(config, publication, env) {
  if (publication.source_commit === env.GITHUB_SHA) return env.GITHUB_SHA;
  const code = config.siteCode, profile = code.toLowerCase();
  const ref = publication.current_record_reference;
  const fail = () => { throw Error('indexnow_confirmed_fresh_same_run_source_publication_required'); };
  if (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || env.GITHUB_REPOSITORY !== REPOS[code] ||
      env.GITHUB_WORKFLOW_REF !== REPOS[code] + '/.github/workflows/owner-manual-publish.yml@refs/heads/main' ||
      !/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ATTEMPT || '') ||
      String(publication.workflow_run_attempt) !== env.GITHUB_RUN_ATTEMPT ||
      !/^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID || '') ||
      !new RegExp('^'+profile+'-checkout-[0-9]{14}-'+env.GITHUB_RUN_ID+'$').test(ref)) fail();
  const git = (...args) => execFileSync('git', args, {encoding:'utf8'}).trim();
  const [head, parent, subject] = git('log','-1','--format=%H%n%P%n%s').split('\n');
  if (!/^[a-f0-9]{40}$/.test(parent) || subject !== 'Owner approved '+profile+' record '+ref ||
      parent !== (code === 'VIP10' ? publication.source_commit : env.GITHUB_SHA) ||
      head !== (code === 'VIP10' ? env.GITHUB_SHA : publication.source_commit)) fail();
  const committed = JSON.parse(git('show','HEAD:public/api/current-record.json'));
  const deployed = JSON.parse(fs.readFileSync('.pages-deploy/api/current-record.json','utf8'));
  for (const record of [committed, deployed]) {
    if (record.code !== code || record.record_reference !== ref ||
        !Number.isFinite(Date.parse(publication.observed_at)) || record.observed_at !== publication.observed_at ||
        record.evidence_url !== committed.evidence_url ||
        !new RegExp('^/evidence/'+ref+'/checkout[.](webp|png|jpg|jpeg)$').test(record.evidence_url)) fail();
  }
  const bytes = fs.readFileSync(path.join('.pages-deploy', deployed.evidence_url));
  if (createHash('sha256').update(bytes).digest('hex') !== committed.evidence_sha256) fail();
  return head;
}
export function requirePublication(config, publication, env, now = Date.now) {
  if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_ACTOR !== 'harrysandhar01-web' || env.GITHUB_REF !== 'refs/heads/main') throw Error('indexnow_owner_main_hosted_execution_required');
  if (publication.site !== config.siteCode || publication.canonical_origin !== config.origin || publication.publication_status !== 'live_publication_confirmed' || String(publication.workflow_run_id) !== String(env.GITHUB_RUN_ID) || !publication.current_record_reference || !Number.isFinite(Date.parse(publication.confirmed_at)) || Math.abs(now() - Date.parse(publication.confirmed_at)) > 600000) throw Error('indexnow_confirmed_fresh_same_run_source_publication_required');
  return publishedRevision(config, publication, env);
}
export async function submit(config, publication, env, options = {}) {
  const request = payload(config), fetcher = options.fetcher || fetch;
  const sleep = options.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const now = options.now || (() => Date.now());
  const prior = options.prior || { fingerprints: {} }, fingerprints = options.fingerprints || {};
  const sourceRevision = requirePublication(config, publication, env, now);
  if (request.urlList.some(url => !/^[a-f0-9]{64}$/.test(fingerprints[url] || ''))) throw Error('indexnow_prepared_content_fingerprints_required');
  if (prior.site && prior.site !== config.siteCode) throw Error('indexnow_cross_site_state_rejected');
  const changed = request.urlList.filter(url => prior.fingerprints?.[url] !== fingerprints[url]);
  const receipt = { schemaVersion: 1, site: config.siteCode, sourceRevision, workflowRunId: env.GITHUB_RUN_ID, currentRecordReference: publication.current_record_reference, originalObservedAt: publication.observed_at, endpoint: 'https://api.indexnow.org/indexnow', urlList: changed, fingerprints, startedAt: new Date(now()).toISOString(), attempts: [], submitted: false, merchantContacted: false, acceptedRecordsModified: false, googleSubmission: false, indexingConfirmed: false, rankingRecoveryConfirmed: false };
  if (!changed.length) {
    receipt.status = 'unchanged_content_not_resubmitted';
    receipt.completedAt = new Date(now()).toISOString();
    return receipt;
  }
  if (prior.receivedAt && now() - Date.parse(prior.receivedAt) < 300000) {
    receipt.status = 'meaningful_change_deferred_minimum_five_minute_spacing';
    receipt.completedAt = new Date(now()).toISOString();
    return receipt;
  }
  try {
    let liveKey = false;
    for (let attempt = 1; attempt <= 3; attempt++) {
      let response;
      try {
        response = await fetcher(request.keyLocation + '?ownership-readback=' + encodeURIComponent(env.GITHUB_RUN_ID), { redirect: 'error', headers: { 'Cache-Control': 'no-cache' }, signal: AbortSignal.timeout(20000) });
        liveKey = response.ok && (await response.text()).trim() === config.key;
        receipt.attempts.push({ stage: 'ownership_readback', attempt, at: new Date(now()).toISOString(), httpStatus: response.status, exactKey: liveKey });
      } catch (error) {
        receipt.attempts.push({ stage: 'ownership_readback', attempt, at: new Date(now()).toISOString(), error: error.message });
      }
      if (liveKey) break;
      if (response && ![404, 429, 500, 502, 503, 504].includes(response.status)) break;
      if (attempt < 3) await sleep(3000 * attempt);
    }
    if (!liveKey) throw Error('indexnow_live_ownership_file_not_confirmed');
    receipt.liveKeyReadback = 'exact_site_key_confirmed';
    for (let attempt = 1; attempt <= 3; attempt++) {
      // An ambiguous network failure is retained, not blindly re-posted.
      const response = await fetcher(receipt.endpoint, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ ...request, urlList: changed }), signal: AbortSignal.timeout(30000) });
      receipt.httpStatus = response.status;
      receipt.responseBody = (await response.text()).slice(0, 2048);
      receipt.retryAfter = response.headers.get('retry-after');
      receipt.attempts.push({ stage: 'submission', attempt, at: new Date(now()).toISOString(), httpStatus: response.status, retryAfter: receipt.retryAfter });
      receipt.submitted = [200, 202].includes(response.status);
      if (receipt.submitted || ![429, 500, 502, 503, 504].includes(response.status) || attempt === 3) break;
      let delay = receipt.retryAfter === null ? 5000 * attempt : /^\d+$/.test(receipt.retryAfter) ? Number(receipt.retryAfter) * 1000 : Date.parse(receipt.retryAfter) - now();
      if (!Number.isFinite(delay) || delay > 60000) break;
      await sleep(Math.max(1000, delay));
    }
    receipt.status = receipt.httpStatus === 200 ? 'URLs_received_not_indexing_confirmation' : receipt.httpStatus === 202 ? 'URLs_received_key_validation_pending' : 'submission_not_confirmed';
  } catch (error) {
    receipt.status = 'submission_not_confirmed';
    receipt.error = error.message;
  }
  receipt.completedAt = new Date(now()).toISOString();
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const receiptPath = 'indexnow-submission-receipt.json';
  try {
    const config = JSON.parse(fs.readFileSync('operations/indexnow/config.json', 'utf8'));
    if (fs.readFileSync(path.join('.pages-deploy', config.key + '.txt'), 'utf8').trim() !== config.key) throw Error('indexnow_prepared_key_file_mismatch');
    const publication = JSON.parse(fs.readFileSync('deployment-readback-receipt.json', 'utf8'));
    requirePublication(config, publication, process.env);
    const fingerprints = snapshots(config);
    const statePath = '.indexnow-state/state.json';
    const store = stateStore(config, process.env);
    const receipt = await submit(config, publication, process.env, { prior: store.prior, fingerprints });
    fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
    if (receipt.submitted) {
      fs.mkdirSync('.indexnow-state', { recursive: true });
      const state = { site: config.siteCode, receivedAt: receipt.completedAt, sourceRevision: receipt.sourceRevision, workflowRunId: receipt.workflowRunId, httpStatus: receipt.httpStatus, fingerprints: receipt.fingerprints };
      fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');
      try { receipt.durableGithubState = store.persist(state); }
      catch (error) { receipt.statePersistenceError = error.message; process.exitCode = 1; }
      fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
    }
    console.log(JSON.stringify({ site: receipt.site, status: receipt.status, httpStatus: receipt.httpStatus, submittedUrls: receipt.urlList.length, googleSubmission: false, indexingConfirmed: false }));
    if (!receipt.submitted && receipt.status !== 'unchanged_content_not_resubmitted') process.exitCode = 1;
  } catch (error) {
    fs.writeFileSync(receiptPath, JSON.stringify({ status: 'preflight_rejected_no_submission', error: error.message, at: new Date().toISOString(), googleSubmission: false, indexingConfirmed: false }, null, 2) + '\n');
    throw error;
  }
}
