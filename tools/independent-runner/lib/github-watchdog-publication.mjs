import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SITES, OWNER } from './github-watchdog.mjs';

const demand = (ok, why) => { if (!ok) throw Error(why); };
const json = (files, name) => { demand(files[name]?.length, 'exact_publication_receipt_missing'); return JSON.parse(files[name]); };
export function publicationArtifactName(profile, run) { return `automated-publication-receipts-${profile}-${run.id}${Number(run.run_attempt || 1) > 1 ? `-attempt-${run.run_attempt}` : ''}`; }
export function bindPublication(profile, publisherRun, artifact, files, accepted) {
  const site = SITES[profile];
  demand(site && accepted?.validated && accepted.profile === profile, 'exact_accepted_source_required');
  demand(publisherRun.repository?.full_name === site.repository && publisherRun.head_repository?.full_name === site.repository && publisherRun.head_branch === 'main' && publisherRun.path === '.github/workflows/automated-checkout-publish.yml' && publisherRun.status === 'completed' && publisherRun.conclusion === 'success', 'exact_successful_site_publisher_required');
  demand([OWNER, 'github-actions[bot]'].includes(publisherRun.actor?.login) && [OWNER, 'github-actions[bot]'].includes(publisherRun.triggering_actor?.login), 'publisher_actor_not_authorized');
  demand(!artifact.expired && artifact.name === publicationArtifactName(profile, publisherRun) && String(artifact.workflow_run?.id) === String(publisherRun.id) && artifact.workflow_run?.head_sha === publisherRun.head_sha && artifact.workflow_run?.head_branch === 'main', 'exact_publisher_artifact_required');
  const source = json(files, 'operations/automated-source.json');
  demand(source.status === 'authenticated_automated_source_verified' && source.profile === profile && source.code === site.code && source.repository === site.repository && source.owner === OWNER && source.sourceRunId === accepted.sourceRunId && source.sourceRevision === accepted.sourceSha && source.packageSha256 === accepted.packageSha256 && source.eventKey === accepted.recordReference && source.observedAt === accepted.observedAt, 'publication_original_acceptance_binding_mismatch');
  const execution = json(files, 'artifacts/publication-execution-receipt.json');
  const readback = json(files, 'deployment-readback-receipt.json');
  const expectedId = `${profile}-checkout-${accepted.observedAt.replace(/[-:TZ.]/g, '').slice(0,14)}-${publisherRun.id}`;
  demand(execution.repository === site.repository && execution.site === site.code && String(execution.workflow_run_id) === String(publisherRun.id) && execution.job_status === 'success' && execution.public_readback_confirmed === true && /^[a-f0-9]{40}$/.test(execution.source_commit || '') && execution.deployment_url === site.origin + '/', 'publication_execution_binding_mismatch');
  demand(readback.site === site.code && readback.canonical_origin === site.origin && readback.publication_status === 'live_publication_confirmed' && readback.current_record_reference === expectedId && readback.observed_at === accepted.observedAt && String(readback.workflow_run_id) === String(publisherRun.id) && readback.source_commit === publisherRun.head_sha && Number.isFinite(Date.parse(readback.confirmed_at)), 'exact_publication_readback_binding_mismatch');
  demand(Array.isArray(readback.primary_surface_checklist) && readback.primary_surface_checklist.length >= 13 && readback.primary_surface_checklist.every(r => r.status === 'match' && r.record_reference === expectedId && r.observed_at === accepted.observedAt && new URL(r.url).origin === site.origin), 'complete_primary_readback_required');
  demand(readback.evidence_readback?.status === 'match' && readback.evidence_readback.record_reference === expectedId && ['api_alias_cache_readbacks', 'declared_route_variant_readbacks', 'exhaustive_public_asset_readbacks'].every(k => Array.isArray(readback[k]) && readback[k].length > 0 && readback[k].every(r => r.status === 'match')), 'complete_exhaustive_readback_required');
  return { profile, code: site.code, sourceRunId: accepted.sourceRunId, sourceSha: accepted.sourceSha, publisherRunId: String(publisherRun.id), publisherHeadSha: publisherRun.head_sha, snapshotSha: execution.source_commit, recordReference: expectedId, observedAt: accepted.observedAt, artifactId: artifact.id, recordedReadbackAt: readback.confirmed_at };
}

export async function bindDeployment(api, profile, publication) {
  const root = `repos/${SITES[profile].repository}`;
  const deployments = await api(`${root}/deployments?sha=${publication.publisherHeadSha}&environment=github-pages&per_page=100`);
  demand(Array.isArray(deployments) && deployments.length < 100, 'deployment_inventory_incomplete');
  const matches = [];
  for (const deployment of deployments) {
    if (deployment.sha !== publication.publisherHeadSha || deployment.environment !== 'github-pages' || !Number.isSafeInteger(deployment.id)) continue;
    const statuses = await api(`${root}/deployments/${deployment.id}/statuses?per_page=100`);
    demand(Array.isArray(statuses) && statuses.length < 100, 'deployment_status_inventory_incomplete');
    const status = statuses.find(s => s.state === 'success' && s.log_url?.startsWith(`https://github.com/${SITES[profile].repository}/actions/runs/${publication.publisherRunId}/`));
    if (status) matches.push({ deploymentId: String(deployment.id), deploymentStatusAt: status.created_at, deploymentLogUrl: status.log_url });
  }
  demand(matches.length === 1, 'unique_successful_exact_run_deployment_required');
  return { ...publication, ...matches[0] };
}

/** Executes only the existing owner site's committed snapshot validators; no merchant/browser. */
export async function verifyOwnerSiteSnapshot({ api, profile, publication, archiveFiles, execute = execFileSync }) {
  const site = SITES[profile];
  demand(site && publication.deploymentId && /^[a-f0-9]{40}$/.test(publication.snapshotSha), 'bound_deployed_snapshot_required');
  const comparison = await api(`repos/${site.repository}/compare/${publication.publisherHeadSha}...${publication.snapshotSha}`);
  demand(['identical', 'ahead'].includes(comparison.status), 'published_snapshot_not_source_descendant');
  const archive = await api(`repos/${site.repository}/zipball/${publication.snapshotSha}`, { raw: true });
  const files = archiveFiles(archive, { maxEntries: 3000 });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'watchdog-owner-readback-'));
  try {
    const prefixes = new Set(Object.keys(files).map(n => n.split('/')[0]));
    demand(prefixes.size === 1, 'owner_snapshot_root_invalid');
    for (const [name, bytes] of Object.entries(files)) {
      const relative = name.split('/').slice(1).join('/');
      if (!relative) continue;
      const destination = path.resolve(root, relative);
      demand(destination.startsWith(root + path.sep), 'owner_snapshot_path_invalid');
      fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.writeFileSync(destination, bytes);
    }
    const current = JSON.parse(fs.readFileSync(path.join(root, 'public/api/current-record.json')));
    demand(current.record_reference === publication.recordReference && current.code === site.code && current.observed_at === publication.observedAt, 'deployed_snapshot_record_mismatch');
    const env = { ...process.env, SITE_CODE: site.code, SITE_ORIGIN: site.origin, GITHUB_SHA: publication.snapshotSha, GITHUB_RUN_ID: publication.publisherRunId, GITHUB_REPOSITORY: site.repository, GITHUB_SERVER_URL: 'https://github.com' };
    for (const args of [['scripts/sanitize-automated-checkout-tree.mjs', 'public', '.pages-deploy'], ['scripts/confirm-live-publication.mjs']]) execute(process.execPath, args, { cwd: root, env, timeout: 240000, maxBuffer: 2 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    const fresh = JSON.parse(fs.readFileSync(path.join(root, 'deployment-readback-receipt.json')));
    demand(fresh.publication_status === 'live_publication_confirmed' && fresh.current_record_reference === publication.recordReference && fresh.observed_at === publication.observedAt && fresh.source_commit === publication.snapshotSha, 'fresh_independent_full_readback_required');
    return { verified: true, code: site.code, sourceRunId: publication.sourceRunId, recordReference: publication.recordReference, verifiedAt: fresh.confirmed_at, snapshotSha: publication.snapshotSha, deploymentId: publication.deploymentId, fullReceipt: fresh };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
