import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const script = join(root, "scripts/assert-paired-product-config.mjs");

function run(env) {
  return execFileSync(process.execPath, [script], {
    env: { ...process.env, ...env },
    encoding: "utf8",
  }).trim();
}

test("distinct profile product URLs pass", () => {
  const output = JSON.parse(run({
    VIP10_PRODUCT_URL: "https://growthguys.com/shop/ghk-cu-100mg/",
    GROWTH10_PRODUCT_URL: "https://growthguys.com/shop/aromasin/",
  }));
  assert.equal(output.distinct, true);
});

test("same product URL fails before merchant execution", () => {
  assert.throws(() => run({
    VIP10_PRODUCT_URL: "https://growthguys.com/shop/ghk-cu-100mg/",
    GROWTH10_PRODUCT_URL: "https://growthguys.com/shop/ghk-cu-100mg/",
  }), /paired_product_urls_must_differ/);
});

test("trailing slashes and case cannot hide a duplicate", () => {
  assert.throws(() => run({
    VIP10_PRODUCT_URL: "https://GROWTHGUYS.com/shop/ghk-cu-100mg/",
    GROWTH10_PRODUCT_URL: "https://growthguys.com/shop/ghk-cu-100mg////",
  }), /paired_product_urls_must_differ/);
});
