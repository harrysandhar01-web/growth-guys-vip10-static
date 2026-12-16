#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const testFile = fileURLToPath(new URL('../test/checkout-capture-handoff.test.mjs', import.meta.url));
const receipt = path.resolve(process.env.CHECKOUT_REHEARSAL_RECEIPT || process.argv[2] || 'reports/checkout-rehearsal-fixture-only.json');
if (receipt.split(path.sep).includes('public')) throw new Error('fixture_receipt_must_remain_private');
fs.mkdirSync(path.dirname(receipt), { recursive: true });
const result = spawnSync(process.execPath, ['--test', testFile], { env: { ...process.env, CHECKOUT_REHEARSAL_RECEIPT: receipt }, encoding: 'utf8', timeout: 300000, maxBuffer: 8 * 1024 * 1024 });
fs.writeFileSync(receipt.replace(/\.json$/, '') + '.test.log', String(result.stdout || '') + String(result.stderr || ''));
if (result.status !== 0) { console.error(result.stdout, result.stderr, result.error || ''); process.exitCode = result.status || 1; }
else console.log(JSON.stringify({ status: 'controlled_fixture_rehearsal_passed', receipt, merchantVerification: false, ownerPublicAcceptance: false, productionPublicationConfirmed: false, githubOperations: false }));
