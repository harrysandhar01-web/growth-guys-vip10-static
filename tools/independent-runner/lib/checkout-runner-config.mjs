const KNOWN_PRODUCTS = [
  { url: 'https://growthguys.com/shop/ghk-cu-100mg/', name: 'GHK-CU 100MG' },
  { url: 'https://growthguys.com/shop/aromasin/', name: 'Aromasin (Exemestane) Tablets 12.5mg' },
];
export function runnerConfig(env, profile) {
  const prefix = profile.toUpperCase() + '_';
  const get = key => env[prefix + key] || env[key];
  const fixture = env.RUNNER_FIXTURE === 'true';
  const productsJson = get('MERCHANT_PRODUCTS_JSON');
  const products = productsJson ? JSON.parse(productsJson) : get('MERCHANT_PRODUCT_URL')
    ? [{url:get('MERCHANT_PRODUCT_URL')}, ...KNOWN_PRODUCTS.filter(p => p.url !== get('MERCHANT_PRODUCT_URL'))] : KNOWN_PRODUCTS;
  if (!Array.isArray(products) || !products.length || products.length > 30 || products.some(p => typeof p?.url !== 'string')) throw Error('merchant_products_invalid');
  const merchantOrigin = new URL(products[0].url).origin;
  if (!fixture && merchantOrigin !== 'https://growthguys.com') throw Error('unsupported_merchant_origin');
  if (fixture && (new URL(merchantOrigin).protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(merchantOrigin).hostname))) throw Error('fixture_must_be_localhost');
  const cartUrl = get('MERCHANT_CART_URL') || merchantOrigin + '/cart/';
  const checkoutUrl = get('MERCHANT_CHECKOUT_URL') || merchantOrigin + '/checkout/';
  const catalogUrls = JSON.parse(get('MERCHANT_CATALOG_URLS_JSON') || (fixture ? '[]' : JSON.stringify([merchantOrigin + '/'])));
  for (const url of [...products.map(p=>p.url), cartUrl, checkoutUrl, ...catalogUrls]) {
    const u = new URL(url);
    if (u.origin !== merchantOrigin || (!fixture && u.protocol !== 'https:') || u.username || u.password || /(?:order|payment|\/pay\b)/i.test(u.pathname)) throw Error('merchant_url_origin_or_route_mismatch');
  }
  const selectors = {
    add: get('ADD_TO_CART_SELECTOR') || 'button.single_add_to_cart_button:not([disabled])',
    quantity: get('PRODUCT_QUANTITY_SELECTOR') || 'form.cart input.qty',
    stock: get('IN_STOCK_SELECTOR') || '.stock.in-stock',
    outOfStock: get('OUT_OF_STOCK_SELECTOR') || '.stock.out-of-stock',
    variation: get('SINGLE_ITEM_VARIATION_SELECTOR') || 'select[name="attribute_pa_packaging"]',
    coupon: get('COUPON_SELECTOR') || 'input#coupon_code',
    apply: get('APPLY_SELECTOR') || 'button[name="apply_coupon"]',
    checkoutCouponToggle: get('CHECKOUT_COUPON_TOGGLE_SELECTOR') || 'a.showcoupon',
    busy: get('BUSY_SELECTOR') || '.blockUI.blockOverlay, .processing',
    cartFacts: JSON.parse(get('CART_FACT_SELECTORS_JSON') || '{}'),
    checkoutFacts: JSON.parse(get('CHECKOUT_FACT_SELECTORS_JSON') || '{}'),
  };
  return { fixture, products, merchantOrigin, cartUrl, checkoutUrl, catalogUrls, selectors };
}
