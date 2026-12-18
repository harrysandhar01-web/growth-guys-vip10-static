import { createHash } from 'node:crypto';
import { RunnerFailure } from './checkout-browser-health.mjs';

export const cloudKind = 'cloud_playwright';
export const cloudContext = 'GitHub Actions with isolated anonymous cloud Playwright browser';
export const digest = value => createHash('sha256').update(value).digest('hex');

export function browserConnection(env, profile, host) {
  const endpoint = env.CHECKOUT_BROWSER_ENDPOINT;
  const token = env.CHECKOUT_BROWSER_TOKEN;
  let url;
  try { url = new URL(endpoint); } catch {}
  if (!url || url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash
    || url.href !== endpoint || url.pathname !== '/' + profile || host?.kind !== cloudKind
    || digest(endpoint) !== host.endpointSha256 || !/^[a-f0-9]{64}$/.test(token || '')) {
    throw new RunnerFailure('cloud_browser_binding_invalid', 'browser_startup');
  }
  return {endpoint, token};
}

// Only the scheduled, authorized cloud route may consume the remote secret.
// The controlled rehearsal uses a local test service and a loopback merchant.
export async function openBrowser(chromium, env, profile, config) {
  const access = config.merchantAccess;
  let host = access?.executionHost;
  if (config.fixture && env.TEST_BROWSER_ENDPOINT) {
    if (!new RegExp('^wss://127[.]0[.]0[.]1:[0-9]+/' + profile + '$').test(env.TEST_BROWSER_ENDPOINT))
      throw new RunnerFailure('fixture_browser_must_be_loopback', 'browser_startup');
    host = { kind: cloudKind, endpointSha256: digest(env.TEST_BROWSER_ENDPOINT) };
    env = { CHECKOUT_BROWSER_ENDPOINT: env.TEST_BROWSER_ENDPOINT, CHECKOUT_BROWSER_TOKEN: env.TEST_BROWSER_TOKEN };
  } else if (!config.fixture && !access?.authorized) {
    throw new RunnerFailure('merchant_approval_required', 'browser_startup');
  }
  if (host?.kind !== cloudKind) {
    if (!config.fixture && !['github_hosted','github_self_hosted'].includes(host?.kind))
      throw new RunnerFailure('unknown_browser_route', 'browser_startup');
    return chromium.launch({headless:true});
  }
  const {endpoint,token} = browserConnection(env,profile,host);
  try {
    return await chromium.connect(endpoint, {timeout:20000, headers:{Authorization:'Bearer '+token}});
  } catch (error) {
    // Never log Playwright transport errors, which may include connection details.
    const transient = /ECONNREFUSED|ECONNRESET|ETIMEDOUT|Timeout .* exceeded/.test(error.message);
    throw new RunnerFailure(transient ? 'cloud_browser_temporarily_unavailable' : 'cloud_browser_connection_denied', 'browser_startup', transient);
  }
}
