import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diagnoseSiteRecovery } from '../scripts/diagnose-site-recovery.mjs';

for (const profile of ['growth10', 'vip10']) {
  test(profile + ': existing-engine diagnostic proves isolated scoped permissions, never merchant or publication', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'site-diagnostic-'));
    try {
      const repository = `harrysandhar01-web/growth-guys-${profile}-static`, sha = 'a'.repeat(40);
      const event = path.join(root, 'event.json'), output = path.join(root, 'receipt.json');
      fs.writeFileSync(event, JSON.stringify({ inputs: { mode: 'recovery-diagnostic' } }));
      const env = { RUNNER_PROFILE: profile, GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: repository, GITHUB_REF: 'refs/heads/main', GITHUB_ACTOR: 'harrysandhar01-web', GITHUB_SHA: sha, GITHUB_RUN_ID: '12345', GITHUB_EVENT_PATH: event, RECOVERY_RECEIPT: output, GITHUB_OUTPUT: path.join(root, 'outputs') };
      const calls = []; let posted = false;
      const api = async (endpoint, options = {}) => {
        calls.push({ endpoint, options });
        assert.ok(endpoint.startsWith(`repos/${repository}/`));
        if (endpoint.endsWith('/actions/runs/12345')) return { id: 12345, repository: { full_name: repository }, head_repository: { full_name: repository }, head_sha: sha, actor: { login: env.GITHUB_ACTOR }, triggering_actor: { login: env.GITHUB_ACTOR }, head_branch: 'main', path: '.github/workflows/automated-checkout-accept.yml', event: 'workflow_dispatch' };
        if (endpoint.endsWith('/git/refs')) {
          assert.match(options.body.ref, /^refs\/heads\/automation-diagnostics\//);
          if (posted) throw Object.assign(Error('test-only duplicate'), { status: 422 });
          posted = true; return { ref: options.body.ref, object: { sha } };
        }
        if (endpoint.includes('/git/ref/')) return { ref: `refs/heads/automation-diagnostics/${profile}/12345`, object: { sha } };
        if (endpoint.endsWith('/dispatches')) { assert.deepEqual(options.body, { ref: 'main', inputs: { mode: 'preflight' } }); return {}; }
        throw Error('unexpected_fixture_endpoint');
      };
      const collect = async () => { throw Object.assign(Error('fixture inventory unavailable'), { status: 403 }); };
      const receipt = await diagnoseSiteRecovery(env, { apiOverride: api, collect, clock: () => '2026-12-17T00:00:00Z' });
      assert.equal(receipt.checks.contentsWrite.status, 'real_atomic_ref_created_and_read_back');
      assert.equal(receipt.checks.duplicateReservation.status, 'real_duplicate_rejected');
      assert.equal(receipt.checks.inventory.status, 'blocked');
      assert.equal(receipt.checks.actionsWrite.status, 'real_safe_preflight_dispatch_API_accepted_execution_unconfirmed');
      for (const key of ['merchantContacted', 'productionRecordsModified', 'publicationRequested', 'ownerReceived', 'productionAcceptance']) assert.equal(receipt[key], false);
      assert.equal(calls.filter(x => x.endpoint.endsWith('/dispatches')).length, 1);
      assert.ok(calls.every(x => !/automation-recovery|automated-checkout-publish|rerun/.test(x.endpoint + JSON.stringify(x.options))));
      assert.equal(fs.readFileSync(env.GITHUB_OUTPUT, 'utf8'), 'should_run=false\n');
      assert.deepEqual(JSON.parse(fs.readFileSync(output)), receipt);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
}

test('diagnostic missing owner authorization rejects before any API request', async () => {
  let calls = 0;
  await assert.rejects(diagnoseSiteRecovery({}, { apiOverride: async () => { calls++; } }), /owner_same_site_main_diagnostic_required/);
  assert.equal(calls, 0);
});
