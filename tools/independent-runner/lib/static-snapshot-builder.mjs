import path from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";

const PROFILES = Object.freeze({
  vip10: { code: "VIP10", siteName: "Growth Guys VIP10" },
  growth10: { code: "GROWTH10", siteName: "Growth Guys GROWTH10" },
});

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function iso(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value);
}

function validateSnapshot(snapshot) {
  const errors = [];
  const profile = PROFILES[snapshot?.profileId];
  if (!profile) errors.push("unknown_profile");
  if (profile && snapshot?.code !== profile.code) errors.push("profile_code_mismatch");
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(snapshot?.canonicalOrigin ?? "")) errors.push("canonical_origin_required");

  const record = snapshot?.acceptedRecord;
  if (!record || record.accepted !== true) errors.push("accepted_record_required");
  if (!record?.eventKey || typeof record.eventKey !== "string") errors.push("event_key_required");
  if (!iso(record?.observedAt)) errors.push("observed_at_required");
  if (record?.publishedAt !== undefined && !iso(record.publishedAt)) errors.push("invalid_published_at");
  if (!Array.isArray(record?.lineItems) || record.lineItems.length === 0) errors.push("line_items_required");
  if (!record?.totals || record.totals.currency !== "CAD") errors.push("cad_totals_required");
  if (record?.totals?.total !== undefined && record.totals.total !== null && !Number.isFinite(record.totals.total)) errors.push("invalid_total");
  if (profile && record?.code !== profile.code) errors.push("record_code_mismatch");

  if (errors.length) throw new Error(`static_snapshot_invalid:${errors.join(",")}`);
  return profile;
}

function currentRecordJson(snapshot) {
  const { acceptedRecord: record } = snapshot;
  return {
    site: snapshot.profileId,
    code: snapshot.code,
    status: "Verified at checkout",
    record: {
      eventKey: record.eventKey,
      observedAt: record.observedAt,
      publishedAt: record.publishedAt,
      lineItems: record.lineItems,
      totals: record.totals,
      publicEvidenceUrl: record.publicEvidenceUrl ?? null,
    },
  };
}

function rss(snapshot) {
  const profile = PROFILES[snapshot.profileId];
  const record = snapshot.acceptedRecord;
  const link = `${snapshot.canonicalOrigin}/verification-archive/`;
  const title = `${profile.siteName} — verified checkout record`;
  const pubDate = record.publishedAt ?? record.observedAt;
  const amount = Number.isFinite(record.totals.total)
    ? ` CAD ${record.totals.total.toFixed(2)} total.`
    : " Final cart total not included in the accepted public feed.";
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>${esc(profile.siteName)}</title><link>${esc(snapshot.canonicalOrigin)}/</link><description>Accepted checkout verification records.</description><item><title>${esc(title)}</title><link>${esc(link)}</link><guid isPermaLink="false">${esc(record.eventKey)}</guid><pubDate>${new Date(pubDate).toUTCString()}</pubDate><description>${esc(`${record.code} observed at checkout;${amount}`)}</description></item></channel></rss>\n`;
}

function homepage(snapshot) {
  const profile = PROFILES[snapshot.profileId];
  const record = snapshot.acceptedRecord;
  const items = record.lineItems.map((item) => `${esc(item.name)} × ${esc(item.quantity)}`).join("; ");
  const total = Number.isFinite(record.totals.total) ? `CAD ${esc(record.totals.total.toFixed(2))}` : "Not included in the accepted public feed";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(profile.siteName)} — ${esc(snapshot.code)} verified at checkout</title><meta name="description" content="Current accepted ${esc(snapshot.code)} checkout record and verification archive."><link rel="canonical" href="${esc(snapshot.canonicalOrigin)}/"></head>
<body><main><p>Checkout evidence</p><h1>${esc(profile.siteName)} — ${esc(snapshot.code)} verified at checkout</h1><p>Current accepted record: observed ${esc(record.observedAt)}.</p><dl><dt>Code</dt><dd>${esc(record.code)}</dd><dt>Items</dt><dd>${items}</dd><dt>Cart total</dt><dd>${total}</dd></dl><p><a href="/verification-archive/">View the verification archive</a></p></main></body></html>\n`;
}

function archive(snapshot) {
  const record = snapshot.acceptedRecord;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Verification archive — ${esc(snapshot.code)}</title><link rel="canonical" href="${esc(snapshot.canonicalOrigin)}/verification-archive/"></head>
<body><main><h1>Verification archive</h1><article><h2>Verified at checkout</h2><p>Observed: ${esc(record.observedAt)}.${record.publishedAt ? ` Published: ${esc(record.publishedAt)}.` : ""}</p><p>Event: ${esc(record.eventKey)}.</p></article></main></body></html>\n`;
}

async function put(root, relative, content) {
  const target = path.join(root, relative);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content, "utf8");
}

/**
 * Builds a public static snapshot from an already accepted record.
 * This never validates a cart, opens a browser, submits evidence, or publishes a domain.
 */
export async function buildStaticSnapshot(snapshot, outputDirectory) {
  const profile = validateSnapshot(snapshot);
  const current = currentRecordJson(snapshot);
  const canonical = snapshot.canonicalOrigin.replace(/\/$/, "");
  const routeMap = {
    "/": "/index.html",
    "/verification-archive/": "/verification-archive/index.html",
    "/api/current-record": "/api/current-record.json",
    "/verification-feed.json": "/verification-feed.json",
    "/feed.xml": "/feed.xml",
  };
  const sitemapUrls = ["/", "/verification-archive/"];
  const sitemapLastmod = (snapshot.acceptedRecord.publishedAt ?? snapshot.generatedAt ?? snapshot.acceptedRecord.observedAt).slice(0, 10);
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemapUrls.map((route) => `<url><loc>${esc(canonical + route)}</loc><lastmod>${sitemapLastmod}</lastmod></url>`).join("")}</urlset>\n`;
  const feed = { site: snapshot.profileId, code: snapshot.code, events: [current.record] };
  const manifest = {
    schemaVersion: 1,
    profileId: snapshot.profileId,
    code: snapshot.code,
    canonicalOrigin: canonical,
    generatedAt: snapshot.generatedAt ?? new Date().toISOString(),
    source: "accepted_record_snapshot",
    eventKey: snapshot.acceptedRecord.eventKey,
    recordPublishedAt: snapshot.acceptedRecord.publishedAt ?? null,
    staticRoutes: routeMap,
    deploymentState: "built_not_deployed",
  };

  await put(outputDirectory, "index.html", homepage(snapshot));
  await put(outputDirectory, "verification-archive/index.html", archive(snapshot));
  await put(outputDirectory, "api/current-record.json", `${JSON.stringify(current, null, 2)}\n`);
  await put(outputDirectory, "verification-feed.json", `${JSON.stringify(feed, null, 2)}\n`);
  await put(outputDirectory, "feed.xml", rss(snapshot));
  await put(outputDirectory, "sitemap.xml", sitemap);
  await put(outputDirectory, "robots.txt", `User-agent: *\nAllow: /\nSitemap: ${canonical}/sitemap.xml\n`);
  await put(outputDirectory, "static-route-map.json", `${JSON.stringify(routeMap, null, 2)}\n`);
  await put(outputDirectory, "deployment-manifest.json", `${JSON.stringify(manifest, null, 2)}\n`);

  return { profile: profile.siteName, outputDirectory, manifest };
}

export async function buildStaticSnapshotFromFile(inputFile, outputDirectory) {
  const snapshot = JSON.parse(await readFile(inputFile, "utf8"));
  return buildStaticSnapshot(snapshot, outputDirectory);
}
