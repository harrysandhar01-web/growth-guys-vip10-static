import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const workflow = fs.readFileSync(
  path.resolve(process.env.SUPERVISOR_SOURCE_ROOT || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../.."), ".github/workflows/owner-approved-publication.yml"),
  "utf8",
);

test("owner publication consumes the active site-separated owner-intake package", () => {
  assert.match(workflow, /package_directory:/);
  assert.match(workflow, /owner-intake\/\(vip10\|growth10\)/);
  assert.match(workflow, /Requested profile does not match owner-intake package/);
  assert.match(workflow, /validate-owner-package\.mjs/);
  assert.match(workflow, /\$PACKAGE_DIR\/manifest\.json/);
  assert.doesNotMatch(workflow, /owner-evidence\/\$PROFILE\/manifest\.json/);
});

test("owner publication remains pre-publication until the separate write and read-back", () => {
  assert.match(workflow, /PREPUBLICATION_BUNDLE\.json/);
  assert.match(workflow, /PUBLICATION_RECEIPT\.json/);
  assert.match(workflow, /cross-repository write and live read-back are still required/i);
});
