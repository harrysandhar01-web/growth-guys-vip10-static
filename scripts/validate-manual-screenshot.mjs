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
const text = execFileSync('tesseract', [file, 'stdout', '--psm', '6'], {encoding:'utf8',timeout:30000});
const applied = text.split('\n').some(line => {
  const words = line.toUpperCase().split(/[^A-Z0-9]+/);
  return words.includes(code) && !/invalid|failed|expired|not applied|another|rejected/i.test(line)
    && (/coupon|discount|promo/i.test(line) && /[-−–]\s*\$?\s*\d*[1-9]/.test(line)
      || /successfully applied|applied successfully|already applied/i.test(line));
});
assert(applied && /checkout|payment|delivery|order summary/i.test(text), 'Successful checkout code must be legible');
const replay = sha === current.evidence_sha256;
const zone = code === 'VIP10' ? 'America/Vancouver' : 'UTC';
let date;
if (replay) {
  assert.equal(digest('public' + current.evidence_url), sha);
  date = current.verification_date || new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone === 'UTC' ? zone : 'Etc/GMT+7'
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
  date = file.split('/')[2].slice(0,10);
  const last = current.verification_date || current.public_verification_date || current.observed_at?.slice(0,10);
  assert(!last || date >= last, 'Older evidence cannot replace the current checkout');
  assert(/^\d{4}-\d{2}-\d{2}$/.test(date), 'Use the checkout date as the private folder name (YYYY-MM-DD)');
}
const receipt = {code, sha, date, replay, received:RECEIVED_AT, source:process.env.GITHUB_SHA,
  run:process.env.GITHUB_RUN_ID, imageCount:1, status:'accepted'};
fs.writeFileSync('manual-acceptance.json', JSON.stringify(receipt,null,2));
console.log(receipt);
fs.appendFileSync(GITHUB_OUTPUT, 'replay='+replay+'\n');
fs.appendFileSync(GITHUB_ENV, 'VERIFICATION_DATE='+date+'\nDATE_CONVENTION='+zone+'\n');
