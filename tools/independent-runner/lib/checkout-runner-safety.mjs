import { merchantAccess } from './checkout-merchant-access.mjs';
import { merchantBlocked } from './checkout-runner-integrity.mjs';
import { RunnerFailure } from './checkout-browser-health.mjs';

const DANGEROUS = /(?:order[-_]?pay|order[-_]?received|place[-_]?order|process[-_]?payment|payment[-_]?intent|confirm[-_]?payment|create[-_]?order|\/wc-api\b|\/wp-json\b|\/payments?\b|\/orders?\b|\/pay\b)/i;
const PRIVATE_FIELD = /(?:billing|shipping)_(?:first_name|last_name|company|address_1|address_2|city|postcode|phone|email)|(?:^|_)(?:card|cc|iban|cvc|cvv|password|payment_method)(?:_|$)/i;
function fieldsOf(raw, contentType = '') {
  if (!raw) return new URLSearchParams();
  if (contentType.includes('application/json')) {
    const value = JSON.parse(raw);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw Error('unsupported_request_body');
    return new URLSearchParams(Object.entries(value).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : String(v)]));
  }
  if (contentType.includes('multipart/')) throw Error('multipart_mutation_not_allowed');
  return new URLSearchParams(raw);
}
export function requestDecision({ url, method = 'GET', body = '', contentType = '', navigation = false, resourceType = '' }, config, code) {
  try {
    const u = new URL(url);
    if (u.origin !== config.merchantOrigin) return { allowed: false, reason: 'external_request_blocked' };
    if (u.username || u.password) return { allowed: false, reason: 'credentialed_request_blocked' };
    if (DANGEROUS.test(u.pathname) || [...u.searchParams].some(([k, v]) => DANGEROUS.test(k) || DANGEROUS.test(v))) return { allowed: false, reason: 'order_payment_endpoint_blocked' };
    const fields = fieldsOf(body, contentType);
    const nested = fields.get('post_data');
    const all = [...u.searchParams, ...fields, ...(nested ? new URLSearchParams(nested) : [])];
    const actions = [...u.searchParams.getAll('wc-ajax'), ...fields.getAll('wc-ajax'), ...u.searchParams.getAll('action'), ...fields.getAll('action')];
    const reviewOnly = actions.length === 1 && actions[0] === 'update_order_review';
    if (all.some(([k, v]) => PRIVATE_FIELD.test(k) && v.trim() !== '' && !(reviewOnly && k === 'payment_method'))) return { allowed: false, reason: 'personal_or_payment_input_blocked' };
    if (actions.some(a => !['apply_coupon', 'remove_coupon', 'update_order_review', 'get_refreshed_fragments', 'get_variation', 'add_to_cart'].includes(a))) return { allowed: false, reason: 'unknown_or_checkout_action_blocked' };
    if (all.some(([k, v]) => /^(?:coupon_code|coupon)$/i.test(k) && v.toUpperCase() !== code)) return { allowed: false, reason: 'non_lane_coupon_blocked' };
    if (all.some(([k, v]) => /^(?:place_order|woocommerce_checkout_place_order)$/i.test(k)
      || (k === 'woocommerce-process-checkout-nonce' && !reviewOnly)
      || (k === 'createaccount' && !['', '0', 'false'].includes(v)))) return { allowed: false, reason: 'order_submission_blocked' };
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    const approved = [config.cartUrl, config.checkoutUrl, ...config.products.map(p => p.url), ...(config.catalogUrls || [])]
      .filter(Boolean).some(v => (new URL(v).pathname.replace(/\/+$/, '') || '/') === pathname);
    const isAdd = all.some(([k]) => k === 'add-to-cart') || actions.includes('add_to_cart');
    const isCoupon = fields.has('apply_coupon') || actions.includes('apply_coupon') || actions.includes('remove_coupon');
    if (isAdd && all.some(([k, v]) => /quantity/.test(k) && v !== '1')) return { allowed: false, reason: 'single_item_quantity_required' };
    if (['GET', 'HEAD'].includes(method)) {
      if (navigation && !approved && !actions.length) return { allowed: false, reason: 'unapproved_navigation' };
      if (isAdd && !approved) return { allowed: false, reason: 'unapproved_add_route' };
      if (resourceType === 'xhr' || resourceType === 'fetch') {
        if (!approved && !actions.length) return { allowed: false, reason: 'unapproved_ajax_read' };
      }
      return { allowed: true, reason: 'ordinary_guest_read' };
    }
    if (method !== 'POST') return { allowed: false, reason: 'mutation_method_blocked' };
    if (actions.length && actions.every(a => ['apply_coupon', 'remove_coupon', 'update_order_review', 'get_refreshed_fragments', 'get_variation', 'add_to_cart'].includes(a))) return { allowed: true, reason: 'ordinary_guest_ajax' };
    if (approved && (isAdd || isCoupon)) return { allowed: true, reason: 'ordinary_guest_cart_form' };
    return { allowed: false, reason: 'non_allowlisted_mutation_blocked' };
  } catch { return { allowed: false, reason: 'unparseable_request_blocked' }; }
}
// Pin the original grant for the entire browser session. A replacement grant
// requires fresh admission, even if it would independently authorize this host.
export async function installRunnerSafety(context, config, code, log, env, clock = () => new Date()) {
  const digest = config.merchantAccess?.approvalSha256;
  const stillAuthorized = () => {
    if (config.fixture === true) return true;
    const current = merchantAccess(env, code.toLowerCase(), config.merchantOrigin, clock());
    return current.authorized === true && current.approvalSha256 === digest;
  };
  return installSafety(context, config, code, log, stillAuthorized);
}

export async function installSafety(context, config, code, log = () => {}, stillAuthorized = () => true) {
  let stop = null;
  const checkAccess = () => {
    if (!stop && !stillAuthorized()) {
      stop = { authorizationLost: true };
      log('merchant_authorization_lost');
    }
  };
  const observeResponse = response => {
    let url;
    try { url = new URL(response.url()); } catch { return; }
    if (url.origin === config.merchantOrigin && merchantBlocked(response.status(), '')) {
      if (!stop) log('merchant_security_stop', { status: response.status(), pathname: url.pathname });
      stop ||= { status: response.status(), pathname: url.pathname };
    }
  };
  context.on('response', observeResponse);
  // Context-wide routing covers popups/frames too; service workers are blocked at context creation.
  await context.route('**/*', route => {
    checkAccess();
    const request = route.request();
    const decision = stop ? { allowed: false, reason: 'merchant_security_stop_latched' }
      : requestDecision({ url: request.url(), method: request.method(), body: request.postData() || '',
        contentType: request.headers()['content-type'] || '', navigation: request.isNavigationRequest(), resourceType: request.resourceType() }, config, code);
    if (!decision.allowed) { log('request_blocked', { reason: decision.reason, method: request.method(), pathname: new URL(request.url()).pathname }); return route.abort('blockedbyclient'); }
    return route.continue();
  });
  return {
    assert(stage = 'merchant_response') {
      checkAccess();
      if (stop) throw new RunnerFailure(stop.authorizationLost ? 'merchant_authorization_lost' : 'merchant_security_or_access_challenge', stage, false);
    },
    cleanup() { context.off('response', observeResponse); },
  };
}
