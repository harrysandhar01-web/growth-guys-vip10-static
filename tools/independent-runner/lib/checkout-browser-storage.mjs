import fs from 'node:fs';
import crypto from 'node:crypto';
import { RunnerFailure } from './checkout-browser-health.mjs';

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const fail = code => { throw new RunnerFailure(code, 'durable_resume', false); };

/** Restore only this isolated observation's own guest storage, never an imported login/cookie jar. */
export function validateAnonymousStorage(storage, merchantOrigin) {
  const merchant = new URL(merchantOrigin);
  if (!storage || !Array.isArray(storage.cookies) || !Array.isArray(storage.origins)) fail('durable_browser_storage_invalid');
  for (const cookie of storage.cookies) {
    if (typeof cookie?.name !== 'string' || typeof cookie.value !== 'string' || typeof cookie.domain !== 'string'
      || cookie.domain.replace(/^\./, '').toLowerCase() !== merchant.hostname.toLowerCase()
      || typeof cookie.path !== 'string' || !cookie.path.startsWith('/')
      || /^(?:wordpress_logged_in_|wordpress_sec_|wp-postpass_|PHP_AUTH_|authorization$)/i.test(cookie.name)) fail('durable_browser_storage_scope_mismatch');
  }
  for (const origin of storage.origins) {
    if (origin?.origin !== merchant.origin || !Array.isArray(origin.localStorage)
      || origin.localStorage.some(entry => typeof entry?.name !== 'string' || typeof entry.value !== 'string')) fail('durable_browser_storage_scope_mismatch');
  }
  return storage;
}

export function storageBinding(bytes, config) {
  validateAnonymousStorage(JSON.parse(bytes.toString('utf8')), config.merchantOrigin);
  return { schemaVersion: 1, sha256: hash(bytes), merchantOrigin: config.merchantOrigin, fixture: config.fixture, isolatedAnonymous: true };
}

export function verifyStoredBrowserState(file, binding, config) {
  let bytes;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) fail('durable_browser_storage_invalid');
    bytes = fs.readFileSync(file);
    validateAnonymousStorage(JSON.parse(bytes.toString('utf8')), config.merchantOrigin);
  } catch (error) { if (error instanceof RunnerFailure) throw error; fail('durable_browser_storage_invalid'); }
  if (binding?.schemaVersion !== 1 || binding.isolatedAnonymous !== true || binding.merchantOrigin !== config.merchantOrigin
    || binding.fixture !== config.fixture || binding.sha256 !== hash(bytes)) fail('durable_browser_storage_integrity_failed');
  // Pass the checked object, not a path that could change between verification and browser creation.
  return JSON.parse(bytes.toString('utf8'));
}
