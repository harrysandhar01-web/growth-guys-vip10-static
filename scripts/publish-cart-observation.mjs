import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

export function publishCartObservation(profile, { code, domain }) {
  const pub = path.resolve("public");
  const file = name => path.join(pub, name);
  const read = name => fs.readFileSync(file(name), "utf8");
  const json = name => JSON.parse(read(name));
  const current = json("api/current-record.json");
  if (current.code !== code || !current.record_reference) throw Error("cart_site_identity_mismatch");

  const evidence = (process.env.EVIDENCE_URL || "").replace("https://" + domain, "");
  if (!/^\/evidence\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.(?:png|jpe?g|webp)$/i.test(evidence)) {
    throw Error("provide_one_retained_cart_screenshot");
  }
  const evidenceFile = file(evidence.slice(1));
  if (fs.realpathSync(evidenceFile) !== evidenceFile || !fs.statSync(evidenceFile).isFile()) {
    throw Error("cart_screenshot_must_be_a_regular_site_file");
  }
  const digest = createHash("sha256").update(fs.readFileSync(evidenceFile)).digest("hex");
  const when = (process.env.OBSERVED_EASTERN || "").trim();
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2})(Z|[+-]\d{2}:\d{2}))?$/.exec(when);
  if (!match) throw Error("use_observation_date_or_phone_minute_with_offset");
  const [, observedOn, minute, offset] = match;
  const day = new Date(observedOn + "T00:00:00Z");
  const localMinute = minute ? new Date(observedOn + "T" + minute + ":00Z") : null;
  const observed = minute ? new Date(observedOn + "T" + minute + ":00" + offset) : null;
  const observationTimezone = (process.env.CART_OBSERVATION_TIMEZONE || "America/Vancouver").trim();
  if (!["America/Vancouver", "America/Toronto", "UTC"].includes(observationTimezone)) {
    throw Error("invalid_cart_observation_timezone");
  }
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: observationTimezone, dateStyle: "short" }).format(new Date());
  if (!Number.isFinite(+day) || day.toISOString().slice(0, 10) !== observedOn || observedOn > today ||
      (observed && (!Number.isFinite(+observed) || localMinute.toISOString().slice(11, 16) !== minute || +observed > Date.now()))) {
    throw Error("invalid_cart_observation_date_or_minute");
  }
  const observedAt = observed?.toISOString() ?? null;
  const precision = observed ? "minute" : "date";
  const dateLabel = new Intl.DateTimeFormat("en-CA", { dateStyle: "long", timeZone: "UTC" }).format(day);
  const datedLabel = dateLabel + " (" + observationTimezone + ")";
  const timeLabel = minute ? datedLabel + " at approximately " + minute + " (" + offset + ")" : datedLabel;

  function amount(name) {
    const value = (process.env[name] || "").trim();
    if (!value) return null;
    if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(value)) throw Error("invalid_cart_amount_" + name);
    return Number(value).toFixed(2);
  }
  const product = (process.env.PRODUCT_NAME || "").trim() || null;
  const quantityInput = (process.env.QUANTITY || "").trim();
  const quantity = quantityInput ? Number(quantityInput) : null;
  if (quantityInput && (!/^\d+$/.test(quantityInput) || !Number.isSafeInteger(quantity) || quantity <= 0)) {
    throw Error("invalid_cart_quantity");
  }
  const shippingDisplay = (process.env.DISPLAYED_SHIPPING || "").trim() || null;
  if (shippingDisplay !== null && shippingDisplay !== "Calculated at checkout") {
    throw Error("invalid_cart_shipping_display");
  }
  const subtotal = amount("CART_SUBTOTAL");
  const discount = amount("DISCOUNT_AMOUNT");
  const total = amount("DISPLAYED_TOTAL");
  const adjustment = amount("PAYMENT_ADJUSTMENT");
  const bitcoin = amount("BITCOIN_ADJUSTMENT");
  const paymentLabel = (process.env.PAYMENT_ADJUSTMENT_LABEL || "").trim() || "Separate payment discount";
  if (discount !== null && (+discount <= 0 || (subtotal !== null && +discount > +subtotal))) throw Error("invalid_cart_discount");
  const id = profile + "-cart-" + digest.slice(0, 24);
  const recordUrl = "/owner-records/" + id + "/";
  const canonical = "https://" + domain + recordUrl;
  const recordDir = recordUrl.slice(1);
  const existing = fs.existsSync(file(recordDir + "record.json"));
  if (existing) {
    console.log("CART_OBSERVATION_ALREADY_STAGED " + id);
  } else {
    const now = new Date().toISOString();
    const status = "Cart observation";
    const record = {
      code, record_reference: id, record_url: recordUrl, canonical_url: canonical,
      status, observation_type: "cart", observed_on: observedOn, observed_at: observedAt,
      observed_timezone: observationTimezone, observed_date_label: datedLabel,
      timestamp_precision: precision, published_at: now, currency: "CAD",
      product_name: product, subtotal_cad: subtotal, discount_cad: discount, total_cad: total,
      ...(quantity !== null ? { quantity } : {}),
      ...(shippingDisplay !== null ? { shipping_display: shippingDisplay, shipping_calculated_at_checkout: true } : {}),
      total_is_estimated: total !== null, bitcoin_adjustment_cad: bitcoin,
      payment_adjustment_cad: adjustment, payment_adjustment_label: adjustment ? paymentLabel : null,
      evidence_url: evidence, evidence_sha256: digest,
    };
    const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
    const rows = [
      ["Product", product], ["Quantity", quantity], ["Cart subtotal", subtotal && "CAD $" + subtotal],
      ["Code discount", discount && "CAD $" + discount],
      [paymentLabel, adjustment && "CAD $" + adjustment], ["Bitcoin discount shown", bitcoin && +bitcoin && "CAD $" + bitcoin],
      ["Shipping", shippingDisplay],
      ["Estimated cart total", total && "CAD $" + total],
    ].filter(([, value]) => value).map(([label, value]) => "<dt>" + escape(label) + "</dt><dd>" + escape(value) + "</dd>").join("");
    const title = code + " cart observation";
    const page = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + ' — ' + dateLabel + '</title><link rel="canonical" href="' + canonical + '"></head><body><p><a href="/verification-archive/">Verification archive</a></p><h1>' + title + '</h1><p>Observed ' + escape(timeLabel) + '.</p><dl>' + rows + '</dl><p>The promo code was shown in the cart, before continuing to payment.</p><p><a href="' + evidence + '">View cart screenshot</a></p></body></html>\n';

    const feed = json("verification-feed.json");
    if (Array.isArray(feed.records)) {
      feed.records.push({recordReference:id, recordUrl, checkedAt:observedAt, observedOn, observedTimezone:observationTimezone, status:"cart-observation", recordType:status, productName:product, currency:"CAD", code, discountAmount:discount, cartSubtotal:subtotal, displayedTotal:total, evidenceUrl:evidence});
    } else {
      if (!Array.isArray(feed.items)) throw Error("cart_feed_schema_changed");
      feed.items.push({id, url:canonical, title, date_published:now, _observed_on:observedOn, _observed_at:observedAt, _observed_timezone:observationTimezone, content_text:code + " was shown in the cart on " + datedLabel + ".", attachments:[{url:"https://" + domain + evidence, mime_type:evidence.endsWith(".webp") ? "image/webp" : evidence.endsWith(".png") ? "image/png" : "image/jpeg"}]});
    }
    const rss = read("feed.xml");
    if (!rss.includes("<channel>")) throw Error("invalid_cart_rss");
    const rssItem = "<item><guid>" + canonical + "</guid><title>" + title + "</title><link>" + canonical + "</link><pubDate>" + new Date(now).toUTCString() + "</pubDate><description>Cart observation on " + escape(datedLabel) + ".</description></item>";
    const sitemap = read("sitemap.xml");
    if (!sitemap.includes("</urlset>")) throw Error("invalid_cart_sitemap");
    const archive = read("verification-archive/index.html");
    if (!/<\/body>/i.test(archive)) throw Error("invalid_cart_archive");
    const archiveEntry = '<section aria-label="Cart observation"><h2>' + title + '</h2><p><a href="' + recordUrl + '">' + escape(datedLabel) + ' cart observation</a></p></section>';
    const routes = json("static-route-map.json");
    const manifest = json("deployment-manifest.json");
    if (!Number.isInteger(manifest.canonicalSnapshot?.publicRouteCount)) throw Error("cart_route_count_missing");
    routes[recordUrl] = "/" + recordDir + "index.html";
    manifest.canonicalSnapshot.publicRouteCount += 1;
    manifest.generatedAt = now;

    const outputs = {
      [recordDir + "index.html"]: page,
      [recordDir + "record.json"]: record,
      "verification-archive/index.html": archive.replace(/<\/body>/i, archiveEntry + "</body>"),
      "verification-feed.json": feed,
      "api/verification-feed.json": feed,
      "feed.xml": rss.replace("<channel>", "<channel>" + rssItem),
      "sitemap.xml": sitemap.replace("</urlset>", "<url><loc>" + canonical + "</loc><lastmod>" + now.slice(0, 10) + "</lastmod></url></urlset>"),
      "static-route-map.json": routes,
      "deployment-manifest.json": manifest,
    };
    for (const [name, content] of Object.entries(outputs)) {
      fs.mkdirSync(path.dirname(file(name)), { recursive:true });
      fs.writeFileSync(file(name), typeof content === "string" ? content : JSON.stringify(content, null, 2) + "\n");
    }
  }
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, "record_reference=" + id + "\nprevious_record_reference=" + current.record_reference + "\nhistorical_only=true\n");
  }
  console.log("CART_OBSERVATION_STAGED " + id);
}
