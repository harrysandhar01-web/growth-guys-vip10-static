import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { SEASONAL_CHECKPOINTS } from '../lib/supervisor-window.mjs';
import { pathToFileURL } from 'node:url';
const root = process.env.SUPERVISOR_SOURCE_ROOT
  ? pathToFileURL(process.env.SUPERVISOR_SOURCE_ROOT + '/')
  : new URL('../../../', import.meta.url);
const read=name=>fs.readFileSync(new URL(name,root),'utf8');
const central=read('.github/workflows/independent-checkout-runner.yml');
const monitor=read('.github/workflows/github-watchdog.yml');
const diagnostic=read('.github/workflows/github-watchdog-diagnostic.yml');
test('central runner keeps existing manual diagnostic choices not a second scheduled checkout',()=>{assert.match(central,/options: \[preflight, rehearsal, existing-record, catalog-only\]/);assert.doesNotMatch(central,/^  schedule:/m);assert.match(central,/RUNNER_LIVE: 'false'/);});
test('central known HTTP403 catalog mode fails safely without another merchant call',()=>{assert.doesNotMatch(central,/check-merchant-access\.mjs/);assert.match(central,/49898646532/);assert.match(central,/exit 2/);});
test('central fail-fast false keeps independent diagnostic lanes',()=>{assert.match(central,/fail-fast: false/);assert.match(central,/cancel-in-progress: false/);});
test('central diagnostics have finite timing/job timeout and always-retained safe artifacts',()=>{assert.match(central,/timeout-minutes: 5/);assert.match(central,/timeout-minutes: 25/);assert.match(central,/if: always\(\)/);assert.match(central,/retention-days: 30/);});
test('central diagnostic permissions cannot publish public records',()=>{assert.match(central,/contents: read/);assert.doesNotMatch(central,/contents: write|pages: write|id-token: write/);assert.doesNotMatch(central,/git push|deploy-pages@/);});
test('manual watchdog audit has read-only job permission and no issue, state or publisher write',()=>{const lane=monitor.slice(monitor.indexOf('  audit:'),monitor.indexOf('  monitor:'));assert.match(lane,/WATCHDOG_MODE: audit/);assert.match(lane,/contents: read/);assert.match(lane,/actions: read/);assert.doesNotMatch(lane,/issues: write|contents: write|WATCHDOG_OWNER_TOKEN/);});
test('watchdog scheduled monitoring retains explicit owner authorization and no new merchant runner',()=>{assert.match(monitor,/WATCHDOG_ENABLED: 'true'/);assert.match(monitor,/github.actor == 'harrysandhar01-web'/);assert.doesNotMatch(monitor,/vars\.GITHUB_/);assert.doesNotMatch(monitor,/playwright|check-merchant|independent-checkout-runner\.mjs/);assert.match(read('systems/v3/scripts/github-watchdog.mjs'),/env\.GITHUB_REF !== 'refs\/heads\/main'/);});
test('watchdog has exactly both UTC candidates per actual Vancouver checkpoint, not another primary checkout',()=>{const actual=[...monitor.matchAll(/cron: '([^']+)'/g)].map(m=>m[1]);assert.deepEqual(actual.sort(),Object.keys(SEASONAL_CHECKPOINTS).sort());assert.match(monitor,/Actual Vancouver time: UTC-07 after March 8, 2026/);assert.match(monitor,/no November fallback/);assert.match(monitor,/inactive ticks write timing only/);assert.doesNotMatch(monitor,/cron: '1 [45]/);});
test('nonpublishing branch diagnostic is target-specific tests without merchant credentials/browser',()=>{assert.match(diagnostic,/remediation\/watchdog-20261216/);assert.match(diagnostic,/github-watchdog\*\.test\.mjs/);assert.match(diagnostic,/contents: read/);assert.doesNotMatch(diagnostic,/secrets\.|playwright|merchant-access|git push|deploy-pages/);});

test('deployed main watchdog edits run isolated diagnostics without workflow dispatch', () => { assert.match(diagnostic, /branches: \[main, /); assert.match(diagnostic, /node --test systems\/v3\/test\/github-watchdog\*\.test\.mjs/); });
test('central monitor recovery stays disabled and CLI cannot dispatch cross-repository recovery', () => { assert.match(monitor, /WATCHDOG_RECOVERY_ENABLED: 'false'/); const cli = read('systems/v3/scripts/github-watchdog.mjs'); assert.doesNotMatch(cli, /requestOneShotRecovery|reserveRecovery|\/dispatches|rerun-failed-jobs/); assert.match(cli, /crossRepositoryDispatch: false/); });

test('push and pull-request diagnostic triggers cover timing helper, resolver and both timing test files',()=>{const pathLines=diagnostic.split('\n').filter(line=>line.trim().startsWith('paths:'));assert.equal(pathLines.length,2);for(const line of pathLines)for(const name of ['systems/v3/lib/supervisor-window.mjs','systems/v3/scripts/resolve-run-timing.mjs','systems/v3/test/supervisor-window.test.mjs','systems/v3/test/vancouver-timezone.test.mjs'])assert.ok(line.includes(name),name);});
test('diagnostic checks timing sources and executes timing integration plus active recovery wildcard tests',()=>{const run=diagnostic.slice(diagnostic.indexOf('        run: |'));for(const name of ['systems/v3/lib/supervisor-window.mjs','systems/v3/scripts/resolve-run-timing.mjs','systems/v3/test/supervisor-window.test.mjs','systems/v3/test/vancouver-timezone.test.mjs'])assert.ok(run.includes(name),name);assert.match(run,/systems\/v3\/lib\/github-\*\.mjs/);assert.match(run,/systems\/v3\/scripts\/github-\*\.mjs/);for(const name of ['github-watchdog-timing-integration.test.mjs','github-watchdog-active-recovery.test.mjs'])assert.ok(fs.existsSync(new URL(`systems/v3/test/${name}`,root)));assert.match(run,/set -euo pipefail/);});
