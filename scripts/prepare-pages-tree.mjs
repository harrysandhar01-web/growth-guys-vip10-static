import fs from 'node:fs';
import path from 'node:path';

const source = path.resolve(process.argv[2] || 'public');
const destination = path.resolve(process.argv[3] || '.pages-deploy');
if (!fs.existsSync(source)) throw new Error('pages_source_missing');
fs.rmSync(destination, { recursive: true, force: true });
fs.cpSync(source, destination, { recursive: true });

const referencedFolders = new Set();
const collectEvidence = value => {
  if (typeof value !== 'string') return;
  for (const match of value.matchAll(/(?:https?:\/\/[^/]+)?\/evidence\/([^/]+)/g)) {
    if (/^[A-Za-z0-9._-]+$/.test(match[1])) referencedFolders.add(match[1]);
  }
};
const collectJson = relative => {
  const file = path.join(source, relative);
  if (!fs.existsSync(file)) return;
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    const visit = item => {
      if (typeof item === 'string') collectEvidence(item);
      else if (Array.isArray(item)) item.forEach(visit);
      else if (item && typeof item === 'object') Object.values(item).forEach(visit);
    };
    visit(value);
  } catch { /* only valid accepted JSON roots can authorize evidence */ }
};

// Only these accepted/publication roots may retain evidence. Do not scan arbitrary
// JSON, deployment metadata, candidate packages, audits, or self-referential files.
collectJson('api/current-record.json');
collectJson('owner-records/current.json');
collectJson('verification-feed.json');
const ownerRoot = path.join(source, 'owner-records');
if (fs.existsSync(ownerRoot)) {
  for (const entry of fs.readdirSync(ownerRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    collectJson(path.join('owner-records', entry.name, 'record.json'));
  }
}

const evidenceRoot = path.join(destination, 'evidence');
const removed = [];
if (fs.existsSync(evidenceRoot)) {
  for (const entry of fs.readdirSync(evidenceRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!referencedFolders.has(entry.name)) {
      fs.rmSync(path.join(evidenceRoot, entry.name), { recursive: true, force: true });
      removed.push(entry.name);
    }
  }
}
const report = {
  status: 'sanitized_pages_tree', source, destination,
  evidence_allowlist_sources: ['api/current-record.json', 'owner-records/current.json', 'verification-feed.json', 'owner-records/*/record.json'],
  retained_evidence_folders: [...referencedFolders].sort(),
  removed_unreferenced_evidence_folders: removed.sort()
};
fs.writeFileSync(path.join(destination, 'PAGES_SANITIZATION_RECEIPT.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
