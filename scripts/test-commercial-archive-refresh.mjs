import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {publishAttestation} from './publish-owner-checkout-attestation.mjs';

test('a second full checkout followed by a private screenshot refreshes the commercial alias', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vip10-archive-'));
  try {
    fs.mkdirSync(path.join(root, 'api'));
    fs.mkdirSync(path.join(root, 'owner-records/latest'), {recursive:true});
    const current = JSON.stringify({code:'VIP10', record_reference:'latest', observed_at:'2026-12-22T17:00:00Z'});
    const archive = path.join(root, 'owner-records/latest/record.json');
    const alias = path.join(root, 'api/commercial-record.json');
    fs.writeFileSync(archive, current);
    fs.writeFileSync(path.join(root, 'api/current-record.json'), current);
    fs.writeFileSync(alias, '{"record_reference":"earlier"}');
    publishAttestation(root, {code:'VIP10', verification_date:'2026-12-23', checkout_confirmed:true},
      'harrysandhar01-web', new Date('2026-12-23T20:00:00Z'));
    assert.equal(fs.readFileSync(archive, 'utf8'), current);
    assert.equal(fs.readFileSync(alias, 'utf8'), current);
  } finally {
    fs.rmSync(root, {recursive:true, force:true});
  }
});
