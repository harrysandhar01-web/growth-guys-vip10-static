import { SITE_PROFILES, verifyPublicationReceipt } from "./control-core.mjs";

const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const PUBLIC_REFERENCE = /^(vip10|growth10)-observed-(\d{8})-[a-z0-9]{6,32}$/;

function canonicalOrigin(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash) {
    throw new Error("canonical_https_origin_required");
  }
  return url.origin;
}

function publicReference(candidate, receipt) {
  const reference = receipt?.publicRecordReference;
  const match = typeof reference === "string" ? reference.match(PUBLIC_REFERENCE) : null;
  if (!match) throw new Error("public_record_reference_required");
  if (match[1] !== candidate.profileId) throw new Error("public_record_reference_profile_mismatch");
  if (match[2] !== candidate.observedAt.slice(0, 10).replaceAll("-", "")) {
    throw new Error("public_record_reference_date_mismatch");
  }
  return reference;
}

function ensurePublicTimestamp(value, label) {
  if (!ISO_UTC.test(value ?? "")) throw new Error(`${label}_required`);
  return value;
}

function safeRecord(candidate, receipt, origin, reference, generatedAt) {
  const profile = SITE_PROFILES[candidate.profileId];
  const item = candidate.lineItems[0];
  const recordUrl = `${origin}/verification-archive/${reference}/`;
  const evidenceUrl = `${origin}/evidence/${reference}/`;

  return Object.freeze({
    version: "1.0",
    site: profile.id,
    code: profile.requiredCode,
    recordReference: reference,
    recordUrl,
    status: "accepted",
    method: "Verified at checkout",
    scope: "Documented pre-payment cart observation; no purchase was made.",
    observedAt: candidate.observedAt,
    publishedAt: receipt.publishedAt,
    generatedAt,
    product: Object.freeze({
      name: item.name,
      quantity: item.quantity,
      unitPriceCad: item.unitPrice.toFixed(2),
    }),
    totals: Object.freeze({
      currency: candidate.totals.currency,
      subtotalCad: candidate.totals.subtotal.toFixed(2),
      discountCad: candidate.totals.discount.toFixed(2),
      taxCad: candidate.totals.tax.toFixed(2),
      totalCad: candidate.totals.total.toFixed(2),
    }),
    evidenceUrl,
  });
}

/**
 * Builds public-safe static data from an already accepted, same-site candidate.
 * It has no file, network, database, deployment, DNS, or publication side effect.
 * Internal event keys, evidence hashes, original storage URLs, private provenance,
 * and owner credentials are intentionally excluded from the returned projection.
 */
export function buildPublicVerificationProjection({ candidate, receipt, canonicalOrigin: originInput, generatedAt = receipt?.publishedAt }) {
  const receiptCheck = verifyPublicationReceipt(candidate, receipt);
  if (!receiptCheck.valid) throw new Error(`acceptance_receipt_invalid:${receiptCheck.reason}`);
  if (!SITE_PROFILES[candidate.profileId]) throw new Error("unknown_site_profile");

  const origin = canonicalOrigin(originInput);
  const reference = publicReference(candidate, receipt);
  const emittedAt = ensurePublicTimestamp(generatedAt, "generated_at");
  const currentRecord = safeRecord(candidate, receipt, origin, reference, emittedAt);

  const feed = Object.freeze({
    version: "1.0",
    site: currentRecord.site,
    generatedAt: emittedAt,
    current: currentRecord,
    records: Object.freeze([currentRecord]),
  });

  return Object.freeze({
    currentRecord,
    feed,
    sitemapUrls: Object.freeze([currentRecord.recordUrl]),
  });
}

/**
 * Renders the read-only static artifacts a future hosting adapter may write only
 * after the authoritative publication layer records its own receipt. This helper
 * does not write files and must never be treated as a publication action.
 */
export function renderPublicProjectionFiles(projection) {
  if (!projection?.currentRecord || !projection?.feed || !Array.isArray(projection?.sitemapUrls)) {
    throw new Error("projection_required");
  }

  const record = projection.currentRecord;
  const escape = (value) => String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${projection.sitemapUrls
    .map((url) => `  <url><loc>${escape(url)}</loc><lastmod>${record.publishedAt.slice(0, 10)}</lastmod></url>`)
    .join("\n")}\n</urlset>\n`;

  return Object.freeze({
    "api/current-record.json": `${JSON.stringify(record, null, 2)}\n`,
    "verification-feed.json": `${JSON.stringify(projection.feed, null, 2)}\n`,
    [`verification-archive/${record.recordReference}/record.json`]: `${JSON.stringify(record, null, 2)}\n`,
    "sitemaps/verification-records.xml": sitemap,
  });
}
