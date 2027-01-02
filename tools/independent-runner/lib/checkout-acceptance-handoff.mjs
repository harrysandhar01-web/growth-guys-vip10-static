import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { SITE_DESTINATIONS, sha256 } from './checkout-capture-package.mjs';
/** Read-only local binding check; not API-authenticated publication authorization. */
export function checkCheckoutAcceptanceHandoff({ profile, siteSourceRoot, packagePath, acceptanceReceipt, artifactReceipt, privateCaptureRoot }) {
  const cfg = SITE_DESTINATIONS[profile]; if (!cfg) throw new Error('unknown_site_profile');
  const pending = reason => ({ schemaVersion: 2, status: 'owner_pending', profile, code: cfg.code, reason, publicationAuthorized: false, workflowDispatched: false });
  if (!packagePath || !acceptanceReceipt || !artifactReceipt) return pending('exact_acceptance_and_artifact_required');
  const root = path.resolve(siteSourceRoot), pkg = JSON.parse(fs.readFileSync(path.resolve(root, packagePath)));
  if (pkg.profile !== profile || pkg.code !== cfg.code) return pending('site_package_mismatch');
  const receipt = JSON.parse(fs.readFileSync(path.resolve(root, acceptanceReceipt)));
  if (receipt.owner !== 'harrysandhar01-web' || receipt.package_sha256 !== sha256(fs.readFileSync(path.resolve(root, packagePath)))) return pending('exact_authenticated_owner_acceptance_required');
  const env = { ...process.env, SITE_PROFILE: profile, EVIDENCE_PACKAGE: packagePath, ACCEPTANCE_RECEIPT: acceptanceReceipt, PRIVATE_CAPTURE_ROOT: privateCaptureRoot || '' };
  const checks = [ ['verify-checkout-acceptance.mjs'], ['verify-acceptance-artifact.mjs', acceptanceReceipt, artifactReceipt, profile, packagePath] ];
  for (const [script, ...args] of checks) {
    const execution = spawnSync(process.execPath, [path.join(root, 'scripts', script), ...args], { cwd: root, env, encoding: 'utf8' });
    if (execution.status !== 0) return pending('existing_acceptance_gate_rejected:' + String(execution.stderr || execution.error).slice(-700));
  }
  return { schemaVersion: 2, status: 'owner_pending', reason: 'local_receipt_binding_passed_fresh_authenticated_GitHub_run_and_artifact_API_proof_still_required', profile, code: cfg.code, localAcceptanceBindingPassed: true, eventKey: pkg.event_key, packageSha256: receipt.package_sha256, requiredWorkflow: '.github/workflows/owner-checkout-publish.yml', targetRepository: cfg.repository, publicationAuthorized: false, workflowDispatched: false };
}
