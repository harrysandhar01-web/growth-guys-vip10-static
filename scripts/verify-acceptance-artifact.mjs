import fs from 'node:fs';
import crypto from 'node:crypto';

const [repoReceiptPath, artifactReceiptPath, expectedProfile, expectedPackage] = process.argv.slice(2);
const fail = message => { throw new Error(`acceptance_artifact_gate:${message}`); };
if (!repoReceiptPath || !artifactReceiptPath || !expectedProfile || !expectedPackage) fail('required_inputs_missing');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const repoBytes = fs.readFileSync(repoReceiptPath);
const artifactBytes = fs.readFileSync(artifactReceiptPath);
if (!repoBytes.equals(artifactBytes)) fail('artifact_receipt_bytes_mismatch');
const repo = read(repoReceiptPath);
const artifact = read(artifactReceiptPath);
const canonical = value => JSON.stringify(value, Object.keys(value).sort());
if (canonical(repo) !== canonical(artifact)) fail('artifact_receipt_mismatch');
for (const receipt of [repo, artifact]) {
  if (receipt.schemaVersion !== 2 || receipt.status !== 'authoritative_acceptance') fail('not_authoritative_acceptance');
  if (receipt.profile !== expectedProfile || receipt.evidence_package !== expectedPackage) fail('site_or_package_mismatch');
  if (receipt.publication_authorized !== false) fail('publication_must_not_be_authorized');
  if (!/^\d+$/.test(String(receipt.acceptance_workflow_run_id || ''))) fail('run_id_missing');
  if (receipt.acceptance_workflow_name !== 'Owner accepted checkout evidence (nonpublishing)') fail('workflow_name_mismatch');
  if (receipt.acceptance_artifact_name !== 'checkout-acceptance-receipt') fail('artifact_name_mismatch');
  if (!/^[0-9a-f]{40}$/i.test(String(receipt.acceptance_source_revision || ''))) fail('source_revision_missing');
  if (!/^[0-9a-f]{64}$/i.test(String(receipt.package_sha256 || ''))) fail('package_hash_missing');
  if (!receipt.event_key || !receipt.code || !receipt.site) fail('candidate_identity_missing');
}
console.log(JSON.stringify({ status: 'acceptance_artifact_binding_passed', profile: expectedProfile, event_key: artifact.event_key, package_sha256: artifact.package_sha256, acceptance_workflow_run_id: artifact.acceptance_workflow_run_id }));
