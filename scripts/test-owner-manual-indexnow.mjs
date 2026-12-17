import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {payload} from './submit-indexnow.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config=JSON.parse(fs.readFileSync(path.join(root,'operations/indexnow/config.json'),'utf8'));
const workflow=fs.readFileSync(path.join(root,'.github/workflows/owner-manual-publish.yml'),'utf8');
test('VIP10 archive is included in bounded same-origin public canonical submissions',()=>{
 assert.equal(config.siteCode,'VIP10');
 assert.equal(config.origin,'https://growthguysvip10.ca');
 assert.ok(config.urlPaths.includes('/verification-archive/'));
 assert.equal(config.urlPaths.filter(p=>p==='/verification-archive/').length,1);
 const urls=payload(config).urlList;
 assert.ok(urls.includes(config.origin+'/verification-archive/'));
 assert.ok(urls.every(url=>new URL(url).origin===config.origin));
 assert.ok(urls.every(url=>!/^\/(?:api|evidence|owner-records)\//.test(new URL(url).pathname)));
 const archive=fs.readFileSync(path.join(root,'public/verification-archive/index.html'),'utf8');
 assert.match(archive,/<link\b[^>]*rel=["']canonical["'][^>]*>/i);
 assert.ok(archive.includes(config.origin+'/verification-archive/'));
});
test('owner IndexNow step follows full live validation and public record confirmation exactly once',()=>{
 const submission=workflow.indexOf('run: node scripts/submit-indexnow.mjs');
 assert.ok(submission>workflow.indexOf('run: node scripts/confirm-live-publication.mjs'));
 assert.ok(submission>workflow.indexOf('- name: Confirm public record'));
 assert.equal((workflow.match(/run: node scripts\/submit-indexnow\.mjs/g)||[]).length,1);
 assert.match(workflow,/GH_TOKEN: \$\{\{ github\.token \}\}/);
 assert.match(workflow,/inputs\.owner_confirmed == true/);
 assert.match(workflow,/historical_only|HISTORICAL_ONLY/);
});
test('original IndexNow receipt and durable state are retained after any publication outcome',()=>{
 assert.ok(workflow.includes('indexnow-submission-receipt.json'));
 assert.ok(workflow.includes('.indexnow-state/state.json'));
 assert.match(workflow,/- name: Upload site-specific publication receipt\s+if: always\(\)/);
 assert.ok(workflow.indexOf('indexnow-submission-receipt.json',workflow.indexOf('Upload site-specific publication receipt'))>0);
});
