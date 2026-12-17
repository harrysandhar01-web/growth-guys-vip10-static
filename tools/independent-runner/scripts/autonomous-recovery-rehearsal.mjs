#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { privateOutputDirectory } from '../lib/checkout-capture-package.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const roots = { growth10: process.env.GROWTH10_SOURCE_ROOT || process.argv[2], vip10: process.env.VIP10_SOURCE_ROOT || process.argv[3] };
const output = privateOutputDirectory(process.env.REHEARSAL_OUTPUT || process.argv[4] || 'private-results/autonomous-recovery-rehearsal');
const modulePath = process.env.RUNNER_TEST_PLAYWRIGHT_MODULE || '/home/ubuntu/production-remediation-20261216/recovery/node_modules/playwright/index.mjs';
if (!fs.existsSync(modulePath)) throw Error('pinned_playwright_module_required');
for (const [profile, root] of Object.entries(roots)) {
  if (!root || !fs.existsSync(path.join(root, 'scripts/validate-checkout-evidence-v2.mjs'))) throw Error(profile + '_real_site_source_root_required');
  roots[profile] = fs.realpathSync(root);
  if (output === roots[profile] || output.startsWith(roots[profile] + path.sep)) throw Error('rehearsal_output_cannot_be_inside_real_site_source');
  const current = JSON.parse(fs.readFileSync(path.join(root, 'public/api/current-record.json')));
  if (current.code !== profile.toUpperCase()) throw Error('rehearsal_site_identity_mismatch');
}
function snapshot(root) {
  const result = {};
  function walk(dir) { for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name), stat = fs.lstatSync(file), relative = path.relative(root, file);
    if (stat.isDirectory()) walk(file);
    else if (stat.isFile()) result[relative] = { sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), mtimeMs: stat.mtimeMs };
    else result[relative] = { link: stat.isSymbolicLink() ? fs.readlinkSync(file) : 'special-file' };
  } }
  for (const dir of ['public', 'scripts', '.github']) if (fs.existsSync(path.join(root, dir))) walk(path.join(root, dir));
  return result;
}
const before = Object.fromEntries(Object.entries(roots).map(([profile, root]) => [profile, snapshot(root)]));
const claim = path.join(output, '.autonomous-rehearsal-claim');
try { fs.mkdirSync(claim); } catch (error) { if (error.code === 'EEXIST') throw Error('rehearsal_output_already_used'); throw error; }
const receiptPath = path.join(output, 'autonomous-recovery-rehearsal-receipt.json');
console.log(JSON.stringify({ event: 'autonomous_recovery_rehearsal_started', fixtureOnly: true, productionMerchantContacted: false, output }));
const run = spawnSync(process.execPath, ['--test', '--test-concurrency=1', path.join(here, '../test/autonomous-recovery-rehearsal.test.mjs')], {
  env: { ...process.env, RUNNER_TEST_PLAYWRIGHT_MODULE: modulePath, GROWTH10_SOURCE_ROOT: roots.growth10, VIP10_SOURCE_ROOT: roots.vip10, AUTONOMOUS_RECOVERY_RECEIPT: receiptPath, AUTONOMOUS_RECOVERY_EVIDENCE_DIR: path.join(output, 'private-fixture-originals') },
  encoding: 'utf8', timeout: 900000, maxBuffer: 32 * 1024 * 1024
});
fs.writeFileSync(path.join(output, 'autonomous-recovery-rehearsal-test.log'), String(run.stdout || '') + String(run.stderr || ''));
const sourceUnchanged = Object.entries(roots).every(([profile, root]) => JSON.stringify(snapshot(root)) === JSON.stringify(before[profile]));
const receipt = fs.existsSync(receiptPath) ? JSON.parse(fs.readFileSync(receiptPath)) : { fixtureOnly: true, productionMerchantContacted: false, scenarios: [] };
Object.assign(receipt, { status: run.status === 0 && sourceUnchanged && receipt.scenarioCount === 9 ? 'all_nine_isolated_fixture_scenarios_passed_not_production_acceptance' : 'isolated_fixture_rehearsal_failed', testsExitCode: run.status, processError: run.error?.message || null, realSourceTreesUnchangedIncludingOriginalTimestamps: sourceUnchanged, readOnlySourceRoots: roots, playwrightModule: modulePath, productionMerchantContacted: false, fixtureOnly: true });
fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
console.log(JSON.stringify({ status: receipt.status, receiptPath, fixtureOnly: true, productionMerchantContacted: false, sourceUnchanged, scenarioCount: receipt.scenarioCount || 0 }));
process.exitCode = receipt.status.startsWith('all_nine') ? 0 : 1;
