import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-sanitizer-'));
try {
  const source = path.join(tmp, 'public');
  const out = path.join(tmp, 'deploy');
  fs.cpSync('public', source, { recursive: true });
  const current = JSON.parse(fs.readFileSync(path.join(source, 'api/current-record.json'), 'utf8'));
  const acceptedFolder = current.evidence_url?.match(/\/evidence\/([^/]+)/)?.[1];
  assert.ok(acceptedFolder, 'fixture must contain accepted current evidence');
  const candidateFolder = 'synthetic-unaccepted-candidate';
  fs.mkdirSync(path.join(source, 'evidence', candidateFolder), { recursive: true });
  fs.writeFileSync(path.join(source, 'evidence', candidateFolder, 'candidate.txt'), 'must not ship');
  fs.writeFileSync(path.join(source, 'candidate.json'), JSON.stringify({ evidence_url: `/evidence/${candidateFolder}/candidate.txt` }));
  const manifest = JSON.parse(fs.readFileSync(path.join(source, 'deployment-manifest.json'), 'utf8'));
  manifest.self_reference = `/evidence/${candidateFolder}/candidate.txt`;
  fs.writeFileSync(path.join(source, 'deployment-manifest.json'), JSON.stringify(manifest));
  execFileSync(process.execPath, ['scripts/prepare-pages-tree.mjs', source, out], { stdio: 'pipe' });
  assert.equal(fs.existsSync(path.join(out, 'evidence', acceptedFolder)), true, 'accepted current evidence was removed');
  assert.equal(fs.existsSync(path.join(out, 'evidence', candidateFolder)), false, 'unaccepted candidate leaked');
  const receipt = JSON.parse(fs.readFileSync(path.join(out, 'PAGES_SANITIZATION_RECEIPT.json'), 'utf8'));
  assert.ok(receipt.retained_evidence_folders.includes(acceptedFolder));
  assert.ok(receipt.removed_unreferenced_evidence_folders.includes(candidateFolder));
  assert.deepEqual(receipt.evidence_allowlist_sources, ['api/current-record.json', 'owner-records/current.json', 'verification-feed.json', 'owner-records/*/record.json']);
  console.log('pages sanitizer retained accepted evidence and excluded candidate/self-reference metadata');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
