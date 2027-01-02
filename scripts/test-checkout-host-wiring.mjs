import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

test('checkout receives the same image selected by the validated hosted route', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/automated-checkout-accept.yml', import.meta.url), 'utf8');
  const capture = workflow.split('\n  capture-and-accept:\n')[1];
  assert.ok(capture.includes('    runs-on: ${{ fromJSON(needs.timing.outputs.runs_on) }}\n'));
  const step = capture.split('\n      - ').find(block =>
    block.includes('run: node tools/independent-runner/scripts/execute-checkout-with-recovery.mjs'));
  assert.ok(step, 'checkout step missing');
  assert.ok(step.includes("          APPROVED_RUNNER_IMAGE: ${{ needs.timing.outputs.access_ready == 'true' && runner.environment == 'github-hosted' && fromJSON(needs.timing.outputs.runs_on)[0] || '' }}\n"),
    'pass the selected label only for an authorized GitHub-hosted job');
  const hostGuard = capture.split('\n      - ').find(block => block.includes('manual-live-identity.mjs verify-host'));
  assert.equal(workflow.match(/APPROVED_RUNNER_IMAGE:/g)?.length, hostGuard ? 2 : 1);
  if (hostGuard) {
    assert.ok(hostGuard.includes("          APPROVED_RUNNER_IMAGE: ${{ needs.timing.outputs.access_ready == 'true' && runner.environment == 'github-hosted' && fromJSON(needs.timing.outputs.runs_on)[0] || '' }}\n"));
    assert.ok(capture.indexOf('manual-live-identity.mjs verify-host') < capture.indexOf('      - name: Install independently hosted anonymous browser'));
  }
});

if (process.env.GITHUB_ACTIONS === 'true') {
  test('GitHub supplies the actual host fields used by the checkout policy', () => {
    assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
    assert.equal(process.env.RUNNER_OS, 'Linux');
    assert.equal(process.env.RUNNER_ARCH, 'X64');
    assert.ok(process.env.RUNNER_NAME);
  });
}

import { retainScreenshot } from '../tools/independent-runner/lib/checkout-runner-integrity.mjs';
import { captureAttemptAllowed } from '../tools/independent-runner/lib/supervisor-policy.mjs';
import { testPng } from '../tools/independent-runner/test/fixtures/screenshot-png.mjs';

for (const [scenario, success, expected] of [
  ['first valid capture', 1, 1],
  ['six transient failures', 7, 7],
  ['exhausted budget', 8, 7],
  ['security challenge', null, 1]
]) test('VIP10 same-page screenshots stop after ' + scenario, async t => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/automated-checkout-accept.yml', import.meta.url), 'utf8');
  const capture = workflow.split('\n  capture-and-accept:\n')[1];
  const maxAttempts = Number(capture.match(/^      SCREENSHOT_RETRIES: '(\d+)'$/m)?.[1]);
  assert.equal(maxAttempts, 7);
  assert.match(capture, /^      SITE_ATTEMPT_LIMIT: '6'$/m);
  const outputRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'growth10-capture-'));
  t.after(() => fs.rmSync(outputRoot, { recursive: true, force: true }));
  let calls = 0;
  const attempts = [];
  const page = {
    async screenshot({ path: file }) {
      calls++;
      assert.equal(attempts.at(-1), calls);
      if (success === null) throw Error('security_challenge');
      if (calls < success) throw Error('temporary screenshot timeout');
      fs.writeFileSync(file, testPng());
    }
  };
  const result = retainScreenshot({ page, outputRoot, maxAttempts, allowed: captureAttemptAllowed,
    onAttempt: n => attempts.push(n), log() {}, delay: async () => {} });
  if (success === null) await assert.rejects(result, /security_challenge/);
  else if (success > maxAttempts) assert.equal(await result, null);
  else assert.equal((await result).path, path.join(outputRoot, 'checkout-' + success + '.png'));
  assert.equal(calls, expected);
  assert.equal(attempts.length, expected);
});

test('a competing original retained during validation is never overwritten', async t => {
  const outputRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-'));
  t.after(() => fs.rmSync(outputRoot, {recursive:true, force:true}));
  const file = path.join(outputRoot, 'checkout-7.png');
  const original = testPng();
  let calls = 0;
  await assert.rejects(retainScreenshot({
    outputRoot, maxAttempts:7, startAttempt:7, allowed:()=>true, log:()=>{},
    validateFacts:async()=>fs.writeFileSync(file, original),
    page:{screenshot:async()=>{ calls++; fs.writeFileSync(file, 'replacement'); }}
  }), /original_screenshot_collision/);
  assert.equal(calls, 0);
  assert.deepEqual(fs.readFileSync(file), original);
});

test('capture waits for durable attempt and refuses bytes changed during final inspection', async t => {
  const outputRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-'));
  t.after(() => fs.rmSync(outputRoot, {recursive:true, force:true}));
  let saved = false, checks = 0, calls = 0;
  const file = path.join(outputRoot, 'checkout-1.png');
  await assert.rejects(retainScreenshot({
    outputRoot, maxAttempts:7, allowed:()=>true, log:()=>{}, delay:async()=>{},
    onAttempt:async()=>{ await new Promise(resolve=>setImmediate(resolve)); saved=true; },
    validateFacts:async()=>{ if (++checks===2) fs.writeFileSync(file, 'changed'); },
    page:{screenshot:async()=>{
      calls++;
      assert.ok(saved);
      assert.equal(fs.statSync(file).mode & 0o077, 0);
      fs.writeFileSync(file, testPng());
    }}
  }), /original_screenshot_collision/);
  assert.equal(calls, 1);
  assert.equal(checks, 2);
});

import { recheckManualCapture } from '../tools/independent-runner/lib/manual-live-identity.mjs';

for (const profile of ['growth10', 'vip10']) {
  test(profile + ': prevent manual browser replay after admission while preserving handoff', async () => {
    const repository = 'harrysandhar01-web/growth-guys-' + profile + '-static';
    const identity = { profile, repository, dateKey: '2026-12-28' };
    const root = 'repos/' + repository;
    const base = root + '/git/ref/heads/automation-recovery/' + profile + '/2026-12-28/';
    const check = (claim, observed = '2026-12-28T04:01:00Z') => recheckManualCapture(identity, async (url, options) => {
      assert.equal(options, undefined);
      if (url === root + '/contents/public/api/current-record.json?ref=main') {
        const bytes = Buffer.from(JSON.stringify({ code: profile.toUpperCase(), observed_at: observed, status: 'Verified at checkout' }));
        return { encoding: 'base64', size: bytes.length, content: bytes.toString('base64') };
      }
      assert.ok([base + 'missed-run-0', base + 'manual-publication'].includes(url));
      if (url === base + claim) return { ref: claim };
      throw Object.assign(Error('lookup failure'), { status: claim === 'unknown' ? 503 : 404 });
    });
    await check('none');
    await assert.rejects(check('missed-run-0'), /scheduled_date_already_reserved/);
    await assert.rejects(check('manual-publication'), /publication_already_reserved/);
    await assert.rejects(check('unknown'), /lookup failure/);
    await assert.rejects(check('none', '2026-12-29T04:01:00Z'), /accepted_since_admission/);
    const cli = fs.readFileSync(new URL('../tools/independent-runner/scripts/manual-live-identity.mjs', import.meta.url), 'utf8');
    assert.match(cli, /if \(action === 'verify-host'\) \{[^}]*await recheckManualCapture/);
  });
}

import '../tools/independent-runner/test/checkout-merchant-access.test.mjs';
