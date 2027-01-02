import fs from "node:fs";
import path from "node:path";

const publicDir = path.resolve(process.argv[2] || "public");
const currentPath = path.join(publicDir, "api", "current-record.json");
const current = JSON.parse(fs.readFileSync(currentPath, "utf8"));
if (current.code !== "VIP10") throw new Error("api_alias_site_code_mismatch");

const apiDir = path.join(publicDir, "api");
fs.mkdirSync(apiDir, { recursive: true });
const json = `${JSON.stringify(current, null, 2)}\n`;
const variants = {
  schema_version: 1,
  site: "VIP10",
  code: "VIP10",
  canonical: "/api/current-record.json",
  aliases: ["/api/current-record", "/current-record.json", "/api/variants", "/api/variants/"],
  unsupported_static_variants: ["/api/current-record.json/", "/current-record.json/"],
  record_reference: current.record_reference,
  observed_at: current.observed_at,
  status: current.status,
  record: current,
  ...(current.verification_date_precision === 'date' && !current.observed_at ? {
    verification_date:current.verification_date,
    checkout_confirmation:{code:current.code,verification_date:current.verification_date,status:current.status}
  } : {}),
};
const variantsJson = `${JSON.stringify(variants, null, 2)}\n`;
fs.writeFileSync(path.join(apiDir, "current-record"), json);
fs.writeFileSync(path.join(publicDir, "current-record.json"), json);
fs.mkdirSync(path.join(apiDir, "variants"), { recursive: true });
// A full checkout supersedes the mutable commercial pointer; a date-only
// confirmation must never erase that separately retained commercial observation.
if (current.observation_type === 'checkout' && current.observed_at && current.record_reference) {
  fs.writeFileSync(path.join(apiDir, 'commercial-record.json'), json);
}
fs.writeFileSync(path.join(apiDir, "variants", "index.html"), variantsJson);
console.log(JSON.stringify({ status: "api_aliases_synchronized", site: "VIP10", record_reference: current.record_reference, routes: variants.aliases, unsupported_static_variants: variants.unsupported_static_variants }));
