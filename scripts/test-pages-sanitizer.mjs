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
  const linked = path.join(tmp,'linked-source');
  fs.symlinkSync(source,linked,'dir');
  const original = fs.readFileSync(path.join(source,'api/current-record.json'));
  for (const target of [source,tmp,path.join(source,'nested'),linked,path.join(linked,'new','deploy')]) {
    assert.throws(()=>execFileSync(process.execPath,['scripts/prepare-pages-tree.mjs',source,target],{stdio:'pipe'}),
      error=>error.stderr.toString().includes('pages_source_output_overlap'));
    assert.deepEqual(fs.readFileSync(path.join(source,'api/current-record.json')),original);
  }
  // Keep these fixtures apart from the source and the actual build output.
  const trial = path.join(tmp,'trial');
  const prior = path.join(tmp,'prior');
  const alias = path.join(tmp,'trial-alias');
  fs.cpSync(source,trial,{recursive:true});
  fs.mkdirSync(prior);
  fs.writeFileSync(path.join(trial,'evidence','original'),'retained');
  fs.writeFileSync(path.join(prior,'record'),'published');
  fs.symlinkSync(trial,alias,'dir');
  const rejectLink = input => {
    assert.throws(()=>execFileSync(process.execPath,['scripts/prepare-pages-tree.mjs',input,prior],{stdio:'pipe'}),
      error=>error.stderr.toString().includes('pages_linked_source'));
    assert.equal(fs.readFileSync(path.join(trial,'evidence','original'),'utf8'),'retained');
    assert.equal(fs.readFileSync(path.join(prior,'record'),'utf8'),'published');
  };
  fs.symlinkSync('original',path.join(trial,'evidence','copy'));
  rejectLink(trial);
  fs.symlinkSync('unavailable',path.join(trial,'missing'));
  fs.unlinkSync(path.join(trial,'evidence','copy'));
  rejectLink(trial);
  rejectLink(alias);
  const live=JSON.parse(fs.readFileSync(path.join(source,'api/current-record.json')));
  if (live.verification_date_precision==='date' && !live.observed_at) {
    // Restore the whole immutable commercial fixture, not a Dec 19 pointer
    // mixed with Dec 20 projected HTML. Date-only sanitization has its own tests.
    const archive=execFileSync('git',['archive','93a6ec969e4fa388a057e7503c93dc6d4f04e962','public'],{maxBuffer:64*1024*1024});
    fs.rmSync(source,{recursive:true,force:true});
    execFileSync('tar',['-x','-C',tmp],{input:archive});
    const record=JSON.parse(fs.readFileSync(path.join(source,'owner-records/vip10-checkout-20261219041048-50445443359/record.json')));
    for(const rel of ['api/current-record.json','owner-records/current.json'])fs.writeFileSync(path.join(source,rel),JSON.stringify(record));
    fs.writeFileSync(path.join(source,'api/checkout-confirmation.json'),JSON.stringify({code:'VIP10',verification_date:'2026-12-19',status:'Verified at Checkout'}));
    fs.writeFileSync(path.join(source,'owner-publication-state.json'),JSON.stringify({profile:'vip10',code:'VIP10',latest:record.record_reference,observedAt:record.observed_at,submittedAt:record.published_at}));
    execFileSync('python3',['-B','scripts/project-existing-current-record.py','--public-dir',source],{stdio:'pipe'});
  }
  const current = JSON.parse(fs.readFileSync(path.join(source, 'api/current-record.json'), 'utf8'));
  const acceptedFolder = current.evidence_url?.match(/\/evidence\/([^/]+)/)?.[1];
  assert.ok(acceptedFolder, 'fixture must contain accepted current evidence');
  const privateFields = {
    source_task: 'private-task-fixture', evidence_event_key: 'private-event-fixture',
    source_record_reference: 'private-source-record-fixture', source_excerpt_url: '/private/source.html',
    evidence_sha256: current.evidence_sha256, record_source: 'private-builder-fixture',
    event_key: 'private-index-event-fixture', declared_sha256: 'private-index-hash-fixture',
    sha256: 'private-file-hash-fixture', hash: 'private-hash-fixture', source: 'private-source-fixture'
  };
  Object.assign(current, privateFields, { private_nested: { declared_hashes: ['private-list-fixture'], declared_hash_match: true } });
  fs.writeFileSync(path.join(source, 'api/current-record.json'), JSON.stringify(current, null, 2));
  const stale = { ...current, record_reference: 'stale-alias-regression-fixture' };
  fs.writeFileSync(path.join(source, 'current-record.json'), JSON.stringify(stale));
  fs.writeFileSync(path.join(source, 'api/variants/index.html'), JSON.stringify({ schema_version: 1,
    ...privateFields, record_reference: stale.record_reference, observed_at: stale.observed_at,
    verification_date: '2020-01-01', verification_date_precision: 'date',
    status: stale.status, record: stale }));
  const sourceBytes = new Map(['api/current-record.json', 'api/current-record', 'current-record.json',
    'api/variants/index.html'].map(file => [file, fs.readFileSync(path.join(source, file))]));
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
  const sourceCurrent = JSON.parse(fs.readFileSync(path.join(source, 'api/current-record.json'), 'utf8'));
  const deployedCurrent = JSON.parse(fs.readFileSync(path.join(out, 'api/current-record.json'), 'utf8'));
  for (const [file, bytes] of sourceBytes) {
    assert.deepEqual(fs.readFileSync(path.join(source, file)), bytes, `source ${file} changed`);
  }
  assert.ok(fs.statSync(path.join(out, 'api/current-record')).isDirectory(), 'slash alias must be a directory');
  for (const file of ['api/current-record/index.html', 'current-record.json']) {
    assert.deepEqual(fs.readFileSync(path.join(out, file)), fs.readFileSync(path.join(out, 'api/current-record.json')),
      `${file} must match sanitized current-record bytes`);
  }
  const deployedVariants = JSON.parse(fs.readFileSync(path.join(out, 'api/variants/index.html'), 'utf8'));
  assert.equal(deployedVariants.verification_date, deployedCurrent.verification_date);
  assert.equal(deployedVariants.verification_date_precision, deployedCurrent.verification_date_precision);
  assert.deepEqual(deployedVariants.record, deployedCurrent, 'variants nested record is stale or unsanitized');
  assert.equal(deployedVariants.record_reference, deployedCurrent.record_reference, 'variants identity is stale');
  assert.equal(deployedVariants.observed_at, deployedCurrent.observed_at, 'variants original timestamp changed');
  assert.ok(deployedVariants.aliases.includes('/api/current-record/'), 'slash alias missing from public contract');
  for (const key of Object.keys(privateFields)) assert.equal(Object.hasOwn(deployedVariants, key), false, `variants ${key} leaked`);
  for (const [key, value] of Object.entries(privateFields)) {
    assert.equal(sourceCurrent[key], value, `source provenance ${key} was altered`);
    assert.equal(Object.hasOwn(deployedCurrent, key), false, `private field ${key} leaked into deployment`);
  }
  assert.equal(Object.hasOwn(deployedCurrent.private_nested, 'declared_hashes'), false, 'nested private hash list leaked');
  assert.equal(Object.hasOwn(deployedCurrent.private_nested, 'declared_hash_match'), false, 'nested private hash flag leaked');
  assert.equal(deployedCurrent.record_reference, current.record_reference, 'public record identity changed');
  assert.equal(deployedCurrent.observed_at, current.observed_at, 'original observation timestamp changed');
  assert.equal(deployedCurrent.evidence_url, current.evidence_url, 'authorized evidence reference changed');
  for (const key of ['method', 'scope', 'browser_route', 'run_type']) {
    assert.equal(Object.hasOwn(deployedCurrent, key), false, `operational field ${key} leaked into deployment`);
  }
  // Compare against the accepted source, so a field stripped everywhere cannot pass.
  if (['Bitcoin', 'Interac e-Transfer', 'Credit or Visa Debit', 'Credit Card', 'Visa Debit', 'Card'].includes(current.payment_method)) {
    assert.equal(deployedCurrent.payment_method, current.payment_method, 'safe commercial payment label lost');
    const read = relative => JSON.parse(fs.readFileSync(path.join(out,relative),'utf8'));
    const ref = current.record_reference;
    for (const file of ['owner-records/current.json', 'owner-records/'+ref+'/record.json']) {
      const row = read(file);
      assert.equal(row.record_reference,ref,file);
      assert.equal(row.payment_method,current.payment_method,file);
    }
    const history = read('api/verification-history.json').records.filter(row=>row.record_reference===ref);
    assert.equal(history.length,1);
    assert.equal(history[0].payment_method,current.payment_method);
    for (const file of ['verification-feed.json','api/verification-feed.json']) {
      const feed = read(file);
      const rows = feed.records.filter(row=>row.recordReference===ref);
      assert.equal(rows.length,1,file);
      for (const row of [...rows,...Object.values(feed.health).filter(row=>row?.recordReference===ref)])
        assert.equal(row.paymentMethod ?? row.payment_method,current.payment_method,file);
    }
  }
  const publicText = fs.readFileSync(path.join(out, 'api/current-record.json'), 'utf8').toLowerCase();
  for (const term of ['manual verification', 'automated verification', 'laptop verification', 'operator', 'connected-laptop', 'internal approval', 'supervisor', 'workflow', 'documented checkout']) {
    assert.equal(publicText.includes(term), false, `operational wording ${term} leaked into deployment`);
  }
  for (const file of fs.readdirSync(out, { recursive: true })) {
    if (String(file).endsWith('.html')) {
      const html = fs.readFileSync(path.join(out, file), 'utf8').toLowerCase();
      assert.equal(/\bworkflow\b/.test(html), false, `workflow wording leaked into ${file}`);
    }
  }
  const receipt = JSON.parse(fs.readFileSync(path.join(tmp, 'pages-deploy-receipt.json'), 'utf8'));
  assert.ok(receipt.retained_evidence_folder_count >= 1);
  assert.ok(receipt.removed_unreferenced_evidence_folder_count >= 1);
  assert.equal(receipt.canonical_origin, 'https://growthguysvip10.ca');
  assert.ok(receipt.redacted_projection_fields.source_task > 0, 'redaction receipt missing field counts');
  assert.equal(fs.existsSync(path.join(out, 'PAGES_SANITIZATION_RECEIPT.json')), false, 'private sanitizer receipt leaked into public Pages root');
  console.log('pages sanitizer retained accepted evidence and excluded candidate/self-reference metadata');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
