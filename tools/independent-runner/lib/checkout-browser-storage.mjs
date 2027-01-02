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

export function verifyStoredBrowserState(file, binding, config, decryption) {
  let bytes;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) fail('durable_browser_storage_invalid');
    bytes = fs.readFileSync(file);
    if (decryption) bytes = Buffer.from(JSON.stringify(unsealGuest(JSON.parse(bytes), decryption.secret, decryption.identity)));
    validateAnonymousStorage(JSON.parse(bytes.toString('utf8')), config.merchantOrigin);
  } catch (error) { if (error instanceof RunnerFailure) throw error; fail('durable_browser_storage_invalid'); }
  if (binding?.schemaVersion !== 1 || binding.isolatedAnonymous !== true || binding.merchantOrigin !== config.merchantOrigin
    || binding.fixture !== config.fixture || binding.sha256 !== hash(bytes)) fail('durable_browser_storage_integrity_failed');
  // Pass the checked object, not a path that could change between verification and browser creation.
  return JSON.parse(bytes.toString('utf8'));
}

// Public GitHub repositories must never receive plaintext guest cookies from the cloud browser.
function storageKey(secret) {
  if (!/^[a-f0-9]{64}$/.test(secret || '')) fail('browser_storage_key_invalid');
  return crypto.hkdfSync('sha256', Buffer.from(secret,'hex'), Buffer.alloc(0), 'checkout-guest-storage-v1', 32);
}
export function sealGuest(storage, secret, identity) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm',storageKey(secret),iv);
  cipher.setAAD(Buffer.from(identity));
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(storage)),cipher.final()]);
  return {version:1,iv:iv.toString('hex'),tag:cipher.getAuthTag().toString('hex'),data:ciphertext.toString('base64')};
}
export function unsealGuest(envelope, secret, identity) {
  try {
    if (envelope.version !== 1 || !/^[a-f0-9]{32}$/.test(envelope.tag) || !/^[a-f0-9]{24}$/.test(envelope.iv)) throw Error();
    const cipher=crypto.createDecipheriv('aes-256-gcm',storageKey(secret),Buffer.from(envelope.iv,'hex'));
    cipher.setAAD(Buffer.from(identity));
    cipher.setAuthTag(Buffer.from(envelope.tag,'hex'));
    return JSON.parse(Buffer.concat([cipher.update(Buffer.from(envelope.data,'base64')),cipher.final()]));
  } catch { fail('durable_browser_storage_integrity_failed'); }
}
