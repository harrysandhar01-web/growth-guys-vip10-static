#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { privateOutputDirectory, sha256 } from '../lib/checkout-capture-package.mjs';
const profile = process.env.RUNNER_PROFILE || process.env.SITE_PROFILE || process.argv[2];
const sourceRoot = path.resolve(process.env.SITE_SOURCE_ROOT || process.argv[3] || process.cwd());
const output = privateOutputDirectory(process.env.REHEARSAL_OUTPUT || process.env.RUNNER_OUTPUT || process.argv[4] || `private-results/${profile}/controlled-rehearsal`);
if (!['vip10', 'growth10'].includes(profile)) throw new Error('unknown_rehearsal_profile');
if (!fs.existsSync(path.join(sourceRoot, 'scripts/validate-checkout-evidence-v2.mjs'))) throw new Error('site_source_root_with_versioned_validator_required');
if (output === fs.realpathSync(sourceRoot) || output.startsWith(fs.realpathSync(sourceRoot) + path.sep)) throw Error('fixture_output_cannot_be_inside_real_site_source');
const currentPath = path.join(sourceRoot, 'public/api/current-record.json');
const originalBytes = fs.readFileSync(currentPath), originalMtime = fs.statSync(currentPath).mtimeMs;
const current = JSON.parse(originalBytes);
if (current.code !== profile.toUpperCase()) throw new Error('rehearsal_source_site_mismatch');
const receiptPath = path.join(output, 'controlled-pipeline-rehearsal-receipt.json');
if (fs.existsSync(receiptPath)) throw Error('rehearsal_output_already_used');
const claim = path.join(output, '.controlled-pipeline-rehearsal-claim');
try { fs.mkdirSync(claim); } catch (error) { if (error.code === 'EEXIST') throw Error('rehearsal_output_already_used'); throw error; }
const testFile = fileURLToPath(new URL('../test/checkout-capture-handoff.test.mjs', import.meta.url));
const result = spawnSync(process.execPath, ['--test', testFile], { env: { ...process.env, RUNNER_PROFILE: profile, SITE_SOURCE_ROOT: sourceRoot, CHECKOUT_REHEARSAL_RECEIPT: receiptPath }, encoding: 'utf8', timeout: 300000, maxBuffer: 8 * 1024 * 1024 });
fs.writeFileSync(path.join(output, 'controlled-pipeline-rehearsal-test.log'), String(result.stdout || '') + String(result.stderr || ''));
const sourceUnchanged = sha256(fs.readFileSync(currentPath)) === sha256(originalBytes) && fs.statSync(currentPath).mtimeMs === originalMtime;
if (!sourceUnchanged) throw new Error('source_changed_during_isolated_rehearsal');
if (result.status !== 0) { console.error(result.stdout, result.stderr, result.error || ''); process.exitCode = result.status || 1; }
else {
  const receipt = JSON.parse(fs.readFileSync(receiptPath));
  Object.assign(receipt, { profile, fixtureOnly: true, productionMerchantContacted: false, readOnlySourceRoot: sourceRoot, sourceAuthoritativeRecordUnchanged: true, sourceOriginalTimestampPreserved: true,
    rehearsal: 'controlled-local-compatibility-fixture-only-not-merchant-verification', simulatedWorkflowIdentityAndAcceptance: true,
    actualBrowserCaptureRecoveryTested: false, autonomousFailureInjectionScript: 'scripts/autonomous-recovery-rehearsal.mjs',
    productionAcceptance: false, productionPublicationConfirmed: false });
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
  console.log(JSON.stringify({ status: 'controlled_pipeline_fixture_rehearsal_passed', profile, receiptPath, output, sourceUnchanged, fixtureOnly: true, productionMerchantContacted: false, merchantVerification: false, ownerPublicAcceptance: false, productionPublicationConfirmed: false, githubOperations: false }));
}
