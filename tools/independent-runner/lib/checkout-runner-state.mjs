import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { localDate } from './checkout-runner-integrity.mjs';

export const fileHash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export function atomicJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(temp, file);
}
export function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
export function openState(root, profile, dateKey) {
  if (!['vip10', 'growth10'].includes(profile) || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw Error('state_identity_invalid');
  const directory = path.resolve(root, profile, dateKey);
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = path.join(directory, '.runner-lock');
  try { fs.mkdirSync(lock); } catch (e) { if (e.code === 'EEXIST') throw Error('site_day_runner_already_locked'); throw e; }
  fs.writeFileSync(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
  const ledgerPath = path.join(directory, 'attempt-ledger.json');
  let ledger;
  try {
    ledger = fs.existsSync(ledgerPath) ? readJson(ledgerPath) : { schemaVersion: 2, profile, dateKey, stage: 'ready', attempts: [], terminal: false };
    if (ledger.profile !== profile || ledger.dateKey !== dateKey || !Array.isArray(ledger.attempts)) throw Error('attempt_ledger_identity_mismatch');
  } catch (e) { fs.rmSync(lock, { recursive: true, force: true }); throw e; }
  return {
    directory, ledgerPath, ledger, evidenceRoot: path.join(directory, 'evidence'),
    save() { ledger.updatedAt = new Date().toISOString(); atomicJson(ledgerPath, ledger); },
    close() { fs.rmSync(lock, { recursive: true, force: true }); },
  };
}
export function recordRows(value) {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.records)) return value.records;
  if (Array.isArray(value?.events)) return value.events;
  if (value?.current && typeof value.current === 'object') return [value.current];
  return value && typeof value === 'object' ? [value] : [];
}
export function recordAccepted(row, code, dateKey) {
  return row?.code === code && ['Verified at Checkout', 'Verified at checkout', 'accepted'].includes(row.status)
    && localDate(row.observed_at || row.observedAt || row.checkedAt) === dateKey;
}
export function verifyLaneRows(rows, profile, code) {
  for (const row of rows) {
    if (row.code !== code || (row.profileId && row.profileId !== profile) || (row.profile && row.profile !== profile)) throw Error('current_record_site_mismatch');
  }
}
export function productKey(url) {
  try { const u = new URL(url); return u.origin + u.pathname.replace(/\/+$/, '').toLowerCase(); } catch { return null; }
}
export function rotationOrder(candidates, rows) {
  const accepted = rows.filter(r => ['Verified at Checkout', 'Verified at checkout', 'accepted'].includes(r.status))
    .sort((a, b) => Date.parse(b.observed_at || b.observedAt || b.checkedAt) - Date.parse(a.observed_at || a.observedAt || a.checkedAt));
  const previous = accepted[0];
  const lastUsed = c => {
    const row = accepted.find(r => productKey(r.productUrl || r.product_url) === productKey(c.url)
      || (c.name && String(r.productName || r.product_name || r.lineItems?.[0]?.name).toLowerCase() === c.name.toLowerCase()));
    return row ? Date.parse(row.observed_at || row.observedAt || row.checkedAt) : 0;
  };
  const isPrevious = c => previous && (productKey(previous.productUrl || previous.product_url) === productKey(c.url)
    || (c.name && String(previous.productName || previous.product_name || previous.lineItems?.[0]?.name).toLowerCase() === c.name.toLowerCase()));
  return [...candidates].sort((a, b) => Number(Boolean(isPrevious(a))) - Number(Boolean(isPrevious(b))) || lastUsed(a) - lastUsed(b));
}
export function eligiblePackage(pkg, root) {
  if (pkg?.checkoutVerified !== true || pkg?.handoffEligible !== true || pkg?.evidence?.kind !== 'original-screenshot') return false;
  try {
    for (const entry of [pkg.evidence, pkg.structuredObservation, pkg.sourceHtml, ...(pkg.productSourceHtml ? [pkg.productSourceHtml] : [])]) {
      if (!entry?.path || path.basename(entry.path) !== entry.path || fileHash(path.join(root, entry.path)) !== entry.sha256) return false;
    }
    return true;
  } catch { return false; }
}
export function receiptAccepted(receipt, ledger, code) {
  return receipt?.accepted === true && receipt.profileId === ledger.profile && receipt.code === code
    && receipt.dateKey === ledger.dateKey && receipt.packageSha256 === ledger.packageSha256
    && Number.isFinite(Date.parse(receipt.acceptedAt));
}
