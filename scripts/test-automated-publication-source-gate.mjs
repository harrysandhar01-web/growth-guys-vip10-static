import test from 'node:test';
import assert from 'node:assert/strict';
import {classifySource} from './classify-automated-publication-source.mjs';

function fixture(profile = 'growth10') {
  const repository = `harrysandhar01-web/growth-guys-${profile}-static`;
  const run = {id: 123, repository: {full_name: repository}, head_repository: {full_name: repository}, path: '.github/workflows/automated-checkout-accept.yml', name: 'Automated checkout acceptance (nonpublishing)', status: 'completed', conclusion: 'success', head_branch: 'main', actor: {login: 'harrysandhar01-web'}, triggering_actor: {login: 'harrysandhar01-web'}, event: 'schedule', head_sha: 'a'.repeat(40)};
  return {profile, repository, runId: '123', eventName: 'workflow_run', run, inventory: {total_count: 0, artifacts: []}, jobs: {total_count: 2, jobs: [{name: 'timing', conclusion: 'success'}, {name: 'capture-and-accept', conclusion: 'skipped', steps: []}]}};
}
for (const profile of ['growth10', 'vip10']) {
  test(`${profile}: inactive scheduling tick cannot enter publication or claim verification`, () => {
    const result = classifySource(fixture(profile));
    assert.equal(result.publishReady, false);
    assert.equal(result.status, 'nonpublishing_scheduling_tick');
    assert.equal(result.merchantVerificationClaimed, false);
    assert.equal(result.publicationPerformed, false);
  });
  test(`${profile}: explicit publication with no accepted artifact fails`, () => {
    const x = fixture(profile); x.eventName = 'workflow_dispatch';
    assert.throws(() => classifySource(x), /explicit_publication_requires_accepted_artifact/);
  });
  test(`${profile}: successful diagnostic without merchant execution cannot publish`, () => {
    const x = fixture(profile); Object.assign(x.jobs.jobs[1], {conclusion: 'success', steps: [{name: 'Capture exact-code checkout safely with same-day guard', conclusion: 'skipped'}]});
    assert.equal(classifySource(x).status, 'nonpublishing_diagnostic_run');
  });
  test(`${profile}: attempted checkout without accepted evidence is a real failure`, () => {
    const x = fixture(profile); Object.assign(x.jobs.jobs[1], {conclusion: 'success', steps: [{name: 'Capture exact-code checkout safely with same-day guard', conclusion: 'success'}]});
    assert.throws(() => classifySource(x), /checkout_execution_without_accepted_artifact/);
  });
  test(`${profile}: exact successful artifact proceeds only to existing full validation`, () => {
    const x = fixture(profile); x.jobs.jobs[1].conclusion = 'success'; x.inventory = {total_count: 1, artifacts: [{id: 456, name: 'automated-checkout-acceptance', expired: false, workflow_run: {id: 123, head_sha: x.run.head_sha}}]};
    const result = classifySource(x); assert.equal(result.publishReady, true); assert.equal(result.merchantVerificationClaimed, false);
    assert.equal(result.status, 'candidate_requires_existing_full_acceptance_validation');
    x.inventory.artifacts[0].expired = true;
    assert.throws(() => classifySource(x), /exact_successful_capture_artifact_required/);
  });
  test(`${profile}: foreign source, changed SHA and incomplete inventory cannot pass`, () => {
    const x = fixture(profile); x.run.head_repository.full_name = 'other/repository';
    assert.throws(() => classifySource(x), /authenticated_successful_same_site_source_required/);
    const y = fixture(profile); y.inventory.total_count = 1;
    assert.throws(() => classifySource(y), /complete_source_inventory_required/);
    const z = fixture(profile); z.jobs.jobs[1].conclusion = 'success'; z.inventory = {total_count: 1, artifacts: [{name: 'automated-checkout-acceptance', workflow_run: {id: 123, head_sha: 'b'.repeat(40)}}]};
    assert.throws(() => classifySource(z), /exact_successful_capture_artifact_required/);
  });
}
