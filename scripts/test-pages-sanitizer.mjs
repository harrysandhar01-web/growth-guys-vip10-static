import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.cwd();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pages-sanitizer-'));
try {
  const source = path.join(tmp, 'public');
  const out = path.join(tmp, 'deploy');
  fs.cpSync('public', source, { recursive: true });
  execFileSync(process.execPath, ['scripts/prepare-pages-tree.mjs', source, out], { stdio: 'pipe' });
  const candidates = fs.readdirSync(path.join(source, 'evidence')).filter(name => /2026-12-01/.test(name));
  for (const candidate of candidates) assert.equal(fs.existsSync(path.join(out, 'evidence', candidate)), false, 'unaccepted candidate leaked: ' + candidate);
  const current = JSON.parse(fs.readFileSync(path.join(source, 'api/current-record.json'), 'utf8'));
  const acceptedFolder = current.evidence_url?.match(/\/evidence\/([^/]+)/)?.[1];
  if (acceptedFolder) assert.equal(fs.existsSync(path.join(out, 'evidence', acceptedFolder)), true, 'accepted evidence was removed');
  assert.equal(fs.existsSync(path.join(out, 'PAGES_SANITIZATION_RECEIPT.json')), true);
  console.log('pages sanitizer retained accepted evidence and excluded unaccepted candidates');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
