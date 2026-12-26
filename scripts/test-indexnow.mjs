import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { payload, snapshots, contentFingerprint, submit, stateStore } from './submit-indexnow.mjs';

const config = { siteCode: 'VIP10', origin: 'https://growthguysvip10.ca', key: 'a'.repeat(32), urlPaths: ['/', '/vip10/'] };
const time = Date.parse('2026-12-17T01:00:00Z');
const publication = { site: 'VIP10', canonical_origin: config.origin, publication_status: 'live_publication_confirmed', source_commit: 'b'.repeat(40), workflow_run_id: '123', current_record_reference: 'vip10-checkout-original', observed_at: '2026-12-16T05:26:00Z', confirmed_at: new Date(time).toISOString() };
const env = { GITHUB_ACTIONS: 'true', GITHUB_ACTOR: 'harrysandhar01-web', GITHUB_REF: 'refs/heads/main', GITHUB_SHA: publication.source_commit, GITHUB_RUN_ID: '123' };
const fingerprints = Object.fromEntries(payload(config).urlList.map(url => [url, 'c'.repeat(64)]));
function options(responses = [new Response('', { status: 200 })]) {
  const calls = [], waits = [];
  return { calls, waits, now: () => time, fingerprints, sleep: async ms => waits.push(ms), fetcher: async (url, init) => {
    calls.push({ url, init });
    if (init?.method === 'POST') {
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return next;
    }
    return new Response(config.key + '\n', { status: 200 });
  } };
}
test('separate exact lane host and key location', () => {
  const p = payload(config); assert.equal(p.host, 'growthguysvip10.ca'); assert.equal(p.keyLocation, config.origin + '/' + config.key + '.txt');
  assert.throws(() => payload({ ...config, origin: 'https://growthguysgrowth10.ca' }), /exact_site_origin/);
  assert.throws(() => payload({ ...config, key: 'secret' }), /valid_ownership_key/);
  const growth = payload({ ...config, siteCode: 'GROWTH10', origin: 'https://growthguysgrowth10.ca', urlPaths: ['/growth10/'] });
  assert.deepEqual(growth.urlList, ['https://growthguysgrowth10.ca/growth10/']);
});
test('reject external private query and noncanonical paths', () => {
  for (const p of ['https://growthguys.com/', '//growthguys.com/', '/api/', '/evidence/', '/owner-records/', '/vip10/?fresh=1', '/vip10', '/../']) assert.throws(() => payload({ ...config, urlPaths: [p] }), /canonical_route/);
  assert.throws(() => payload({ ...config, urlPaths: [] }), /bounded_public/);
  assert.equal(payload({ ...config, urlPaths: ['/', '/'] }).urlList.length, 1);
});
test('date-only or date-based record-link changes do not produce fresh content', () => {
  const a = '<p>Verified December 16, 2026 2026-12-16T05:26:00Z vip10-checkout-20261216052600-49727167244</p>';
  const b = '<p>Verified December 17, 2026 2026-12-17T05:26:00Z vip10-checkout-20261217052600-49727167245</p>';
  assert.equal(contentFingerprint(a), contentFingerprint(b));
  assert.notEqual(contentFingerprint(a), contentFingerprint(a + '<p>Canadian code terms</p>'));
});
test('prepared pages must have exact indexable public canonicals', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'indexnow-test-'));
  try {
    for (const p of config.urlPaths) { fs.mkdirSync(path.join(root, p), { recursive: true }); fs.writeFileSync(path.join(root, p, 'index.html'), `<link rel="canonical" href="${config.origin + p}"><h1>VIP10</h1>`); }
    assert.equal(Object.keys(snapshots(config, root)).length, 2);
    fs.writeFileSync(path.join(root, 'vip10/index.html'), '<link rel="canonical" href="https://growthguysgrowth10.ca/">');
    assert.throws(() => snapshots(config, root), /indexable_exact_canonical/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('owner main fresh deployment same source and same run are mandatory', async () => {
  for (const change of [{ GITHUB_ACTIONS: 'false' }, { GITHUB_ACTOR: 'other' }, { GITHUB_REF: 'refs/heads/preview' }]) await assert.rejects(submit(config, publication, { ...env, ...change }, options()), /owner_main/);
  for (const change of [{ site: 'GROWTH10' }, { canonical_origin: 'https://growthguysgrowth10.ca' }, { source_commit: 'wrong' }, { workflow_run_id: '122' }, { publication_status: 'not_confirmed' }, { confirmed_at: 'invalid' }, { confirmed_at: '2026-12-16T01:00:00Z' }]) await assert.rejects(submit(config, { ...publication, ...change }, env, options()), /fresh_same_run_source/);
  await assert.rejects(submit(config, publication, env, { ...options(), fingerprints: {} }), /fingerprints/);
  await assert.rejects(submit(config, publication, env, { ...options(), prior: { site: 'GROWTH10' } }), /cross_site/);
});
test('HTTP200 is receipt only, never indexing ranking Google or merchant success', async () => {
  const o = options(), r = await submit(config, publication, env, o);
  assert.equal(r.submitted, true); assert.equal(r.status, 'URLs_received_not_indexing_confirmation');
  for (const k of ['googleSubmission', 'indexingConfirmed', 'rankingRecoveryConfirmed', 'merchantContacted', 'acceptedRecordsModified']) assert.equal(r[k], false);
  assert.equal(o.calls.length, 2); assert.equal(o.calls[0].init.redirect, 'error');
  assert.deepEqual(JSON.parse(o.calls[1].init.body).urlList, payload(config).urlList);
});
test('HTTP202 preserves pending key-validation status', async () => {
  const r = await submit(config, publication, env, options([new Response('', { status: 202 })]));
  assert.equal(r.submitted, true); assert.equal(r.status, 'URLs_received_key_validation_pending'); assert.equal(r.indexingConfirmed, false);
});
test('unchanged content and five-minute spacing avoid duplicate posts', async () => {
  const o = { ...options(), prior: { site: 'VIP10', fingerprints } }, r = await submit(config, publication, env, o);
  assert.equal(r.status, 'unchanged_content_not_resubmitted'); assert.equal(o.calls.length, 0);
  const n = { ...options(), prior: { site: 'VIP10', fingerprints: {}, receivedAt: new Date(time - 1000).toISOString() } };
  assert.equal((await submit(config, publication, env, n)).status, 'meaningful_change_deferred_minimum_five_minute_spacing'); assert.equal(n.calls.length, 0);
});
test('only changed canonical URLs are submitted', async () => {
  const urls = payload(config).urlList, o = { ...options(), prior: { fingerprints: { [urls[0]]: fingerprints[urls[0]] } } };
  const r = await submit(config, publication, env, o); assert.deepEqual(r.urlList, [urls[1]]);
});
test('ownership capture recovery remains bounded and POST waits for exact key', async () => {
  const o = options(); let reads = 0;
  const base = o.fetcher; o.fetcher = async (url, init) => init?.method === 'POST' ? base(url, init) : (++reads < 3 ? new Response('not-ready', { status: 404 }) : new Response(config.key));
  const r = await submit(config, publication, env, o); assert.equal(r.submitted, true); assert.equal(reads, 3); assert.deepEqual(o.waits, [3000, 6000]);
  const bad = options(); bad.fetcher = async () => new Response('wrong-key', { status: 200 });
  const b = await submit(config, publication, env, bad); assert.equal(b.submitted, false); assert.equal(b.attempts.filter(x => x.stage === 'submission').length, 0);
});
test('429 Retry-After honored within limit; long delays do not busy retry', async () => {
  const o = options([new Response('', { status: 429, headers: { 'Retry-After': '2' } }), new Response('', { status: 200 })]);
  assert.equal((await submit(config, publication, env, o)).submitted, true); assert.deepEqual(o.waits, [2000]);
  const long = options([new Response('', { status: 429, headers: { 'Retry-After': '300' } })]);
  assert.equal((await submit(config, publication, env, long)).submitted, false); assert.equal(long.waits.length, 0);
});
test('retryable responses bounded at three and nonretryable403 stops', async () => {
  const o = options([new Response('', { status: 503 }), new Response('', { status: 503 }), new Response('', { status: 503 })]);
  const r = await submit(config, publication, env, o); assert.equal(r.submitted, false); assert.equal(r.attempts.filter(a => a.stage === 'submission').length, 3);
  const denied = options([new Response('', { status: 403 })]); assert.equal((await submit(config, publication, env, denied)).httpStatus, 403); assert.equal(denied.waits.length, 0);
});
test('ambiguous POST timeout retains failure without automatic duplicate post', async () => {
  const o = options([Error('network timeout')]), r = await submit(config, publication, env, o);
  assert.equal(r.submitted, false); assert.equal(r.error, 'network timeout'); assert.equal(o.calls.length, 2);
});
test('durable state uses only exact owner repository and separate branch with SHA compare-and-swap', () => {
  const e = { ...env, GITHUB_REPOSITORY: 'harrysandhar01-web/growth-guys-vip10-static' }, calls = [];
  const api = (endpoint, method = 'GET', body) => {
    calls.push({ endpoint, method, body });
    if (endpoint.includes('/git/ref/')) return { object: { sha: e.GITHUB_SHA } };
    if (method === 'PUT') return { commit: { sha: 'new-state-commit' }, content: { sha: 'new-file-sha' } };
    return { sha: 'prior-file-sha', content: Buffer.from(JSON.stringify({ site: 'VIP10', fingerprints })).toString('base64') };
  };
  const s = stateStore(config, e, api); assert.equal(s.prior.site, 'VIP10');
  assert.equal(s.persist({ site: 'VIP10', fingerprints }).commit, 'new-state-commit');
  assert.equal(calls.at(-1).body.sha, 'prior-file-sha'); assert.equal(calls.at(-1).body.branch, 'indexnow-state/vip10');
  assert.throws(() => stateStore(config, { ...e, GITHUB_REPOSITORY: 'harrysandhar01-web/growth-guys-growth10-static' }, api), /exact_owner_repository/);
});
test('initial state creation is atomic and existing missing state cannot silently reset deduplication', () => {
  const e = { ...env, GITHUB_REPOSITORY: 'harrysandhar01-web/growth-guys-vip10-static' }, calls = [];
  const api = (endpoint, method = 'GET', body) => {
    calls.push({ endpoint, method, body });
    if (method === 'POST') return {};
    if (method === 'PUT') return { commit: { sha: 'first-state' }, content: { sha: 'first-file' } };
    throw Error('HTTP404');
  };
  const s = stateStore(config, e, api); assert.deepEqual(s.prior, {}); s.persist({ site: 'VIP10' });
  assert.equal(calls.find(x => x.method === 'POST').body.ref, 'refs/heads/indexnow-state/vip10');
  assert.equal(calls.at(-1).body.sha, undefined);
  assert.throws(() => stateStore(config, e, (endpoint) => { if (endpoint.includes('/git/ref/')) return {}; throw Error('HTTP404'); }), /404/);
});

test('bind owner dispatch and published commit without accepting unrelated revisions or artifacts', async () => {
  const {execFileSync} = await import('node:child_process');
  const {createHash} = await import('node:crypto');
  const {requirePublication} = await import('./submit-indexnow.mjs');
  const cwd=process.cwd(), root=fs.mkdtempSync(path.join(os.tmpdir(),'indexnow-bind-'));
  const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
  try {
    process.chdir(root);
    git('init','-q');
    const commit=subject=>git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','--allow-empty','-qm',subject);
    commit('dispatch');
    for(const code of ['VIP10','GROWTH10']) {
      const profile=code.toLowerCase(), repo='harrysandhar01-web/growth-guys-'+profile+'-static';
      const ref=profile+'-checkout-20261217000000-123', parent=git('rev-parse','HEAD');
      const config={siteCode:code,origin:'https://growthguys'+profile+'.ca'};
      const record={code,record_reference:ref,observed_at:publication.observed_at,evidence_url:'/evidence/'+ref+'/checkout.webp'};
      const file='.pages-deploy'+record.evidence_url;
      fs.mkdirSync(path.dirname(file),{recursive:true});
      fs.writeFileSync(file,'fixture');
      for(const dir of ['public','.pages-deploy']) {
        fs.mkdirSync(dir+'/api',{recursive:true});
        fs.writeFileSync(dir+'/api/current-record.json',JSON.stringify(dir==='public'?{...record,evidence_sha256:createHash('sha256').update('fixture').digest('hex')}:record));
      }
      git('add','public');
      commit('Owner approved '+profile+' record '+ref);
      const head=git('rev-parse','HEAD');
      const e={...env,GITHUB_SHA:code==='VIP10'?head:parent,GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_REPOSITORY:repo,
        GITHUB_RUN_ATTEMPT:'1',GITHUB_WORKFLOW_REF:repo+'/.github/workflows/owner-manual-publish.yml@refs/heads/main'};
      const p={...publication,site:code,canonical_origin:config.origin,current_record_reference:ref,workflow_run_attempt:'1',source_commit:code==='VIP10'?parent:head};
      const check=(delta={},vars={})=>requirePublication(config,{...p,...delta},{...e,...vars},()=>time);
      assert.equal(check(),head);
      for(const delta of [{source_commit:'f'.repeat(40)},{workflow_run_id:'8'},{workflow_run_attempt:'2'},{current_record_reference:ref+'7'},{confirmed_at:'2020-01-01T00:00:00Z'}])
        assert.throws(()=>check(delta));
      assert.throws(()=>check({},{GITHUB_WORKFLOW_REF:'wrong'}));
      fs.writeFileSync(file,'changed');
      assert.throws(()=>check());
    }
  } finally {process.chdir(cwd);fs.rmSync(root,{recursive:true,force:true});}
});
