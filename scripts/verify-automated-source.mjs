import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateCheckoutPackage } from './validate-checkout-evidence.mjs';
import { captureDateKey } from './validate-checkout-evidence-v2.mjs';

export const AUTOMATED_ACCEPTANCE = Object.freeze({ workflowPath: '.github/workflows/automated-checkout-accept.yml', workflowName: 'Automated checkout acceptance (nonpublishing)', artifactName: 'automated-checkout-acceptance', receiptPath: 'operations/accepted-checkout.json' });
const sites = { vip10: { code: 'VIP10', repository: 'harrysandhar01-web/growth-guys-vip10-static' }, growth10: { code: 'GROWTH10', repository: 'harrysandhar01-web/growth-guys-growth10-static' } };
const demand = (ok, message) => { if (!ok) throw new Error('automated_source_invalid:' + message); };
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function relativeFile(value, label) {
  demand(typeof value === 'string' && value.length < 400 && !path.isAbsolute(value) && !value.split(/[\\/]/).some(p => !p || p === '..' || p === '.') && /^[a-zA-Z0-9_.\/-]+$/.test(value), label + '_safe_relative_path'); return value;
}
/** Pure validation of API responses, also used by isolated tests. Not authorization by itself. */
export function checkAutomatedSourceMetadata({ run, artifacts, receipt, profile, repository, currentRevision }) {
  const cfg = sites[profile]; demand(cfg && repository === cfg.repository, 'site_repository_mismatch');
  demand(run?.repository?.full_name === repository && run.head_repository?.full_name === repository, 'source_repository_mismatch');
  demand(String(run.id) === String(receipt.acceptance_workflow_run_id) && run.status === 'completed' && run.conclusion === 'success', 'exact_successful_acceptance_run_required');
  demand(run.path === AUTOMATED_ACCEPTANCE.workflowPath && run.name === AUTOMATED_ACCEPTANCE.workflowName, 'exact_acceptance_workflow_required');
  demand(['schedule', 'workflow_dispatch'].includes(run.event) && run.head_branch === 'main' && run.actor?.login === 'harrysandhar01-web' && run.triggering_actor?.login === 'harrysandhar01-web', 'authenticated_owner_main_source_required');
  if (run.event === 'workflow_dispatch') demand(receipt.acceptance_event_name === run.event && Number.isFinite(Date.parse(run.created_at)) && receipt.acceptance_run_created_at === new Date(run.created_at).toISOString() && Number.isFinite(Date.parse(receipt.observed_at)) && Date.parse(receipt.observed_at) >= Date.parse(run.created_at) && receipt.acceptance_date_key === captureDateKey(run.created_at) && receipt.acceptance_date_key === captureDateKey(receipt.observed_at), 'exact_manual_event_date_provenance_required');
  else demand(!receipt.acceptance_event_name || receipt.acceptance_event_name === run.event, 'source_event_provenance_mismatch');
  demand(/^[a-f0-9]{40}$/.test(run.head_sha || '') && run.head_sha === receipt.acceptance_source_revision && /^[a-f0-9]{40}$/.test(currentRevision || ''), 'immutable_source_revision_mismatch');
  demand(receipt.schemaVersion === 2 && receipt.status === 'authoritative_acceptance' && receipt.profile === profile && receipt.site === cfg.code && receipt.code === cfg.code && receipt.owner === 'harrysandhar01-web' && receipt.publication_authorized === false, 'exact_owner_acceptance_required');
  demand(receipt.acceptance_workflow_name === AUTOMATED_ACCEPTANCE.workflowName && receipt.acceptance_artifact_name === AUTOMATED_ACCEPTANCE.artifactName && typeof receipt.owner_reason === 'string' && receipt.owner_reason.trim(), 'acceptance_workflow_artifact_or_owner_reason_mismatch');
  demand(artifacts && Array.isArray(artifacts.artifacts) && artifacts.total_count === artifacts.artifacts.length && artifacts.artifacts.length <= 100, 'complete_artifact_inventory_required');
  const matches = artifacts.artifacts.filter(a => a.name === AUTOMATED_ACCEPTANCE.artifactName);
  demand(matches.length === 1 && matches[0].expired === false && Number.isSafeInteger(matches[0].id) && matches[0].size_in_bytes > 0 && matches[0].size_in_bytes <= 40 * 1024 * 1024, 'unique_unexpired_exact_artifact_required');
  const artifact = matches[0];
  demand(String(artifact.workflow_run?.id) === String(run.id) && artifact.workflow_run?.head_sha === run.head_sha && artifact.workflow_run?.head_branch === 'main', 'artifact_run_revision_binding_required');
  return artifact;
}
const ghJson = endpoint => JSON.parse(execFileSync('gh', ['api', endpoint], { encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024 }));
function artifactExtract(zip, destination) {
  execFileSync('python3', ['-c', `import zipfile,sys,pathlib,stat
z=zipfile.ZipFile(sys.argv[1]); root=pathlib.Path(sys.argv[2]); entries=z.infolist()
if len(entries)>500 or sum(x.file_size for x in entries)>40*1024*1024: raise ValueError('artifact_size_limit')
names=set()
for x in entries:
 p=pathlib.PurePosixPath(x.filename)
 if x.filename in names or p.is_absolute() or '..' in p.parts or '\\\\' in x.filename or stat.S_ISLNK(x.external_attr>>16): raise ValueError('unsafe_artifact_path')
 names.add(x.filename)
z.extractall(root)
`, zip, destination], { timeout: 15000, encoding: 'utf8' });
}
/** This production function always obtains fresh authenticated API data and downloads the exact API-selected artifact. */
export function verifyAutomatedSource(env = process.env) {
  const cfg = sites[env.SITE_PROFILE]; demand(cfg, 'unknown_site_profile');
  demand(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === cfg.repository && env.GITHUB_REF === 'refs/heads/main' && /^[a-f0-9]{40}$/.test(env.GITHUB_SHA || '') && /^\d+$/.test(env.GITHUB_RUN_ID || ''), 'real_same_site_GitHub_main_required');
  demand(env.GH_TOKEN || env.GITHUB_TOKEN, 'authenticated_API_token_required');
  const packagePath = relativeFile(env.EVIDENCE_PACKAGE, 'package');
  demand(packagePath.startsWith('public/evidence/'), 'site_evidence_directory_required');
  const receiptPath = relativeFile(env.ACCEPTANCE_RECEIPT || AUTOMATED_ACCEPTANCE.receiptPath, 'receipt');
  const receiptBytes = fs.readFileSync(receiptPath), receipt = JSON.parse(receiptBytes), pkgBytes = fs.readFileSync(packagePath), pkg = JSON.parse(pkgBytes);
  demand(/^\d+$/.test(String(receipt.acceptance_workflow_run_id || '')), 'acceptance_run_id_required');
  demand(/^\d+$/.test(env.AUTOMATED_SOURCE_RUN_ID || '') && String(receipt.acceptance_workflow_run_id) === env.AUTOMATED_SOURCE_RUN_ID, 'exact_triggering_workflow_run_ID_required');
  const endpoint = `repos/${cfg.repository}/actions/runs/${receipt.acceptance_workflow_run_id}`;
  const run = ghJson(endpoint), artifacts = ghJson(endpoint + '/artifacts?per_page=100');
  const actualHead = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', timeout: 15000 }).trim();
  const currentMain = execFileSync('git', ['rev-parse', 'origin/main'], { encoding: 'utf8', timeout: 15000 }).trim();
  demand(actualHead === currentMain && /^[a-f0-9]{40}$/.test(actualHead), 'current_checkout_revision_mismatch');
  try { execFileSync('git', ['merge-base', '--is-ancestor', env.GITHUB_SHA, actualHead], { timeout: 15000, stdio: 'pipe' }); } catch { demand(false, 'workflow_revision_not_ancestor_of_current_main'); }
  const artifact = checkAutomatedSourceMetadata({ run, artifacts, receipt, profile: env.SITE_PROFILE, repository: env.GITHUB_REPOSITORY, currentRevision: actualHead });
  try { execFileSync('git', ['merge-base', '--is-ancestor', run.head_sha, actualHead], { timeout: 15000, stdio: 'pipe' }); } catch { demand(false, 'acceptance_source_not_ancestor_of_current_main'); }
  demand(pkg.schemaVersion === 2 && pkg.profile === env.SITE_PROFILE && pkg.code === cfg.code && receipt.evidence_package === packagePath && receipt.package_sha256 === hash(pkgBytes) && receipt.event_key === pkg.event_key && receipt.observed_at === pkg.observed_at && receipt.screenshot_sha256 === pkg.original_screenshot?.sha256, 'exact_package_acceptance_binding_required');
  demand(pkg.provenance?.repository === cfg.repository && String(pkg.provenance?.runId) === String(run.id) && pkg.provenance?.workflow === AUTOMATED_ACCEPTANCE.workflowPath && pkg.provenance?.sourceRevision === run.head_sha, 'capture_from_exact_acceptance_run_required');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'automated-source-artifact-'));
  try {
    const zip = path.join(tmp, 'artifact.zip');
    const archive = execFileSync('gh', ['api', `repos/${cfg.repository}/actions/artifacts/${artifact.id}/zip`], { timeout: 60000, maxBuffer: 40 * 1024 * 1024 });
    fs.writeFileSync(zip, archive); const extracted = path.join(tmp, 'extracted'); fs.mkdirSync(extracted); artifactExtract(zip, extracted);
    demand(fs.readFileSync(path.join(extracted, AUTOMATED_ACCEPTANCE.receiptPath)).equals(receiptBytes), 'exact_artifact_acceptance_receipt_bytes_mismatch');
    demand(fs.readFileSync(path.join(extracted, packagePath)).equals(pkgBytes), 'exact_artifact_package_bytes_mismatch');
    for (const source of [pkg.original_screenshot, pkg.source_excerpt]) {
      const local = path.join(path.dirname(packagePath), relativeFile(source.path, 'evidence'));
      const retained = fs.readFileSync(path.join(extracted, local)), actual = fs.readFileSync(local);
      demand(retained.equals(actual) && hash(actual) === source.sha256, 'exact_artifact_evidence_bytes_mismatch');
    }
    relativeFile(receipt.official_validation_receipt, 'official_validation');
    const officialBytes = fs.readFileSync(receipt.official_validation_receipt), official = JSON.parse(officialBytes);
    demand(fs.readFileSync(path.join(extracted, receipt.official_validation_receipt)).equals(officialBytes), 'exact_artifact_validator_receipt_bytes_mismatch');
    demand(official.status === 'validated_checkout_candidate' && official.profile === env.SITE_PROFILE && official.code === cfg.code && official.event_key === pkg.event_key && official.observed_at === pkg.observed_at && official.package_sha256 === receipt.package_sha256 && official.screenshot_sha256 === pkg.original_screenshot.sha256, 'official_validation_binding_required');
    const validation = validateCheckoutPackage(packagePath, env.SITE_PROFILE);
    demand(['validated_checkout_candidate', 'validated_existing_checkout_record'].includes(validation.status), 'fresh_exact_site_validator_candidate_required');
    return { schemaVersion: 2, status: 'authenticated_automated_source_verified', profile: env.SITE_PROFILE, code: cfg.code, repository: cfg.repository, owner: 'harrysandhar01-web', sourceWorkflowPath: run.path, sourceRunId: String(run.id), sourceRevision: run.head_sha, artifactId: artifact.id, artifactSha256: hash(archive), packageSha256: receipt.package_sha256, eventKey: pkg.event_key, observedAt: pkg.observed_at, verifiedAt: new Date().toISOString(), publicationAuthorized: false, note: 'Verified source for existing owner publisher only. Does not authorize a deployment or claim live publication.' };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const receipt = verifyAutomatedSource();
  if (process.argv[2]) { fs.mkdirSync(path.dirname(path.resolve(process.argv[2])), { recursive: true }); fs.writeFileSync(process.argv[2], JSON.stringify(receipt, null, 2) + '\n'); }
  console.log(JSON.stringify(receipt));
}
