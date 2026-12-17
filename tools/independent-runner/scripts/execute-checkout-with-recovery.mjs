import fs from 'node:fs';
import path from 'node:path';
import { runCheckout } from './independent-checkout-runner.mjs';

export async function executeWithRecovery(env = process.env, execute = runCheckout, wait = ms => new Promise(resolve => setTimeout(resolve, ms))) {
  const output = path.resolve(env.RUNNER_OUTPUT || `private-results/${env.RUNNER_PROFILE}/recovery`);
  fs.mkdirSync(output, { recursive: true });
  // This output contains originals, not a replaceable cache. Never rerun in it.
  const claim = path.join(output, '.controlled-recovery-claim');
  const receiptPath = path.join(output, 'controlled-recovery-receipt.json');
  if (fs.existsSync(receiptPath) || fs.readdirSync(output).some(name => /^recovery-call-\d+-original-receipt\.json$/.test(name))) throw Error('recovery_output_already_used');
  try { fs.mkdirSync(claim); } catch (error) { if (error.code === 'EEXIST') throw Error('recovery_output_already_used'); throw error; }
  const maxCalls = 6;
  const attempts = [];
  let result;
  for (let call = 1; call <= maxCalls; call++) {
    const startedAt = new Date().toISOString();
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
    const receipt = { schemaVersion: 2, profile: env.RUNNER_PROFILE, dateKey: env.RUNNER_DATE || null, maxControlledCalls: maxCalls, attempts, status: result.status, originalStatePreserved: true, merchantObservationClaimed: result.checkoutVerified === true, acceptancePerformed: false, publicationPerformed: false };
    fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
    console.log(JSON.stringify({ event: 'controlled_recovery', ...entry }));
    if (result.exitCode === 0 || result.exitCode === 2 || result.stage === 'capture_in_progress' || result.originalObservationRequiresReview === true) return result;
    const reason = result.reason || '';
    const hardStop = /security|challenge|unauthorized|forbidden|permission|source_required|mismatch|integrity|facts_incomplete|state_changed|not_blank|unconfirmed|attempt_budget|http_(?:400|401|403|404|405|410|422)|Cannot find package|ERR_MODULE_NOT_FOUND/i.test(reason);
    const retryable = result.retryable ?? /timeout|timed out|navigation|page closed|browser.*(?:closed|disconnected|crash)|ECONNRESET|ECONNREFUSED|net::ERR|fetch failed|http_(?:429|5\d\d)|coupon_(?:control|apply_control)_missing|merchant_state_update_timeout/i.test(reason);
    if (hardStop || !retryable || call === maxCalls) return result;
    await wait(Math.min(3000 * 2 ** (call - 1), 15000));
  }
  return result;
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  executeWithRecovery().then(result => { process.exitCode = result.exitCode; }).catch(error => { console.error(error.stack || error); process.exitCode = 1; });
}
