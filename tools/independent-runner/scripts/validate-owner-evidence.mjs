import fs from "node:fs";
import path from "node:path";
import { intakeOwnerSuppliedEvidence } from "../lib/owner-evidence-intake.mjs";

const manifestPath = process.argv[2];
if (!manifestPath) {
  console.error("usage: node validate-owner-evidence.mjs <manifest.json>");
  process.exit(2);
}
const input = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const result = intakeOwnerSuppliedEvidence(input);
const output = { ...result, sourceManifest: path.basename(manifestPath), publication: "blocked_until_explicit_owner_approval" };
console.log(JSON.stringify(output, null, 2));
if (!result.acceptedForReview) process.exit(1);
