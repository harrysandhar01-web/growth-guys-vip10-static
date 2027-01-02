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

test('VIP10 observation seconds cannot mask or impersonate stale amounts', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vip10-projection-time-'));
  t.after(() => fs.rmSync(root, {recursive:true, force:true}));
  fs.mkdirSync(path.join(root, 'api'));
  const observed = '2027-01-01T20:07:45.001Z';
  const record = {observed_at:observed, record_reference:'fixture-ref', record_url:'/owner-records/fixture-ref/',
    subtotal_cad:'30.00', discount_cad:'3.00', total_cad:'27.00'};
  fs.writeFileSync(path.join(root, 'api/current-record.json'), JSON.stringify(record));
  const html = '<head>January 1, 2027 fixture-ref</head><section class="current-record-refresh" ' +
    'data-observed-at="' + observed + '" data-observation-date="2027-01-01T20:07:32.401Z">' +
    'January 1, 2027 /owner-records/fixture-ref/ $3.00</section>';
  for (const page of ['', 'vip10', 'growth-guys-discount-code', 'does-vip10-work', 'how-we-verify', 'verification-archive']) {
    fs.mkdirSync(path.join(root,page), {recursive:true});
    fs.writeFileSync(path.join(root,page,'index.html'),html);
  }
  const run = () => spawnSync(process.execPath, ['scripts/validate-current-facing-projection.mjs', root], {encoding:'utf8'});
  const good = run();
  assert.equal(good.status, 0, good.stderr);
  for (const amount of ['32.40','36.00','45.00','52.40']) {
    fs.writeFileSync(path.join(root,'index.html'),html.replace('</section>', ' $'+amount+'</section>'));
    const bad = run();
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /stale current module field/);
  }
});

test('source and Pages current card match the exact accepted record despite historical links', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'current-card-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  fs.mkdirSync(path.join(root,'api'));
  const api = 'api/current-record.json';
  const current = JSON.parse(fs.readFileSync('public/'+api));
  const html = fs.readFileSync('public/index.html','utf8');
  const check = dest => spawnSync('python3',['-B','scripts/assert-current-record-parity.py','public',dest],{encoding:'utf8'});
  const staged = check(fs.existsSync('.pages-deploy/'+api) ? '.pages-deploy' : output);
  assert.equal(staged.status,0,staged.stderr);
  fs.writeFileSync(path.join(root,api),JSON.stringify(current));
  for (const f of ['api/current-record','deployment-manifest.json']) {
    fs.copyFileSync('public/'+f,path.join(root,f));
  }
  fs.writeFileSync(path.join(root,'index.html'),html);
  assert.equal(check(root).status,0);
  for (const [file,reason] of [['api/current-record',/alias mismatch/],['deployment-manifest.json',/manifest identity mismatch/]]) {
    fs.writeFileSync(path.join(root,file),'{}');
    assert.match(check(root).stderr,reason);
    fs.copyFileSync('public/'+file,path.join(root,file));
  }
  for (const value of [current.published_at,current.evidence_url,current.record_url]) {
    assert.ok(html.includes(value));
    fs.writeFileSync(path.join(root,'index.html'),html.replaceAll(value,'stale')+current.record_reference);
    assert.match(check(root).stderr,/homepage/);
  }
  fs.writeFileSync(path.join(root,'index.html'),html);
  fs.writeFileSync(path.join(root,api),JSON.stringify({...current,shipping_cad:'stale'}));
  assert.match(check(root).stderr,/source mismatch: shipping_cad/);
});
