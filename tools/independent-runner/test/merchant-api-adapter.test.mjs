import test from "node:test";
import assert from "node:assert/strict";
import { createMerchantApiAdapter } from "../lib/merchant-api-adapter.mjs";

function response(body, status = 200, headers = {}) {
  return { ok: status >= 200 && status < 300, status, headers: new Headers(headers), json: async () => body };
}

test("merchant adapter is disabled without explicit authorization", async () => {
  let calls = 0;
  const adapter = createMerchantApiAdapter({ baseUrl: "https://growthguys.com", fetchImpl: async () => { calls += 1; } });
  const result = await adapter.verifyCoupon({ profileId: "growth10", productId: 133952, code: "GROWTH10" });
  assert.equal(result.status, "merchant_api_unavailable_or_not_authorized");
  assert.equal(calls, 0);
});

test("merchant adapter rejects cross-site code identity before transport", async () => {
  let calls = 0;
  const adapter = createMerchantApiAdapter({ authorizationState: "authorized", allowLiveRequests: true, fetchImpl: async () => { calls += 1; } });
  const result = await adapter.verifyCoupon({ profileId: "vip10", productId: 133952, code: "GROWTH10" });
  assert.equal(result.status, "site_code_mismatch");
  assert.equal(calls, 0);
});

test("mocked authorized adapter performs cart-only coupon validation", async () => {
  const calls = [];
  const adapter = createMerchantApiAdapter({
    baseUrl: "https://growthguys.com",
    authorizationState: "authorized",
    allowLiveRequests: true,
    fetchImpl: async (url, options = {}) => {
      calls.push({ url, options });
      if (url.endsWith("/cart")) return response({}, 200, { "Cart-Token": "synthetic-cart-token" });
      if (url.endsWith("/add-item")) return response({});
      return response({ totals: { total_items: "40000", total_discount: "4000", total_price: "36000" } });
    },
  });
  const result = await adapter.verifyCoupon({ profileId: "growth10", productId: 133952, quantity: 1, code: "GROWTH10" });
  assert.equal(result.status, "cart_coupon_verified");
  assert.equal(result.totalDiscountMinor, 4000);
  assert.equal(result.paymentCompleted, false);
  assert.equal(calls.length, 3);
  assert.equal(calls.some(({ url }) => url.includes("checkout") || url.includes("payment")), false);
  assert.equal(calls.some(({ url }) => url.includes("/order")), false);
});

test("merchant API route failures are explicit and never become coupon failures", async () => {
  const adapter = createMerchantApiAdapter({
    baseUrl: "https://growthguys.com",
    authorizationState: "authorized",
    allowLiveRequests: true,
    fetchImpl: async () => response({ error: "blocked" }, 403),
  });
  const result = await adapter.verifyCoupon({ profileId: "vip10", productId: 133952, code: "VIP10" });
  assert.deepEqual(result, { status: "merchant_api_route_failure", stage: "cart_create", httpStatus: 403 });
});
