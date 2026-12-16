import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { notificationTestMain } from '../scripts/test-watchdog-notification.mjs';
import { SafeApiError } from '../lib/github-watchdog-storage.mjs';
import { OWNER, SUPERVISOR } from '../lib/github-watchdog.mjs';
const env = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: SUPERVISOR, GITHUB_REF: 'refs/heads/main', GITHUB_ACTOR: OWNER, GITHUB_RUN_ID: '99' };
const clock = () => '2026-12-16T23:24:00.000Z';
async function isolated(fn) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notification-cli-')); try { await fn(path.join(dir, 'receipt.json')); } finally { fs.rmSync(dir, { recursive: true, force: true }); } }
test('failed private-state setup retains original safe failure receipt and never posts', async () => isolated(async output => { let posts = 0; const r = await notificationTestMain(env, { clock, output, apiOverride: async () => posts++, storeOverride: { read: async () => { throw new SafeApiError(404, 'GET'); } } }); assert.equal(r.failed, true); assert.equal(posts, 0); assert.equal(r.receipt.error, 'github_API_404_GET'); assert.equal(r.receipt.stage, 'private-state-read'); assert.equal(r.receipt.statePersisted, false); assert.deepEqual(JSON.parse(fs.readFileSync(output)), r.receipt); }));
test('missing runtime token retains setup blocker without reading a credential', async () => isolated(async output => { const r = await notificationTestMain(env, { clock, output }); assert.equal(r.receipt.error, 'github_token_missing'); assert.equal(r.failed, true); assert.equal(fs.existsSync(output), true); }));
test('successful issue creation remains owner-receipt unconfirmed with durable state writes', async () => isolated(async output => { let writes = 0; const r = await notificationTestMain(env, { clock, output, apiOverride: async () => ({ number: 8, html_url: `https://github.com/${SUPERVISOR}/issues/8` }), storeOverride: { read: async () => ({ schemaVersion: 1, profile: 'vip10', incidents: {}, notifications: [], recurringFailures: {} }), write: async () => writes++ } }); assert.equal(r.failed, false); assert.equal(writes, 2); assert.equal(r.receipt.ownerReceived, false); assert.equal(r.receipt.statePersisted, true); assert.equal(r.receipt.merchantContacted, false); }));
test('controlled notification gate forbids non-owner execution', async () => isolated(async output => { await assert.rejects(notificationTestMain({ ...env, GITHUB_ACTOR: 'unapproved' }, { clock, output }), /real_owner_main/); assert.equal(fs.existsSync(output), false); }));
