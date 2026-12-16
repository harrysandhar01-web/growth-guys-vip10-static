import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
const script = path.resolve('scripts/validate-current-record-projection.mjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'public-projection-contract-'));
const output = path.join(dir, 'public');
try {
  const sanitize = spawnSync(process.execPath, ['scripts/sanitize-automated-checkout-tree.mjs', 'public', output], { encoding: 'utf8' });
  assert.equal(sanitize.status, 0, sanitize.stderr);
  const run = () => spawnSync(process.execPath, [script, output], { encoding: 'utf8' });
  const currentFile = path.join(output, 'api/current-record.json');
  const current = JSON.parse(fs.readFileSync(currentFile));
  const archiveFile = path.join(output, 'owner-records', current.record_reference, 'record.json');
  const archiveOriginal = fs.readFileSync(archiveFile);
  test('sanitized public projection validates without private publication state', () => {
    assert.equal(fs.existsSync(path.join(output, 'owner-publication-state.json')), false);
    assert.equal(run().status, 0);
  });
  for (const [field, value] of [['code', current.code === 'VIP10' ? 'GROWTH10' : 'VIP10'], ['observed_at', '2026-12-01T00:00:00Z'], ['discount_cad', '999.00'], ['evidence_url', 'https://example.com/wrong-evidence.png']]) {
    test('accepted archive mismatch rejects changed ' + field, () => {
      try { const changed = JSON.parse(archiveOriginal); changed[field] = value; fs.writeFileSync(archiveFile, JSON.stringify(changed)); assert.notEqual(run().status, 0); }
      finally { fs.writeFileSync(archiveFile, archiveOriginal); }
    });
  }
  test('missing accepted archive never falls back to legacy current projection', () => {
    const hidden = archiveFile + '.retained-test';
    fs.renameSync(archiveFile, hidden);
    try { assert.notEqual(run().status, 0); } finally { fs.renameSync(hidden, archiveFile); }
  });
} finally { process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true })); }
