import fs from 'node:fs';
import path from 'node:path';

const source = path.resolve(process.argv[2] || 'public');
const destination = path.resolve(process.argv[3] || '.pages-deploy');
if (!fs.existsSync(source)) throw new Error('pages_source_missing');
fs.rmSync(destination, { recursive: true, force: true });
fs.cpSync(source, destination, { recursive: true });
const referencedFolders = new Set();
const collect = value => {
  if (typeof value === 'string') {
    for (const match of value.matchAll(/(?:https?:\/\/[^/]+)?\/evidence\/([^/]+)/g)) referencedFolders.add(match[1]);
  } else if (Array.isArray(value)) value.forEach(collect);
  else if (value && typeof value === 'object') Object.values(value).forEach(collect);
};
const walk = dir => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.name.endsWith('.json')) {
      try { collect(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* non-record JSON is irrelevant to evidence allowlisting */ }
    }
  }
};
walk(source);
const evidenceRoot = path.join(destination, 'evidence');
let removed = [];
if (fs.existsSync(evidenceRoot)) {
  for (const entry of fs.readdirSync(evidenceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!referencedFolders.has(entry.name)) {
      fs.rmSync(path.join(evidenceRoot, entry.name), { recursive: true, force: true });
      removed.push(entry.name);
    }
  }
}
const report = { status: 'sanitized_pages_tree', source, destination, retained_evidence_folders: [...referencedFolders].sort(), removed_unreferenced_evidence_folders: removed.sort() };
fs.writeFileSync(path.join(destination, 'PAGES_SANITIZATION_RECEIPT.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
