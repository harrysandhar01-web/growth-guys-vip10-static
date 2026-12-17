import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
const script = path.resolve('scripts/validate-current-record-projection.mjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'public-projection-contract-'));
const aliasFixture = path.join(dir, 'source');
const output = path.join(dir, 'public');
try {
  fs.cpSync('public', aliasFixture, { recursive: true });
  const fixtureCurrentFile = path.join(aliasFixture, 'api/current-record.json');
  const fixtureCurrent = JSON.parse(fs.readFileSync(fixtureCurrentFile));
  const fixtureArchiveFile = path.join(aliasFixture, 'owner-records', fixtureCurrent.record_reference, 'record.json');
  const canonicalOriginal = fs.readFileSync(fixtureCurrentFile);
  const archiveOriginal = fs.readFileSync(fixtureArchiveFile);
  const aliasSync = spawnSync(process.execPath, ['scripts/sync-api-aliases.mjs', aliasFixture], { encoding: 'utf8' });
  assert.equal(aliasSync.status, 0, aliasSync.stderr || aliasSync.stdout);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(aliasFixture, 'current-record.json'))), fixtureCurrent);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(aliasFixture, 'api/current-record'))), fixtureCurrent);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(aliasFixture, 'api/variants/index.html'))).record, fixtureCurrent);
  assert.deepEqual(fs.readFileSync(fixtureCurrentFile), canonicalOriginal, 'canonical accepted record changed');
  assert.deepEqual(fs.readFileSync(fixtureArchiveFile), archiveOriginal, 'accepted archive record changed');

  const sanitize = spawnSync(process.execPath, ['scripts/sanitize-automated-checkout-tree.mjs', 'public', output], { encoding: 'utf8' });
  assert.equal(sanitize.status, 0, sanitize.stderr);
  const run = () => spawnSync(process.execPath, [script, output], { encoding: 'utf8' });
  const currentFile = path.join(output, 'api/current-record.json');
  const current = JSON.parse(fs.readFileSync(currentFile));
  const archiveFile = path.join(output, 'owner-records', current.record_reference, 'record.json');
  const sanitizedArchiveOriginal = fs.readFileSync(archiveFile);
  test('sanitized public projection validates without private publication state', () => {
    assert.equal(fs.existsSync(path.join(output, 'owner-publication-state.json')), false);
    assert.equal(run().status, 0);
  });
  for (const [field, value] of [['code', current.code === 'VIP10' ? 'GROWTH10' : 'VIP10'], ['observed_at', '2026-12-01T00:00:00Z'], ['discount_cad', '999.00'], ['evidence_url', 'https://example.com/wrong-evidence.png']]) {
    test('accepted archive mismatch rejects changed ' + field, () => {
      try { const changed = JSON.parse(sanitizedArchiveOriginal); changed[field] = value; fs.writeFileSync(archiveFile, JSON.stringify(changed)); assert.notEqual(run().status, 0); }
      finally { fs.writeFileSync(archiveFile, sanitizedArchiveOriginal); }
    });
  }
  test('missing accepted archive never falls back to legacy current projection', () => {
    const hidden = archiveFile + '.retained-test';
    fs.renameSync(archiveFile, hidden);
    try { assert.notEqual(run().status, 0); } finally { fs.renameSync(hidden, archiveFile); }
  });
} finally { process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true })); }
