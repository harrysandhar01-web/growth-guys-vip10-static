import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { buildStaticSnapshot } from "../lib/static-snapshot-builder.mjs";

const snapshot = {
  profileId: "vip10",
  code: "VIP10",
  canonicalOrigin: "https://growthguysvip10.ca",
  generatedAt: "2026-10-11T15:00:00Z",
  acceptedRecord: {
    accepted: true,
    eventKey: "vip10-2026-10-11-hcg-7000iu-candidate",
    code: "VIP10",
    observedAt: "2026-10-11T04:02:00Z",
    publishedAt: "2026-10-11T04:10:00Z",
    lineItems: [{ name: "HCG 7,000 IU — Single vial", quantity: 1, unitPrice: 40 }],
    totals: { currency: "CAD", subtotal: 40, discount: 4, tax: 0, total: 36 },
    publicEvidenceUrl: "https://example.test/evidence/vip10.jpg",
  },
};

async function withOutput(run) {
  const output = await mkdtemp(path.join(os.tmpdir(), "v3-static-"));
  try { return await run(output); } finally { await rm(output, { recursive: true, force: true }); }
}

test("an accepted VIP10 snapshot produces portable static pages, JSON, RSS, sitemap, and route map", async () => {
  await withOutput(async (output) => {
    const result = await buildStaticSnapshot(snapshot, output);
    assert.equal(result.manifest.deploymentState, "built_not_deployed");
    const current = JSON.parse(await readFile(path.join(output, "api/current-record.json"), "utf8"));
    const manifest = JSON.parse(await readFile(path.join(output, "deployment-manifest.json"), "utf8"));
    const homepage = await readFile(path.join(output, "index.html"), "utf8");
    const sitemap = await readFile(path.join(output, "sitemap.xml"), "utf8");
    assert.equal(current.code, "VIP10");
    assert.equal(current.record.eventKey, snapshot.acceptedRecord.eventKey);
    assert.equal(manifest.staticRoutes["/api/current-record"], "/api/current-record.json");
    assert.match(homepage, /VIP10 verified at checkout/);
    assert.match(sitemap, /growthguysvip10\.ca\/verification-archive\//);
  });
});

test("a non-accepted or cross-site snapshot is rejected before any static public artifact exists", async () => {
  await withOutput(async (output) => {
    await assert.rejects(
      () => buildStaticSnapshot({ ...snapshot, acceptedRecord: { ...snapshot.acceptedRecord, accepted: false } }, output),
      /accepted_record_required/,
    );
    await assert.rejects(
      () => buildStaticSnapshot({ ...snapshot, code: "GROWTH10" }, output),
      /profile_code_mismatch/,
    );
  });
});

test("a GROWTH10 snapshot has its own separate code and canonical origin", async () => {
  await withOutput(async (output) => {
    const growth = {
      ...snapshot,
      profileId: "growth10",
      code: "GROWTH10",
      canonicalOrigin: "https://growthguysgrowth10.ca",
      acceptedRecord: { ...snapshot.acceptedRecord, code: "GROWTH10", eventKey: "growth10-2026-10-11-ss31-candidate" },
    };
    await buildStaticSnapshot(growth, output);
    const homepage = await readFile(path.join(output, "index.html"), "utf8");
    const current = JSON.parse(await readFile(path.join(output, "api/current-record.json"), "utf8"));
    assert.match(homepage, /Growth Guys GROWTH10/);
    assert.equal(current.code, "GROWTH10");
  });
});

test("an accepted feed without a separately public publication time preserves that absence", async () => {
  await withOutput(async (output) => {
    const observedOnly = {
      ...snapshot,
      acceptedRecord: { ...snapshot.acceptedRecord, publishedAt: undefined },
    };
    await buildStaticSnapshot(observedOnly, output);
    const manifest = JSON.parse(await readFile(path.join(output, "deployment-manifest.json"), "utf8"));
    const archive = await readFile(path.join(output, "verification-archive/index.html"), "utf8");
    assert.equal(manifest.recordPublishedAt, null);
    assert.doesNotMatch(archive, /Published: undefined/);
  });
});

test("an accepted feed without a final total does not fabricate cart math", async () => {
  await withOutput(async (output) => {
    const partial = {
      ...snapshot,
      acceptedRecord: { ...snapshot.acceptedRecord, totals: { ...snapshot.acceptedRecord.totals, total: null } },
    };
    await buildStaticSnapshot(partial, output);
    const homepage = await readFile(path.join(output, "index.html"), "utf8");
    const feed = await readFile(path.join(output, "feed.xml"), "utf8");
    assert.match(homepage, /Not included in the accepted public feed/);
    assert.match(feed, /Final cart total not included in the accepted public feed/);
  });
});
