export class RunnerFailure extends Error {
  constructor(code, stage, retryable = false) {
    super(code); this.code = code; this.failureStage = stage; this.retryable = retryable;
  }
}
export function merchantBlocked(status, text) {
  return [401,403,429].includes(status) || /captcha|access denied|security check|verify you are human|just a moment|cf-chl-|cloudflare ray id/i.test(String(text));
}
function accessDenied(error) {
  const message = String(error?.message || error);
  const status = error?.status ?? error?.statusCode ?? error?.response?.status;
  return merchantBlocked(typeof status === 'string' ? Number(status) : status, message) ||
    /(?:http(?:\/\d(?:\.\d)?)?|status(?: code)?)[\s:_=-]+(?:401|403|429)\b|access[_-]denied|forbidden|too many requests|unauthorized/i.test(message);
}
export function classifyBrowserFailure(error, stage = 'browser_operation', event = null) {
  // A denial can arrive alongside a timeout or disconnection.
  if (accessDenied(error) || (error?.cause && accessDenied(error.cause))) {
    return new RunnerFailure('merchant_security_or_access_challenge', stage, false);
  }
  if (error instanceof RunnerFailure) return error;
  const text = String(error?.message || error);
  const failure = (code, retryable) => new RunnerFailure(code, stage, retryable);
  if (event === 'crash' || /page crashed|browser.*crash/i.test(text)) return failure('browser_process_crash', true);
  if (event === 'disconnected' || /browser.*disconnected/i.test(text)) return failure('browser_disconnected', true);
  if (event === 'context_closed') return failure('browser_context_closed', true);
  if (event === 'page_closed' || /page.*closed|target page, context or browser has been closed/i.test(text)) return failure('browser_page_closed', true);
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN/i.test(text)) return failure('merchant_dns_failure', true);
  if (/ERR_CERT|ERR_SSL|certificate|TLS/i.test(text)) return failure('merchant_tls_failure', false);
  if (/timeout|timed out/i.test(text)) return failure(stage === 'browser_startup' ? 'browser_startup_timeout' : 'merchant_navigation_timeout', true);
  if (/ERR_CONNECTION|ERR_NETWORK|ECONNRESET|ECONNREFUSED|net::ERR/i.test(text)) return failure('merchant_network_failure', true);
  if (/Executable doesn't exist|Cannot find package|ERR_MODULE_NOT_FOUND|missing dependencies/i.test(text)) return failure('browser_dependency_unavailable', false);
  if (stage === 'browser_startup') return failure('browser_startup_failed', false);
  return null;
}
/** Health events are scoped to one isolated run; normal cleanup is not a failure. */
export function observeBrowserHealth(browser, context, page, log = () => {}) {
  let event = null, cleaning = false;
  const listeners = [];
  const watch = (target, name, type) => {
    const listener = () => { if (!cleaning) { event ||= type; log('browser_health_failure', { code: classifyBrowserFailure('', 'browser_health', type).code }); } };
    target.on(name, listener); listeners.push([target, name, listener]);
  };
  watch(browser, 'disconnected', 'disconnected'); watch(context, 'close', 'context_closed');
  watch(page, 'crash', 'crash'); watch(page, 'close', 'page_closed');
  return {
    assert(stage) {
      const detected = event || (!browser.isConnected() ? 'disconnected' : page.isClosed() ? 'page_closed' : null);
      if (detected) throw classifyBrowserFailure('', stage, detected);
    },
    classify(error, stage) { return classifyBrowserFailure(error, stage, event); },
    cleanup() { cleaning = true; for (const [target, name, listener] of listeners) target.off(name, listener); },
  };
}
export function readinessIdentity(actualUrl, expectedUrl, fixture = false) {
  if (!actualUrl || actualUrl === 'about:blank') return 'merchant_about_blank';
  let actual, expected;
  try { actual = new URL(actualUrl); expected = new URL(expectedUrl); } catch { return 'merchant_url_invalid'; }
  if ((!fixture && actual.protocol !== 'https:') || actual.protocol !== expected.protocol) return 'merchant_https_required';
  if (actual.origin !== expected.origin || actual.username || actual.password) return 'merchant_hostname_mismatch';
  if (actual.pathname.replace(/\/+$/, '') !== expected.pathname.replace(/\/+$/, '')) return 'merchant_page_type_mismatch';
  return null;
}
export async function waitPageReady({ page, expectedUrl, fixture = false, essentialSelector, health, maxPolls = 5, wait = ms => page.waitForTimeout(ms), log = () => {} }) {
  if (!Number.isInteger(maxPolls) || maxPolls < 1 || maxPolls > 5 || !essentialSelector) throw Error('readiness_policy_invalid');
  let code;
  for (let poll = 1; poll <= maxPolls; poll++) {
    health?.assert('page_readiness');
    code = readinessIdentity(page.url(), expectedUrl, fixture);
    if (code && code !== 'merchant_about_blank') throw new RunnerFailure(code, 'page_readiness', false);
    if (!code) {
      const elements = page.locator(essentialSelector);
      let visible = false;
      for (let i = 0; i < await elements.count(); i++) if (await elements.nth(i).isVisible()) { visible = true; break; }
      if (visible) return { ready: true, polls: poll };
      code = 'merchant_essential_elements_unavailable';
    }
    log('readiness_wait', { code, poll, maxPolls, stage: 'page_readiness' });
    if (poll < maxPolls) await wait(Math.min(250 * 2 ** (poll - 1), 2000));
  }
  throw new RunnerFailure(code, 'page_readiness', true);
}
