import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { inspectOriginalPng } from './screenshot-image.mjs';

export const SITE_DESTINATIONS = Object.freeze({
  vip10: { code: 'VIP10', repository: 'harrysandhar01-web/growth-guys-vip10-static' },
  growth10: { code: 'GROWTH10', repository: 'harrysandhar01-web/growth-guys-growth10-static' }
});
export const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const write = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n'); };
export function privateOutputDirectory(input) {
  if (!input) throw new Error('private_output_required');
  const output = path.resolve(input);
  if (output.split(path.sep).some(p => ['public', '.pages-deploy', 'accepted', 'owner-records'].includes(p))) throw new Error('private_output_required');
  fs.mkdirSync(output, { recursive: true });
  if (fs.realpathSync(output) !== output) throw new Error('private_output_symlink_forbidden');
  return output;
}
/** No merchant/GitHub network; no authentication simulation or owner acceptance. */
export async function prepareCheckoutHandoff({ capturePackage, profile, siteSourceRoot, output }) {
  const cfg = SITE_DESTINATIONS[profile];
  if (!cfg) throw new Error('unknown_site_profile');
  const root = path.resolve(siteSourceRoot || '');
  if (!siteSourceRoot || !fs.existsSync(path.join(root, 'public/api/current-record.json'))) throw new Error('site_source_root_required');
  const current = JSON.parse(fs.readFileSync(path.join(root, 'public/api/current-record.json')));
  if (current.code !== cfg.code) throw new Error('site_source_identity_mismatch');
  const out = privateOutputDirectory(output);
  const pending = reason => {
    const receipt = { schemaVersion: 2, status: 'owner_pending', profile, code: cfg.code, reason, checkoutVerificationClaimed: false, ownerAccepted: false, publicationAuthorized: false, publicFilesChanged: false, merchantContacted: false, githubContacted: false };
    write(path.join(out, 'handoff-receipt.json'), receipt);
    return receipt;
  };
  if (!capturePackage || !fs.existsSync(capturePackage)) return pending('capture_package_missing');
  try {
    const raw=JSON.parse(fs.readFileSync(capturePackage,'utf8'));
    if(raw.profileId!==profile || raw.code!==cfg.code) throw Error('capture_site_or_code_identity_mismatch');
    if(!raw.evidence?.path || path.basename(raw.evidence.path)!==raw.evidence.path || raw.evidence.transformed!==false) throw Error('original_capture_required');
    const original=path.join(path.dirname(path.resolve(capturePackage)),raw.evidence.path);
    if(fs.lstatSync(original).isSymbolicLink() || !fs.lstatSync(original).isFile()) throw Error('original_capture_required');
    const originalBytes=fs.readFileSync(original);
    if(sha256(originalBytes)!==raw.evidence.sha256) throw Error('original_capture_integrity_mismatch');
    inspectOriginalPng(originalBytes);
    const validatorPath = path.join(root, 'scripts/validate-checkout-evidence-v2.mjs');
    const validator = await import(pathToFileURL(validatorPath).href);
    const prepared = validator.prepareRunnerCapture(path.resolve(capturePackage), out, profile);
    const officialPath = path.join(out, 'official-validator-receipt.json');
    const execution = spawnSync(process.execPath, [path.join(root, 'scripts/validate-checkout-evidence.mjs'), prepared.packagePath, officialPath], {
      cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 2*1024*1024,
      env: { ...process.env, SITE_PROFILE: profile, PRIVATE_CAPTURE_ROOT: prepared.privateRoot }
    });
    if(execution.error?.code==='ETIMEDOUT') throw Error('exact_site_validator_processing_timeout');
    if (execution.status !== 0) throw new Error('exact_site_validator_rejected:' + String(execution.stderr || execution.error || execution.stdout).slice(-1500));
    const validation = JSON.parse(fs.readFileSync(officialPath));
    if (validation.profile !== profile || validation.code !== cfg.code || validation.package_sha256 !== sha256(fs.readFileSync(prepared.packagePath))) throw new Error('exact_site_validation_binding_mismatch');
    if(validation.status === 'validated_isolated_fixture_candidate') {
      if(raw.fixture !== true || raw.provenance?.githubActions !== false) throw Error('honest_local_fixture_provenance_required');
      const receipt={schemaVersion:2,status:'isolated_fixture_only',reason:'fixture_never_eligible_for_owner_acceptance_or_publication',profile,code:cfg.code,
        captureValidated:true,fixtureOnly:true,checkoutVerificationClaimed:false,validationStatus:validation.status,packagePath:prepared.packagePath,
        privateCaptureRoot:prepared.privateRoot,validationReceipt:officialPath,packageSha256:validation.package_sha256,eventKey:validation.event_key,
        ownerAccepted:false,publicationAuthorized:false,publicFilesChanged:false,merchantContacted:false,githubContacted:false};
      write(path.join(out,'handoff-receipt.json'),receipt);return receipt;
    }
    const request = {
      schemaVersion: 2, status: 'not_dispatched_owner_acceptance_required', profile, code: cfg.code,
      targetRepository: cfg.repository, acceptanceWorkflowPath: '.github/workflows/owner-checkout-accept.yml',
      publicationWorkflowPath: '.github/workflows/owner-checkout-publish.yml',
      packagePath: prepared.packagePath, privateCaptureRoot: prepared.privateRoot, officialValidationReceipt: officialPath,
      packageSha256: validation.package_sha256, screenshotSha256: validation.screenshot_sha256, eventKey: validation.event_key,
      requiredOwner: 'harrysandhar01-web', ownerConfirmedExactPackageRequired: true,
      successfulExactAcceptanceRunAndArtifactRequired: true, publicationAuthorized: false,
      note: 'Validated capture only. This adapter never sets OWNER_CONFIRMED, impersonates GITHUB_ACTOR, accepts evidence, dispatches workflows or publishes.'
    };
    write(path.join(out, 'owner-acceptance-request.json'), request);
    const receipt = { schemaVersion: 2, status: 'owner_pending', reason: validation.status === 'validated_existing_checkout_record' ? 'already_current_no_new_publication' : 'exact_package_owner_acceptance_required', profile, code: cfg.code, captureValidated: true, validationStatus: validation.status, packagePath: prepared.packagePath, privateCaptureRoot: prepared.privateRoot, validationReceipt: officialPath, packageSha256: validation.package_sha256, eventKey: validation.event_key, ownerAccepted: false, publicationAuthorized: false, publicFilesChanged: false, merchantContacted: false, githubContacted: false };
    write(path.join(out, 'handoff-receipt.json'), receipt);
    return receipt;
  } catch (error) { return pending(String(error.message || error)); }
}
