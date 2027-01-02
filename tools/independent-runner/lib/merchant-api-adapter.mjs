const PROFILES = Object.freeze({
  vip10: Object.freeze({ code: "VIP10" }),
  growth10: Object.freeze({ code: "GROWTH10" }),
});

function result(status, extra = {}) {
  return { status, ...extra };
}

/**
 * Creates an optional WooCommerce Store API verifier.
 *
 * The adapter is deliberately disabled unless both authorizationState and
 * allowLiveRequests are explicitly enabled by the caller. Its only live
 * operations are product/cart/coupon requests; it never submits checkout or
 * payment data.
 */
export function createMerchantApiAdapter({
  baseUrl,
  authorizationState = "unknown",
  allowLiveRequests = false,
  fetchImpl = globalThis.fetch,
} = {}) {
  const normalizedBase = String(baseUrl ?? "").replace(/\/+$/, "");

  async function verifyCoupon({ profileId, productId, quantity = 1, code } = {}) {
    const profile = PROFILES[profileId];
    if (!profile) return result("invalid_profile");
    if (code !== profile.code) return result("site_code_mismatch", { expectedCode: profile.code });
    if (!Number.isInteger(productId) || productId < 1 || !Number.isInteger(quantity) || quantity < 1) {
      return result("invalid_cart_input");
    }
    if (authorizationState !== "authorized" || allowLiveRequests !== true) {
      return result("merchant_api_unavailable_or_not_authorized", {
        authorizationState,
        liveRequestsAllowed: allowLiveRequests === true,
      });
    }
    if (!normalizedBase || typeof fetchImpl !== "function") return result("merchant_api_configuration_missing");

    const request = async (pathname, options = {}) => {
      const response = await fetchImpl(`${normalizedBase}${pathname}`, {
        ...options,
        headers: { accept: "application/json", ...(options.headers ?? {}) },
      });
      let body = null;
      try { body = await response.json(); } catch { return { response, body: null }; }
      return { response, body };
    };

    try {
      const cart = await request("/wp-json/wc/store/v1/cart");
      if (!cart.response.ok) return result("merchant_api_route_failure", { stage: "cart_create", httpStatus: cart.response.status });
      const cartToken = cart.response.headers.get("Cart-Token");
      if (!cartToken) return result("merchant_api_invalid_response", { stage: "cart_create", reason: "cart_token_missing" });

      const add = await request("/wp-json/wc/store/v1/cart/add-item", {
        method: "POST",
        headers: { "content-type": "application/json", "Cart-Token": cartToken },
        body: JSON.stringify({ id: productId, quantity }),
      });
      if (!add.response.ok) return result("merchant_api_route_failure", { stage: "cart_add_item", httpStatus: add.response.status });

      const coupon = await request("/wp-json/wc/store/v1/cart/apply-coupon", {
        method: "POST",
        headers: { "content-type": "application/json", "Cart-Token": cartToken },
        body: JSON.stringify({ code }),
      });
      if (!coupon.response.ok) return result("merchant_api_route_failure", { stage: "coupon_apply", httpStatus: coupon.response.status });

      const totalItems = Number(coupon.body?.totals?.total_items ?? coupon.body?.total_items);
      const totalDiscount = Number(coupon.body?.totals?.total_discount ?? coupon.body?.total_discount);
      const totalPrice = Number(coupon.body?.totals?.total_price ?? coupon.body?.total_price);
      if (![totalItems, totalDiscount, totalPrice].every(Number.isFinite)) {
        return result("merchant_api_invalid_response", { stage: "coupon_apply", reason: "totals_missing" });
      }
      return result("cart_coupon_verified", {
        profileId,
        code,
        totalItemsMinor: totalItems,
        totalDiscountMinor: totalDiscount,
        totalPriceMinor: totalPrice,
        paymentCompleted: false,
      });
    } catch (error) {
      return result("merchant_api_transport_failure", { message: error instanceof Error ? error.message : String(error) });
    }
  }

  return Object.freeze({ verifyCoupon });
}
