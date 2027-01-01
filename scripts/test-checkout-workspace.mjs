import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const receipt = 'operations/accepted-checkout.json';

test('new acceptance has a fresh output slot and preserves the owner receipt', t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'receipt-test-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const output = path.join(temp, 'job-output');
  const original = fs.readFileSync(receipt);
  const prepare = sha => spawnSync('bash', ['scripts/prepare-checkout-workspace.sh'], {
    env: { ...process.env, GITHUB_SHA: sha, GITHUB_OUTPUT: output, RUNNER_TEMP: temp },
    encoding: 'utf8'
  });

  assert.notEqual(prepare('0'.repeat(40)).status, 0);
  assert.ok(!fs.existsSync(output));
  const result = prepare(revision);
  assert.equal(result.status, 0, result.stderr);
  const root = fs.readFileSync(output, 'utf8').trim().match(/^root=(.+)$/)[1];
  assert.equal(path.dirname(root), temp);
  for (const file of ['public/api/current-record.json', 'scripts/accept-checkout-evidence.mjs']) {
    assert.deepEqual(fs.readFileSync(path.join(root, file)), execFileSync('git', ['show', revision + ':' + file]));
  }
  assert.ok(!fs.existsSync(path.join(root, 'operations/automated-checkout')));
  const fresh = path.join(root, receipt);
  fs.writeFileSync(fresh, 'test only', { flag: 'wx' });
  assert.throws(() => fs.writeFileSync(fresh, 'duplicate', { flag: 'wx' }), { code: 'EEXIST' });
  assert.deepEqual(fs.readFileSync(receipt), original);
});

test('handoff, acceptance and only the three artifact paths share one private root', () => {
  const workflow = fs.readFileSync('.github/workflows/automated-checkout-accept.yml', 'utf8');
  const root = '${{ steps.acceptance_workspace.outputs.root }}';
  const steps = workflow.split('\n      - ');
  const prepare = steps.findIndex(s => s.includes('id: acceptance_workspace'));
  assert.ok(prepare > 0 && steps[prepare].includes('run: bash scripts/prepare-checkout-workspace.sh'));
  for (const stage of ['handoff', 'acceptance']) {
    const index = steps.findIndex(s => s.includes('execute-checkout-stage-with-recovery.mjs ' + stage));
    assert.ok(index > prepare && steps[index].includes('SITE_SOURCE_ROOT: ' + root));
  }
  const upload = steps.find(s => s.includes('name: automated-checkout-acceptance\n'));
  const paths = upload.split('path: |\n')[1].split('          retention-days:')[0];
  assert.deepEqual(paths.trim().split(/\s*\n\s*/), [
    root + '/' + receipt, root + '/operations/automated-checkout/',
    root + '/${{ steps.handoff.outputs.evidence_directory }}/'
  ]);
});

test('VIP10 can capture immediately without another site publishing first', () => {
  const workflow = fs.readFileSync('.github/workflows/automated-checkout-accept.yml', 'utf8');
  const capture = workflow.indexOf('- name: Capture exact-code checkout safely with same-day guard');
  assert.ok(capture > 0);
  const before = workflow.slice(0, capture);
  assert.doesNotMatch(before, /growth10|\bsleep\s+\d/i);
  assert.match(before, /needs\.timing\.outputs\.access_ready != 'true' && steps\.exact_state\.outputs\.handoff_only != 'true'/);
  assert.match(before, /SCREENSHOT_RETRIES: '7'/);
  assert.deepEqual([...before.matchAll(/- cron: '([^']+)'/g)].map(m => m[1]), ['1 4 * * *', '1 5 * * *']);
});
