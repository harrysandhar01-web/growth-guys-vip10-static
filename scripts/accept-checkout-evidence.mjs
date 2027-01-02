import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { validateCheckoutPackage } from './validate-checkout-evidence.mjs';
import { captureDateKey } from './validate-checkout-evidence-v2.mjs';

const profile = process.env.SITE_PROFILE;
const packagePath = process.env.EVIDENCE_PACKAGE;
const validationPath = process.env.VALIDATION_RECEIPT;
const outputPath = process.env.ACCEPTANCE_RECEIPT || 'operations/accepted-checkout.json';
const fail = message => { throw new Error('checkout_acceptance_invalid:' + message); };
if (!profile || !packagePath || !validationPath) fail('required_inputs_missing');
if (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_ACTOR !== 'harrysandhar01-web' || process.env.GITHUB_REF !== 'refs/heads/main') fail('authenticated_owner_main_required');
if (process.env.OWNER_CONFIRMED !== 'true') fail('owner_confirmation_required');
const reason = String(process.env.OWNER_REASON || '').trim();
if (!reason || reason.length > 700 || /[\r\n]/.test(reason)) fail('owner_reason_required');
const runId = String(process.env.ACCEPTANCE_RUN_ID || '');
const workflowName = String(process.env.ACCEPTANCE_WORKFLOW_NAME || '');
const artifactName = String(process.env.ACCEPTANCE_ARTIFACT_NAME || '');
const sourceRevision = String(process.env.ACCEPTANCE_SOURCE_REVISION || '');
if (!/^\d+$/.test(runId) || !workflowName || !artifactName || !/^[0-9a-f]{40}$/i.test(sourceRevision)) fail('workflow_provenance_inputs_required');
const packageAbsolute = path.resolve(packagePath);
const validationAbsolute = path.resolve(validationPath);
if (!fs.existsSync(packageAbsolute) || !fs.existsSync(validationAbsolute)) fail('source_receipt_missing');
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const packageBytes = fs.readFileSync(packageAbsolute);
const packageSha256 = sha256(packageBytes);
const validation = JSON.parse(fs.readFileSync(validationAbsolute, 'utf8'));
const result = validateCheckoutPackage(packagePath, profile);
if (result.status !== 'validated_checkout_candidate') fail('candidate_required');
const candidate = JSON.parse(packageBytes);
if (validation.status !== 'validated_checkout_candidate') fail('official_validation_candidate_required');
for (const [key, value] of Object.entries({ profile, code: candidate.code, event_key: candidate.event_key, package_sha256: packageSha256, screenshot_sha256: candidate.original_screenshot.sha256 })) {
  if (validation[key] !== value) fail('official_validation_mismatch_' + key);
}
if (validation.observed_at !== candidate.observed_at) fail('official_validation_mismatch_observed_at');
const manual = process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && workflowName === 'Automated checkout acceptance (nonpublishing)';
if (manual && (!Number.isFinite(Date.parse(process.env.ACCEPTANCE_RUN_CREATED_AT)) || Date.parse(candidate.observed_at) < Date.parse(process.env.ACCEPTANCE_RUN_CREATED_AT) || captureDateKey(candidate.observed_at) !== process.env.RUNNER_DATE)) fail('manual_live_original_timestamp_required');
const receipt = {
  schemaVersion: 2,
  status: 'authoritative_acceptance',
  profile,
  site: candidate.site,
  code: candidate.code,
  event_key: candidate.event_key,
  observed_at: candidate.observed_at,
  evidence_package: packagePath,
  package_sha256: packageSha256,
  screenshot_sha256: candidate.original_screenshot.sha256,
  official_validation_receipt: validationPath,
  official_validation_package_sha256: validation.package_sha256,
  acceptance_workflow_name: workflowName,
  acceptance_workflow_run_id: runId,
  acceptance_artifact_name: artifactName,
  acceptance_source_revision: sourceRevision,
  ...(manual ? { acceptance_event_name: 'workflow_dispatch', acceptance_date_key: process.env.RUNNER_DATE, acceptance_run_created_at: process.env.ACCEPTANCE_RUN_CREATED_AT } : {}),
  owner: process.env.GITHUB_ACTOR,
  owner_reason: reason,
  accepted_at: new Date().toISOString(),
  publication_authorized: false,
  note: 'Nonpublishing acceptance receipt. Publication requires the exact successful authenticated GitHub Actions acceptance run and artifact.'
};
fs.mkdirSync(path.dirname(path.resolve(outputPath)), { recursive: true });
fs.writeFileSync(outputPath, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ status: receipt.status, profile, code: candidate.code, event_key: candidate.event_key, package_sha256: packageSha256, acceptance_workflow_run_id: runId, publication_authorized: false }));
