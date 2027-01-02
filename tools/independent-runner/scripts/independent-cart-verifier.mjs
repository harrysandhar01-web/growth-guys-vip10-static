import { assessVisibleCart, parseVisibleMoney } from "../lib/independent-cart-evidence.mjs";
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const profiles = Object.freeze({
  vip10: { code: "VIP10", output: "private-results/vip10" },
  growth10: { code: "GROWTH10", output: "private-results/growth10" },
});
const profileId = process.env.PROFILE_ID;
const profile = profiles[profileId];
if (!profile) throw Error("Unknown profile");
const prefix = profileId.toUpperCase();
const config = {
  productUrl: process.env[prefix + "_PRODUCT_URL"],
  addSelector: process.env[prefix + "_ADD_TO_CART_SELECTOR"],
  cartUrl: process.env[prefix + "_CART_URL"],
  couponSelector: process.env[prefix + "_COUPON_SELECTOR"],
  applySelector: process.env[prefix + "_APPLY_SELECTOR"],
  clearSelector: process.env[prefix + "_CLEAR_CART_SELECTOR"],
  emptySelector: process.env[prefix + "_EMPTY_CART_SELECTOR"],
};
const output = profile.output;
await mkdir(output, { recursive: true });
const required = Object.entries(config).filter(([, v]) => !v).map(([k]) => k);
const product = config.productUrl ? new URL(config.productUrl) : null;
const cart = config.cartUrl ? new URL(config.cartUrl) : null;
const observedAt = new Date().toISOString();
let browser, context, page;
let cartTouched = false;
let result = { schemaVersion: 1, profileId, code: profile.code, observedAt, status: "unverified", accepted: false, observationType: "cart", checkoutVerified: false, checkoutPublicationEligible: false,
  merchantOrigin: product?.origin ?? null, productUrl: config.productUrl, cartUrl: config.cartUrl,
  productContext: null, cartText: null, subtotal: null, discount: null, total: null, error: null, securityChallenge: null, screenshots: [] };
let html = "";
try {
  if (required.length) throw Error("Missing explicit merchant configuration: " + required.join(", "));
  if (product.protocol !== "https:" || cart.protocol !== "https:" || product.origin !== cart.origin) throw Error("Product and cart must be HTTPS URLs on the same merchant origin");
  browser = await chromium.launch({ headless: true });
  context = await browser.newContext({ acceptDownloads: false, permissions: [], serviceWorkers: "block" });
  page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.route("**/*", route => {
    const u = new URL(route.request().url());
    if ((route.request().isNavigationRequest() && u.origin !== product.origin) || /(?:\/checkout(?:\/|$)|\/my-account(?:\/|$)|\/wp-admin(?:\/|$)|\/order-pay(?:\/|$)|\/payment(?:\/|$)|\/place-order(?:\/|$))/i.test(u.pathname)) {
      return route.abort("blockedbyclient");
    }
    return route.continue();
  });
  await page.goto(config.productUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.screenshot({ path: output + "/01-product-page.png", fullPage: true }).then(() => result.screenshots.push("01-product-page.png")).catch(() => {});
  const productState = await page.locator("body").innerText().catch(() => "");
  if (/just a moment|verify you are human|challenge-platform|cf-chl-|checking your browser/i.test(productState + " " + page.url())) {
    result.status = "blocked_security_challenge";
    result.securityChallenge = { stage: "product", message: "Merchant security challenge observed; no bypass attempted" };
    throw Error("merchant_security_challenge:product");
  }
  result.productContext = (await page.locator("h1").first().textContent().catch(() => null))?.trim() ?? null;
  await page.locator(config.addSelector).first().click();
  cartTouched = true;
  await page.goto(config.cartUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.screenshot({ path: output + "/02-cart-before-code.png", fullPage: true }).then(() => result.screenshots.push("02-cart-before-code.png")).catch(() => {});
  const cartBeforeCode = await page.locator("body").innerText().catch(() => "");
  if (/just a moment|verify you are human|challenge-platform|cf-chl-|checking your browser/i.test(cartBeforeCode + " " + page.url())) {
    result.status = "blocked_security_challenge";
    result.securityChallenge = { stage: "cart", message: "Merchant security challenge observed; no bypass attempted" };
    throw Error("merchant_security_challenge:cart");
  }
  await page.locator(config.couponSelector).first().fill(profile.code);
  await page.locator(config.applySelector).first().click();
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.screenshot({ path: output + "/03-cart-after-code.png", fullPage: true }).then(() => result.screenshots.push("03-cart-after-code.png")).catch(() => {});
  const state = await page.locator("body").innerText();
  html = await page.content();
  if (/just a moment|verify you are human|challenge-platform|cf-chl-|checking your browser/i.test(state + " " + page.url())) {
    result.status = "blocked_security_challenge";
    result.securityChallenge = { stage: "after_code", message: "Merchant security challenge observed; no bypass attempted" };
    throw Error("merchant_security_challenge:after_code");
  }
  result.cartText = state;
  result.subtotal = parseVisibleMoney(state, "Subtotal");
  result.discount = Math.abs(parseVisibleMoney(state, "Discount") ?? parseVisibleMoney(state, "Coupon") ?? 0);
  result.total = parseVisibleMoney(state, "Total");
  const notice = /coupon code applied successfully|coupon applied successfully|coupon has been applied/i.test(state);
  const assessment = assessVisibleCart({
    profileId, productName: result.productContext, cartText: state,
    subtotalMinor: result.subtotal, discountMinor: result.discount, totalMinor: result.total,
    successNotice: notice, observedAt,
  });
  result.assessment = assessment;
  result.accepted = assessment.accepted;
  result.status = assessment.accepted ? "visible_cart_verified" : "unverified_incomplete_visible_evidence";
} catch (error) {
  if (result.status !== "blocked_security_challenge") result.status = "unverified_error";
  result.error = String(error?.message ?? error);
} finally {
  if (page) {
    try {
      if (!html) html = await page.content();
      if (!cartTouched) { result.cartCleanup = "not_required_no_cart_mutation"; } else {
      // Explicitly clear the cart; never proceed to checkout.
      if (page.url().startsWith(cart.origin)) {
        await page.locator(config.clearSelector).first().click({ timeout: 8000 });
        await page.locator(config.emptySelector).first().waitFor({ state: "visible", timeout: 8000 });
        result.cartCleanup = "confirmed_empty";
      } else {
        await page.goto(config.cartUrl, { waitUntil: "domcontentloaded", timeout: 15000 });
        await page.locator(config.clearSelector).first().click({ timeout: 8000 });
        await page.locator(config.emptySelector).first().waitFor({ state: "visible", timeout: 8000 });
        result.cartCleanup = "confirmed_empty";
      }
      }
    } catch (error) { result.cartCleanup = "failed: " + String(error?.message ?? error); }
  }
  await context?.close().catch(() => {});
  await browser?.close().catch(() => {});
  result.htmlSha256 = createHash("sha256").update(html).digest("hex");
  await writeFile(output + "/cart-state.html", html);
  if (cartTouched && result.cartCleanup !== "confirmed_empty") { result.accepted = false; result.status = "unverified_cleanup_not_confirmed"; }
  await writeFile(output + "/result.json", JSON.stringify(result, null, 2) + "\n");
}
if (!result.accepted || (cartTouched && result.cartCleanup !== "confirmed_empty")) process.exitCode = 1;
