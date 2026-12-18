import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const [source = 'public', destination = '.pages-deploy'] = process.argv.slice(2);
execFileSync(process.execPath, [fileURLToPath(new URL('./prepare-pages-tree.mjs', import.meta.url)), source, destination], { stdio: 'inherit' });
const root = path.resolve(destination), removed = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.isFile() && entry.name.endsWith('.json')) {
      const value = JSON.parse(fs.readFileSync(file));
      // Only new operational artifacts are removed; legacy accepted files are preserved.
      if ((entry.name === 'checkout-package.json' && value.schemaVersion === 2 && value.private_capture_receipt) ||
          (entry.name === 'official-validator-receipt.json' && value.schemaVersion === 2 && value.private_capture_receipt_sha256) ||
          (entry.name === 'audit.json' && (value.automatedSource || ['GitHub Actions isolated anonymous Playwright context','GitHub Actions with isolated anonymous cloud Playwright browser'].includes(value.browserRoute)))) {
        fs.rmSync(file); removed.push(path.relative(root, file));
      }
    }
  }
}
walk(root);
const receipt = { schemaVersion: 2, status: 'automated_checkout_public_tree_sanitized', operationalArtifactsRemoved: removed, legacyAcceptedFilesPreserved: true, originalsTransformed: false };
fs.writeFileSync(path.join(path.dirname(root), 'automated-checkout-sanitizer-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt));
