import { readManualCheckout } from './read-manual-checkout.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const { GITHUB_ACTOR, GITHUB_REF, GITHUB_REPOSITORY, CHECKOUT_CODE: code,
  SCREENSHOT: file, GITHUB_OUTPUT, GITHUB_ENV, RECEIVED_AT } = process.env;
assert.equal(GITHUB_ACTOR, 'harrysandhar01-web');
assert.equal(GITHUB_REF, 'refs/heads/main');
assert.equal(GITHUB_REPOSITORY, GITHUB_ACTOR + '/growth-guys-' + code.toLowerCase() + '-static');
const current = JSON.parse(fs.readFileSync('public/api/current-record.json'));
assert.equal(current.code, code);
assert(/^(operations\/manual-checkout|public\/evidence)\/[\w-]+\/[\w-]+\.(png|jpe?g|webp)$/i.test(file));
assert(fs.lstatSync(file).isFile() && fs.realpathSync(file) === path.resolve(file));
assert(fs.statSync(file).size <= 10485760);
const digest = name => createHash('sha256').update(fs.readFileSync(name)).digest('hex');
const sha = digest(file);
// Owner workflow dispatch explicitly attests the visible result. OCR cannot
// reliably interpret mobile layouts, translated labels or wrapped totals.
assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
assert.equal(process.env.OWNER_SCREENSHOT_REVIEW, 'true');
assert(['GROWTH10', 'VIP10'].includes(code));
const format = execFileSync('identify', ['-quiet', '-format', '%m', file], {
  encoding: 'utf8', timeout: 15000
});
assert(['JPEG', 'PNG', 'WEBP'].includes(format), 'Expected one JPEG, PNG or WebP image');
const replay = sha === current.evidence_sha256;
const zone = 'America/Toronto';
let date;
if (replay) {
  assert.equal(digest('public' + current.evidence_url), sha);
  date = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone
  }).format(new Date(current.observed_at));
} else {
  // An undated submission cannot establish when a historical checkout happened.
  assert(file.startsWith('operations/manual-checkout/'), 'Unbound public evidence cannot be redated');
  for (const entry of fs.readdirSync('public/owner-records')) {
    const record = 'public/owner-records/' + entry + '/record.json';
    if (!fs.existsSync(record)) continue;
    const old = JSON.parse(fs.readFileSync(record));
    assert(old.evidence_sha256 !== sha, 'Archived evidence cannot refresh verification');
  }
  const packagePath = path.join(path.dirname(file), 'observation.json');
  const candidate = readManualCheckout(packagePath, code, current);
  assert.equal(candidate.original_screenshot.sha256, sha, 'Screenshot differs from observation');
  date = candidate.verification_date;
  fs.appendFileSync(GITHUB_ENV, 'EVIDENCE_PACKAGE=' + packagePath + '\n');
}
if (process.env.EXPECTED_DATE) assert.equal(date, process.env.EXPECTED_DATE, 'Toronto date mismatch');
const receipt = {code, sha, date, replay, received:RECEIVED_AT, source:process.env.GITHUB_SHA,
  run:process.env.GITHUB_RUN_ID, imageCount:1, review:'owner_dispatch', status:'accepted'};
fs.writeFileSync('manual-acceptance.json', JSON.stringify(receipt,null,2));
console.log(receipt);
fs.appendFileSync(GITHUB_OUTPUT, 'replay='+replay+'\n');
fs.appendFileSync(GITHUB_ENV, 'VERIFICATION_DATE='+date+'\nDATE_CONVENTION='+zone+'\n');
