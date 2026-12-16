#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const profile = process.env.RUNNER_PROFILE || process.env.SITE_PROFILE || process.argv[2];
const sourceRoot = process.env.SITE_SOURCE_ROOT || process.argv[3] || process.cwd();
const output = path.resolve(process.env.REHEARSAL_OUTPUT || process.env.RUNNER_OUTPUT || process.argv[4] || `private-results/${profile}/controlled-rehearsal`);
if (!['vip10', 'growth10'].includes(profile)) throw new Error('unknown_rehearsal_profile');
if (!sourceRoot || !fs.existsSync(path.join(sourceRoot, 'scripts/validate-checkout-evidence-v2.mjs'))) throw new Error('site_source_root_with_versioned_validator_required');
if (output.split(path.sep).some(x => ['public', '.pages-deploy', 'owner-records'].includes(x))) throw new Error('fixture_output_must_remain_private');
const current = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'public/api/current-record.json')));
if (current.code !== profile.toUpperCase()) throw new Error('rehearsal_source_site_mismatch');
fs.mkdirSync(output, { recursive: true });
const receiptPath = path.join(output, 'controlled-pipeline-rehearsal-receipt.json');
const testFile = fileURLToPath(new URL('../test/checkout-capture-handoff.test.mjs', import.meta.url));
const result = spawnSync(process.execPath, ['--test', testFile], { env: { ...process.env, RUNNER_PROFILE: profile, SITE_SOURCE_ROOT: path.resolve(sourceRoot), CHECKOUT_REHEARSAL_RECEIPT: receiptPath }, encoding: 'utf8', timeout: 300000, maxBuffer: 8 * 1024 * 1024 });
fs.writeFileSync(path.join(output, 'controlled-pipeline-rehearsal-test.log'), String(result.stdout || '') + String(result.stderr || ''));
const sourceUnchanged = JSON.stringify(JSON.parse(fs.readFileSync(path.join(sourceRoot, 'public/api/current-record.json')))) === JSON.stringify(current);
if (!sourceUnchanged) throw new Error('source_changed_during_isolated_rehearsal');
if (result.status !== 0) { console.error(result.stdout, result.stderr, result.error || ''); process.exitCode = result.status || 1; }
else {
  const receipt = JSON.parse(fs.readFileSync(receiptPath));
  receipt.profile = profile; receipt.readOnlySourceRoot = path.resolve(sourceRoot); receipt.sourceAuthoritativeRecordUnchanged = true; receipt.rehearsal = 'controlled-local-fixture-only-not-merchant-verification';
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify({ status: 'controlled_pipeline_fixture_rehearsal_passed', profile, receiptPath, output, sourceUnchanged, merchantVerification: false, ownerPublicAcceptance: false, productionPublicationConfirmed: false, githubOperations: false }));
}
