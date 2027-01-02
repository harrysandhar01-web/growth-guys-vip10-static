import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exactCommittedAutomatedEvent, retainOriginalTree } from '../lib/publication-recovery-source.mjs';
const pkg = { code: 'VIP10', event_key: 'vip10-original', observed_at: '2026-12-17T04:03:00Z', original_screenshot: { sha256: 'a'.repeat(64) } };
const current = { code: pkg.code, run_type: 'automated', evidence_event_key: pkg.event_key, observed_at: pkg.observed_at, evidence_sha256: pkg.original_screenshot.sha256 };
test('exact committed automated event is reusable without new observation', () => assert.equal(exactCommittedAutomatedEvent(current, pkg), true));
for (const field of ['code', 'run_type', 'evidence_event_key', 'observed_at', 'evidence_sha256']) test(`different ${field} cannot become exact event recovery`, () => assert.equal(exactCommittedAutomatedEvent({ ...current, [field]: 'different' }, pkg), false));
test('original file JSON/JPEG/archive bytes and existing mtime remain unchanged on same-source recovery', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retained-original-test-'));
  try { const source = path.join(dir, 'source'), dest = path.join(dir, 'dest'); fs.mkdirSync(source); fs.mkdirSync(dest); const date = new Date('2026-12-01T00:00:00Z');
    for (const [name, bytes] of [['original.json', Buffer.from('{ "observedAt": "original" }\n')], ['original.jpeg', Buffer.from([255,216,255,217])], ['archive.zip', Buffer.from('original archive bytes')]]) { fs.writeFileSync(path.join(source,name), bytes); fs.writeFileSync(path.join(dest,name), bytes); fs.utimesSync(path.join(dest,name),date,date); }
    const before = Object.fromEntries(fs.readdirSync(dest).map(n => [n, { bytes: fs.readFileSync(path.join(dest,n)), mtime: fs.statSync(path.join(dest,n)).mtimeMs }])); retainOriginalTree(source,dest);
    for (const name of Object.keys(before)) { assert.deepEqual(fs.readFileSync(path.join(dest,name)),before[name].bytes); assert.equal(fs.statSync(path.join(dest,name)).mtimeMs,before[name].mtime); }
    fs.writeFileSync(path.join(source,'new-private.json'),'exact original'); fs.utimesSync(path.join(source,'new-private.json'),date,date); retainOriginalTree(source,dest); assert.equal(fs.statSync(path.join(dest,'new-private.json')).mtimeMs,date.getTime());
    fs.writeFileSync(path.join(source,'original.json'),'tampered'); assert.throws(() => retainOriginalTree(source,dest), /collision/); assert.deepEqual(fs.readFileSync(path.join(dest,'original.json')),before['original.json'].bytes);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
test('source or destination symlink cannot rewrite evidence', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retained-symlink-test-')); try { fs.writeFileSync(path.join(dir,'original'),'bytes'); fs.symlinkSync(path.join(dir,'original'),path.join(dir,'link')); assert.throws(()=>retainOriginalTree(path.join(dir,'link'),path.join(dir,'dest')), /symlink/); assert.throws(()=>retainOriginalTree(path.join(dir,'original'),path.join(dir,'link')), /collision/); } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});
