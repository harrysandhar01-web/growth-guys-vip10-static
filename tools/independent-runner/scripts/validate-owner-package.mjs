import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { resolve, dirname, relative, basename } from "node:path";
import { createHash } from "node:crypto";
import { intakeOwnerSuppliedEvidence } from "../lib/owner-evidence-intake.mjs";

const PROFILE_CODES = Object.freeze({ vip10: "VIP10", growth10: "GROWTH10" });
const fail = (code) => { throw new Error(code); };
const money = (v) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
  const cents = Math.round(v * 100);
  return Math.abs(v * 100 - cents) < 1e-6 ? cents : null;
};
const safeFile = (root, name) => {
  if (typeof name !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(name)) fail("unsafe_evidence_filename");
  const full = resolve(root, name);
  if (dirname(full) !== resolve(root)) fail("evidence_path_escape");
  return full;
};
const isoDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? "") && !Number.isNaN(Date.parse(d + "T00:00:00Z"));
const zoneValid = (z) => { try { new Intl.DateTimeFormat("en", { timeZone: z }); return true; } catch { return false; } };
const textOf = (s) => String(s ?? "").normalize("NFKC").replace(/\s+/g, " ").trim();

export function validateLocalPackage(manifest, directory) {
  const profile = manifest?.profileId;
  if (!Object.hasOwn(PROFILE_CODES, profile) || manifest.code !== PROFILE_CODES[profile]) fail("profile_code_mismatch");
  if (manifest.source !== "owner-supplied" || manifest.ownerAttestation !== true) fail("owner_attestation_required");
  if (!isoDate(manifest.observation?.date) || !zoneValid(manifest.observation?.timezone)) fail("invalid_date_or_timezone");
  if (!Array.isArray(manifest.originals) || manifest.originals.length === 0) fail("missing_originals");
  if (manifest.originals.length > 8) fail("too_many_originals");
  if (manifest.originals.some(o => o.kind !== "original-screenshot" && o.kind !== "original-page-state")) fail("wrong_evidence_kind");
  const seen = new Set();
  const originalFiles = manifest.originals.map(o => {
    if (o.altered !== false || o.derived === true || o.isOriginal !== true) fail("original_attestation_required");
    if (typeof o.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(o.sha256)) fail("invalid_hash");
    if (o.profileId !== profile || o.code !== manifest.code) fail("cross_site_evidence");
    if (seen.has(o.filename)) fail("duplicate_evidence");
    seen.add(o.filename);
    const file = safeFile(directory, o.filename);
    if (!existsSync(file)) fail("evidence_file_missing");
    const bytes = readFileSync(file);
    if (bytes.length < 32 || bytes.length > 15 * 1024 * 1024) fail("invalid_evidence_file_size");
    if (createHash("sha256").update(bytes).digest("hex") !== o.sha256) fail("original_hash_mismatch");
    const ext = o.filename.toLowerCase();
    if (o.kind === "original-screenshot") {
      const png = bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex"));
      const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      const webp = bytes.toString("ascii",0,4)==="RIFF" && bytes.toString("ascii",8,12)==="WEBP";
      if (!(png && ext.endsWith(".png") || jpeg && /\.jpe?g$/.test(ext) || webp && ext.endsWith(".webp"))) fail("screenshot_signature_mismatch");
    } else if (!/\.(html|txt)$/.test(ext)) fail("page_state_extension_invalid");
    return {filename:o.filename,sha256:o.sha256,kind:o.kind};
  });
  const items = manifest.visibleFacts?.lineItems;
  const totals = manifest.visibleFacts?.totals;
  if (!Array.isArray(items) || items.length !== 1) fail("single_product_required");
  const item = items[0];
  if (!textOf(item.name) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100 || money(item.unitPrice) === null) fail("product_quantity_price_invalid");
  if (totals?.currency !== "CAD" || [totals.subtotal,totals.discount,totals.total].some(v => money(v) === null)) fail("visible_totals_required");
  const subtotal = money(totals.subtotal), discount = money(totals.discount), total = money(totals.total);
  const tax = money(totals.tax ?? 0), shipping = money(totals.shipping ?? 0);
  if (tax === null || shipping === null || discount <= 0 || discount > subtotal) fail("invalid_discount");
  if (money(item.unitPrice) * item.quantity !== subtotal) fail("line_item_subtotal_mismatch");
  if (subtotal - discount + tax + shipping !== total) fail("cart_arithmetic_mismatch");
  if (manifest.visibleFacts?.codeDisplayed !== manifest.code) fail("visible_code_mismatch");
  if (manifest.visibleFacts?.reviewedAgainstOriginal !== true) fail("visual_review_attestation_required");
  const base = intakeOwnerSuppliedEvidence({
    ...manifest,
    originals: manifest.originals.map(o=>({
      kind:"original-screenshot", sha256:o.sha256,
      url:"https://github.com/private-evidence/" + encodeURIComponent(o.filename),
      capturedAt:o.capturedAt,altered:o.altered
    }))
  });
  if (!base.acceptedForReview) fail("legacy_intake_invalid:" + base.errors.map(e=>e.code).join(","));
  return {
    schemaVersion:1, profileId:profile, code:manifest.code,
    acceptedForReview:true, status:"awaiting_independent_visual_and_owner_approval",
    publication:{state:"not_published",reason:"owner_approval_and_site_validation_required"},
    observation:manifest.observation,
    visibleFacts:manifest.visibleFacts,
    originals:originalFiles,
    warnings:["Checks hash, identity, manifest arithmetic and owner visual attestation. Independent reviewer must compare displayed cart values with originals before acceptance; hash does not prove screenshot authenticity."]
  };
}
if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  try {
    const [manifestFile, evidenceDir, outputFile] = process.argv.slice(2);
    if (!manifestFile || !evidenceDir || !outputFile) fail("usage: manifest.json evidence-directory output.json");
    const result = validateLocalPackage(JSON.parse(readFileSync(manifestFile,"utf8")),evidenceDir);
    mkdirSync(dirname(resolve(outputFile)),{recursive:true});
    writeFileSync(outputFile,JSON.stringify(result,null,2)+"\n",{mode:0o600});
    process.stdout.write("REVIEW_CANDIDATE_ONLY " + result.profileId + " " + result.code + "\n");
  } catch(e) { process.stderr.write("INTAKE_REJECTED " + e.message + "\n"); process.exitCode=1; }
}
