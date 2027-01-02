// Offline fixture tests only. Never invoke the authenticated owner entrypoint,
// GitHub, the merchant, a deployment, or a search-engine submission.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { publishCartObservation } from "./publish-cart-observation.mjs";

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const evidence = "/evidence/2026-12-17-vip10-bpc157/vip10-cart-original.jpg";
const digest = "24f700dddde0ef414cb476b1daf2640443e27f8fd403f4cd9927cb3c59372800";
const id = "vip10-cart-" + digest.slice(0, 24);
const recordPath = "owner-records/" + id + "/record.json";
const htmlPath = "owner-records/" + id + "/index.html";
const config = { code: "VIP10", domain: "growthguysvip10.ca" };
const cartEnv = {
  EVIDENCE_URL: evidence, OBSERVED_EASTERN: "2026-12-17T01:31-07:00",
  PRODUCT_NAME: "BPC-157 5mg", CART_SUBTOTAL: "80.00", DISCOUNT_AMOUNT: "8.00",
  DISPLAYED_TOTAL: "72.00", QUANTITY: "2", DISPLAYED_SHIPPING: "Calculated at checkout",
};
const sourceObservation = JSON.parse(fs.readFileSync(path.join(sourceRoot,
  "operations/manual-cart/2026-12-17-vip10-bpc157/source-observation.json"), "utf8"));
const provenance = JSON.parse(fs.readFileSync(path.join(sourceRoot,
  "operations/manual-cart/2026-12-17-vip10-bpc157/provenance.json"), "utf8"));

function snapshot(root) {
  const result = {};
  function walk(dir, prefix = "") {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const relative = prefix + entry.name;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, relative + "/");
      else result[relative] = createHash("sha256").update(fs.readFileSync(full)).digest("hex");
    }
  }
  walk(root);
  return result;
}

function fixture(callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vip10-cart-isolated-"));
  const cwd = process.cwd();
  const env = { ...process.env };
  const RealDate = globalThis.Date;
  try {
    fs.cpSync(path.join(sourceRoot, "public"), path.join(root, "public"), { recursive: true });
    // Allow rerunning after production has already retained this digest-derived route.
    // Only the temporary copy is changed, never the source tree.
    fs.rmSync(path.join(root, "public/owner-records", id), { recursive: true, force: true });
    process.chdir(root);
    for (const name of Object.keys(process.env)) {
      if (name.startsWith("GITHUB_") || name in cartEnv ||
          ["PAYMENT_ADJUSTMENT", "PAYMENT_ADJUSTMENT_LABEL", "BITCOIN_ADJUSTMENT"].includes(name)) delete process.env[name];
    }
    Object.assign(process.env, cartEnv, { GITHUB_OUTPUT: path.join(root, "fixture-output.txt") });
    // Stable fixture clock; observation seconds remain unknown. This is not an execution identity.
    globalThis.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : ["2026-12-17T09:00:00.000Z"])); }
      static now() { return RealDate.parse("2026-12-17T09:00:00.000Z"); }
    };
    const publicRoot = path.join(root, "public");
    const read = name => fs.readFileSync(path.join(publicRoot, name), "utf8");
    callback({ root, publicRoot, read, json: name => JSON.parse(read(name)) });
  } finally {
    globalThis.Date = RealDate;
    process.chdir(cwd);
    for (const name of Object.keys(process.env)) delete process.env[name];
    Object.assign(process.env, env);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function assertExistingBytesPreserved(before, after) {
  const historicalOutputs = new Set([
    "verification-archive/index.html", "verification-feed.json", "api/verification-feed.json",
    "feed.xml", "sitemap.xml", "static-route-map.json", "deployment-manifest.json",
  ]);
  for (const [name, hash] of Object.entries(before)) {
    if (!historicalOutputs.has(name)) assert.equal(after[name], hash, "existing bytes changed: " + name);
  }
  for (const name of ["index.html", "vip10/index.html", "api/current-record.json", "api/current-record", "owner-records/current.json"]) {
    assert.ok(before[name], "protected fixture file must exist: " + name);
    assert.equal(after[name], before[name], "current-facing bytes changed: " + name);
  }
}

const options = { concurrency: false };
test("original source retains exact-case coupon, observed minute, unknown shipping, and separate submission provenance", options, () => {
  const bytes = fs.readFileSync(path.join(sourceRoot, "public", evidence));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), digest);
  assert.equal(sourceObservation.displayed_coupon_code, "vip10");
  assert.equal(sourceObservation.product_name, "BPC-157 5mg");
  assert.equal(sourceObservation.quantity, 2);
  assert.equal(sourceObservation.unit_price_cad, "40.00");
  assert.equal(sourceObservation.subtotal_cad, "80.00");
  assert.equal(sourceObservation.discount_cad, "8.00");
  assert.equal(sourceObservation.estimated_total_cad, "72.00");
  assert.equal(sourceObservation.total_is_estimated, true);
  assert.equal(sourceObservation.shipping_cad, null);
  assert.equal(sourceObservation.shipping_amount_known, false);
  assert.equal(sourceObservation.shipping_display, "Calculated at checkout");
  assert.equal(sourceObservation.observed_minute, cartEnv.OBSERVED_EASTERN);
  assert.equal(sourceObservation.observed_utc_minute, "2026-12-17T08:31Z");
  assert.equal(sourceObservation.timestamp_precision, "minute");
  assert.equal(sourceObservation.timestamp_seconds_known, false);
  assert.equal(sourceObservation.user_submission_timestamp, "2026-12-17T01:36:18-07:00");
  assert.equal(sourceObservation.user_submission_text, "I did the run now");
  assert.equal(sourceObservation.observation_scope, "cart-only");
  assert.equal(sourceObservation.source_image_sha256, digest);
  assert.equal(sourceObservation.automation_proof, null);
  assert.equal(sourceObservation.authenticated_publication_run, null);
  assert.equal(provenance.sha256, digest);
  assert.equal(provenance.source_observation_file, "source-observation.json");
  assert.equal(provenance.authenticated_publication_run, null);
  assert.equal(provenance.deployment_receipt, null);
  assert.equal(provenance.recrawl_receipt, null);
});

test("cart-only fixture retains quantity, unknown shipping, estimated total, minute and digest without mutating current records", options, () => fixture(({ publicRoot, read, json }) => {
  const before = snapshot(publicRoot);
  const priorReference = json("api/current-record.json").record_reference;
  publishCartObservation("vip10", config);
  const record = json(recordPath);
  assert.equal(record.code, "VIP10");
  assert.equal(record.record_reference, id);
  assert.equal(record.observation_type, "cart");
  assert.equal(record.quantity, 2);
  assert.equal(record.product_name, "BPC-157 5mg");
  assert.equal(record.currency, "CAD");
  assert.equal(record.subtotal_cad, "80.00");
  assert.equal(record.discount_cad, "8.00");
  assert.equal(record.total_cad, "72.00");
  assert.equal(record.total_is_estimated, true);
  assert.equal(record.shipping_display, "Calculated at checkout");
  assert.equal(record.shipping_calculated_at_checkout, true);
  assert.equal(Object.hasOwn(record, "shipping_cad"), false, "unknown shipping must not be assigned an amount");
  assert.equal(record.observed_on, "2026-12-17");
  assert.equal(record.observed_at.slice(0, 16) + "Z", "2026-12-17T08:31Z");
  assert.equal(record.timestamp_precision, "minute", "ISO zero padding does not claim observed seconds");
  assert.equal(record.evidence_url, evidence);
  assert.equal(record.evidence_sha256, digest);
  assert.match(read(htmlPath), /<dt>Quantity<\/dt><dd>2<\/dd>/);
  assert.match(read(htmlPath), /<dt>Shipping<\/dt><dd>Calculated at checkout<\/dd>/);
  assert.match(read(htmlPath), /<dt>Estimated cart total<\/dt><dd>CAD \$72\.00<\/dd>/);
  assert.match(read(htmlPath), /approximately 01:31 \(-07:00\)/);
  assert.match(read(htmlPath), /before continuing to payment/);
  assertExistingBytesPreserved(before, snapshot(publicRoot));
  assert.equal(json("api/current-record.json").record_reference, priorReference);
  assert.match(fs.readFileSync(process.env.GITHUB_OUTPUT, "utf8"), /historical_only=true/);
}));

test("digest-derived idempotency preserves every staged public byte and immutable observation fields", options, () => fixture(({ publicRoot, json }) => {
  publishCartObservation("vip10", config);
  const first = snapshot(publicRoot);
  process.env.QUANTITY = "3";
  delete process.env.DISPLAYED_SHIPPING;
  process.env.DISPLAYED_TOTAL = "70.00";
  publishCartObservation("vip10", config);
  assert.deepEqual(snapshot(publicRoot), first);
  assert.equal(json(recordPath).quantity, 2);
  assert.equal(json(recordPath).shipping_display, "Calculated at checkout");
  assert.equal(json(recordPath).total_cad, "72.00");
}));

test("absent optional inputs preserve legacy record shape, date-only time, adjustment fields and escaped HTML", options, () => fixture(({ publicRoot, read, json }) => {
  const before = snapshot(publicRoot);
  delete process.env.QUANTITY;
  delete process.env.DISPLAYED_SHIPPING;
  process.env.OBSERVED_EASTERN = "2026-12-17";
  process.env.PRODUCT_NAME = 'BPC-157 <5mg> & "cart"';
  process.env.PAYMENT_ADJUSTMENT = "0.00";
  process.env.PAYMENT_ADJUSTMENT_LABEL = "Separate observed adjustment";
  process.env.BITCOIN_ADJUSTMENT = "0.00";
  publishCartObservation("vip10", config);
  const record = json(recordPath);
  for (const key of ["quantity", "shipping_display", "shipping_calculated_at_checkout", "shipping_cad"]) {
    assert.equal(Object.hasOwn(record, key), false, "optional field inferred: " + key);
  }
  assert.equal(record.observed_at, null);
  assert.equal(record.timestamp_precision, "date");
  assert.equal(record.payment_adjustment_cad, "0.00");
  assert.equal(record.payment_adjustment_label, "Separate observed adjustment");
  assert.equal(record.bitcoin_adjustment_cad, "0.00");
  assert.doesNotMatch(read(htmlPath), /<dt>(?:Quantity|Shipping)<\/dt>/);
  assert.match(read(htmlPath), /BPC-157 &lt;5mg&gt; &amp; &quot;cart&quot;/);
  assertExistingBytesPreserved(before, snapshot(publicRoot));
}));

test("invalid optional quantity and shipping fail before any write, including output files", options, () => fixture(({ root }) => {
  const before = snapshot(root);
  for (const value of ["0", "-1", "1.5", "2e0", "NaN", "Infinity", "9007199254740992", "2x"]) {
    Object.assign(process.env, cartEnv, { QUANTITY: value });
    assert.throws(() => publishCartObservation("vip10", config), /invalid_cart_quantity/, value);
    assert.deepEqual(snapshot(root), before, "partial write for quantity " + value);
  }
  for (const value of ["0", "20.00", "Free shipping", "calculated at checkout", "Calculated at checkout<script>", "Calculated at checkout\n20.00"]) {
    Object.assign(process.env, cartEnv, { DISPLAYED_SHIPPING: value });
    assert.throws(() => publishCartObservation("vip10", config), /invalid_cart_shipping_display/, value);
    assert.deepEqual(snapshot(root), before, "partial write for shipping " + value);
  }
}));

test("explicit quantity one and whitespace-only absent shipping are not inferred from cart prices", options, () => fixture(({ read, json }) => {
  process.env.QUANTITY = " 1 ";
  process.env.DISPLAYED_SHIPPING = "   ";
  publishCartObservation("vip10", config);
  assert.equal(json(recordPath).quantity, 1);
  assert.equal(Object.hasOwn(json(recordPath), "shipping_display"), false);
  assert.match(read(htmlPath), /<dt>Quantity<\/dt><dd>1<\/dd>/);
}));
