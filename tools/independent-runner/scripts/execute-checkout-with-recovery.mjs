#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { runCheckout } from './independent-checkout-runner.mjs';
import { atomicJson, readJson } from '../lib/checkout-runner-state.mjs';
export { recoverCheckoutStage, executeIndependentRecoveryLanes } from '../lib/checkout-stage-recovery.mjs';

export async function executeWithRecovery(env = process.env, execute = runCheckout, wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const output = path.resolve(env.RUNNER_OUTPUT || `private-results/${env.RUNNER_PROFILE}/recovery`);
  fs.mkdirSync(output, { recursive: true, mode: 0o700 });
  // This output contains originals, not a replaceable cache. Never rerun in it.
  const claim = path.join(output, '.controlled-recovery-claim');
  const receiptPath = path.join(output, 'controlled-recovery-receipt.json');
  if (fs.existsSync(receiptPath) || fs.readdirSync(output).some(name => /^recovery-call-\d+-original-receipt\.json$/.test(name))) throw Error('recovery_output_already_used');
  try { fs.mkdirSync(claim); } catch (error) { if (error.code === 'EEXIST') throw Error('recovery_output_already_used'); throw error; }
  const maxCalls = 6;
  const attempts = [];
  // The site's stable state survives output/job changes. Reserve before execution,
  // so a crash cannot reset a bounded retry budget. Never break an active lock.
  let budgetPath, laneLock, budget;
  if (env.RUNNER_STATE_DIR && env.RUNNER_PROFILE && env.RUNNER_DATE) {
    if (!['vip10', 'growth10'].includes(env.RUNNER_PROFILE) || !/^\d{4}-\d{2}-\d{2}$/.test(env.RUNNER_DATE)) throw Error('recovery_state_identity_invalid');
    const calendarDate = new Date(env.RUNNER_DATE + 'T12:00:00Z');
    if (!Number.isFinite(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== env.RUNNER_DATE) throw Error('recovery_state_identity_invalid');
    const directory = path.resolve(env.RUNNER_STATE_DIR, env.RUNNER_PROFILE, env.RUNNER_DATE);
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    laneLock = path.join(directory, '.controlled-recovery-lock');
    try { fs.mkdirSync(laneLock); } catch (error) { if (error.code === 'EEXIST') throw Error('site_day_recovery_already_locked'); throw error; }
    budgetPath = path.join(directory, 'controlled-recovery-budget.json');
  }
  try {
    budget = budgetPath && fs.existsSync(budgetPath) ? readJson(budgetPath) : { profile: env.RUNNER_PROFILE, dateKey: env.RUNNER_DATE, callsReserved: 0 };
    if (budget.profile !== env.RUNNER_PROFILE || budget.dateKey !== env.RUNNER_DATE || !Number.isInteger(budget.callsReserved) || budget.callsReserved < 0 || budget.callsReserved > maxCalls) throw Error('recovery_budget_integrity_mismatch');
    let result;
    for (let call = 1; call <= maxCalls; call++) {
      // A completed handoff/accepted/terminal ledger can still be exported without
      // opening a browser, even when the observation retry budget is spent.
      const ledgerPath = budgetPath && path.join(path.dirname(budgetPath), 'attempt-ledger.json');
      const ledger = ledgerPath && fs.existsSync(ledgerPath) ? readJson(ledgerPath) : null;
      const retainedStop = ledger && (['accepted', 'handoff_ready', 'capture_in_progress'].includes(ledger.stage) || ledger.terminal === true);
      if (budget.callsReserved >= maxCalls && !retainedStop) {
        result = { exitCode: 2, status: 'terminal_stop', reason: 'controlled_recovery_budget_exhausted', retryable: false, handoffEligible: false };
        atomicJson(receiptPath, { schemaVersion: 2, profile: env.RUNNER_PROFILE, dateKey: env.RUNNER_DATE || null, maxControlledCalls: maxCalls, attempts, status: result.status, reason: result.reason, originalStatePreserved: true, acceptancePerformed: false, publicationPerformed: false });
        return result;
      }
      const startedAt = new Date().toISOString();
      if (!retainedStop) { budget.callsReserved++; if (budgetPath) atomicJson(budgetPath, budget); }
      try { result = await execute(env); }
      catch (error) { result = { exitCode: 1, status: 'dependency_or_guard_failure', reason: String(error.message || error) }; }
      const entry = { call, startedAt, completedAt: new Date().toISOString(), status: result.status, stage: result.stage || null, exitCode: result.exitCode, reason: result.reason || null, attemptsUsed: result.attemptsUsed ?? null };
      attempts.push(entry);
      const original = path.join(output, 'runner-receipt.json');
      if (fs.existsSync(original)) {
        const destination = path.join(output, `recovery-call-${call}-original-receipt.json`);
        fs.copyFileSync(original, destination, fs.constants.COPYFILE_EXCL);
        const stat = fs.statSync(original); fs.utimesSync(destination, stat.atime, stat.mtime);
      }
      const receipt = { schemaVersion: 2, profile: env.RUNNER_PROFILE, dateKey: env.RUNNER_DATE || null, maxControlledCalls: maxCalls, durableCallsReserved: budget.callsReserved, attempts, status: result.status, originalStatePreserved: true, merchantObservationClaimed: env.RUNNER_FIXTURE !== 'true' && result.checkoutVerified === true, fixtureOnly: env.RUNNER_FIXTURE === 'true', acceptancePerformed: false, publicationPerformed: false };
      atomicJson(receiptPath, receipt);
      console.log(JSON.stringify({ event: 'controlled_recovery', ...entry }));
      if (result.exitCode === 0 || result.exitCode === 2 || result.stage === 'capture_in_progress' || result.originalObservationRequiresReview === true) return result;
      const reason = result.reason || '';
      const hardStop = /security|challenge|unauthorized|forbidden|permission|source_required|mismatch|integrity|facts_incomplete|state_changed|not_blank|unconfirmed|attempt_budget|budget_exhausted|already_locked|http_(?:400|401|403|404|405|410|422|429)|Cannot find package|ERR_MODULE_NOT_FOUND/i.test(reason);
      const retryable = result.retryable ?? /timeout|timed out|navigation|page closed|browser.*(?:closed|disconnected|crash)|ECONNRESET|ECONNREFUSED|net::ERR|fetch failed|http_5\d\d|merchant_(?:dns_failure|network_failure|essential_elements_unavailable)|coupon_(?:control|apply_control)_missing|merchant_state_update_timeout/i.test(reason);
      if (hardStop || !retryable || call === maxCalls) return result;
      await wait(Math.min(3000 * 2 ** (call - 1), 15000));
    }
    return result;
  } finally { if (laneLock) fs.rmSync(laneLock, { recursive: true, force: true }); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  executeWithRecovery().then(result => { process.exitCode = result.exitCode; }).catch(error => { console.error(error.stack || error); process.exitCode = 1; });
}
