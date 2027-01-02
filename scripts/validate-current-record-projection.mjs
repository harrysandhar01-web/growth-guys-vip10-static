import { existsSync, readFileSync } from "node:fs";
import {boundDateOnly, validateDateOnlyCurrent} from './date-only-current.mjs';
import { join as joinFile, resolve as resolveDir } from "node:path";
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { formatCurrentRecordDate } from './format-current-record-date.mjs';
const ownerDir = resolveDir(process.argv[2] ?? "public");
// Public output must not depend on shipping the private publication state.
// Bind the sanitized current record to its independently retained accepted archive.
const publicCurrent = JSON.parse(readFileSync(joinFile(ownerDir,"api/current-record.json"),"utf8"));
const confirmationFile = joinFile(ownerDir,'api/checkout-confirmation.json');
const confirmation = existsSync(confirmationFile) ? JSON.parse(readFileSync(confirmationFile,'utf8')) : null;
if (boundDateOnly(ownerDir,publicCurrent,confirmation)) {
  console.log(JSON.stringify(validateDateOnlyCurrent(ownerDir,confirmation)));
  process.exit(0);
}
const retainedRef = typeof publicCurrent.record_reference === "string" && /^(vip10|growth10)-(?:checkout|owner)-[0-9]+-[0-9]+$/.test(publicCurrent.record_reference) ? publicCurrent.record_reference : null;
const retainedArchive = retainedRef && joinFile(ownerDir,"owner-records",retainedRef,"record.json");
if (existsSync(joinFile(ownerDir,"owner-publication-state.json")) || retainedRef) {
  const j = f => JSON.parse(readFileSync(joinFile(ownerDir,f),"utf8"));
  const record=j("api/current-record.json");
  const alias=j(existsSync(joinFile(ownerDir,"api/current-record/index.html")) ? "api/current-record/index.html" : "api/current-record");
  const archived = retainedArchive && existsSync(retainedArchive) ? JSON.parse(readFileSync(retainedArchive,"utf8")) : null;
  if (!archived) throw Error("accepted_archive_record_missing");
  const dateFields = new Set(['verification_date','verification_date_precision']);
  if ([...dateFields].some(key => Object.hasOwn(record,key))) {
    const confirmation = j('api/checkout-confirmation.json');
    if (Object.keys(confirmation).sort().join(',') !== 'code,status,verification_date' ||
        confirmation.code !== record.code || confirmation.status !== 'Verified at Checkout' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(confirmation.verification_date || '') ||
        record.verification_date !== confirmation.verification_date || record.verification_date_precision !== 'date' ||
        alias.verification_date !== record.verification_date || alias.verification_date_precision !== 'date') {
      throw Error('current_checkout_confirmation_date_mismatch');
    }
    // Inspect every current homepage block/API alias independently. Presence of
    // the accepted date in an unrelated banner cannot hide a stale current claim.
    execFileSync(process.execPath, [fileURLToPath(new URL('./validate-public-verification-status.mjs', import.meta.url)), ownerDir], {encoding:'utf8'});
  }
  for (const key of Object.keys(record)) if (!dateFields.has(key) && JSON.stringify(record[key]) !== JSON.stringify(archived[key])) throw Error("accepted_archive_current_mismatch:"+key);
  const state=existsSync(joinFile(ownerDir,"owner-publication-state.json")) ? j("owner-publication-state.json") : {
    profile: {VIP10:"vip10",GROWTH10:"growth10"}[archived.code], latest: archived.record_reference, observedAt: archived.observed_at
  };
  const cfg={vip10:{code:"VIP10",route:"vip10"},growth10:{code:"GROWTH10",route:"growth10"}}[state.profile];
  if (!cfg || record.code!==cfg.code || state.latest!==record.record_reference || alias.record_reference!==state.latest) throw Error("owner_current_record_identity_mismatch");
  const feed=j("verification-feed.json");
  const has=state.profile==="vip10" ? feed.records.some(x=>x.recordReference===state.latest) : feed.items.some(x=>x.id===state.latest);
  if (!has) throw Error("owner_record_absent_from_public_feed");
  const displayDate=formatCurrentRecordDate(record);
  // Customer-facing current-record labels use the accepted observation's
  // calendar date while preserving the exact UTC timestamp in machine data.
  const publicationDate=displayDate;
  for (const file of ["index.html",cfg.route+"/index.html","verification-archive/index.html"]) {
    const html=readFileSync(joinFile(ownerDir,file),"utf8");
    // Public pages use the customer-facing current-record block; an internal
    // owner banner is not required and must not be the publication contract.
    if (!html.includes(record.product_name) || !html.includes(displayDate) || ((file === "index.html" || file === cfg.route+"/index.html") && !html.includes(publicationDate))) throw Error("current_public_projection_missing:"+file);
  }
  if (!existsSync(joinFile(ownerDir,"owner-records",state.latest,"index.html"))) throw Error("owner_record_archive_missing");
  if (!readFileSync(joinFile(ownerDir,"sitemap.xml"),"utf8").includes("/owner-records/"+state.latest+"/")) throw Error("owner_record_sitemap_missing");
  const recordTime=Date.parse(record.observed_at);
  const stateTime=Date.parse(state.observedAt);
  if (!Number.isFinite(recordTime) || !Number.isFinite(stateTime) || recordTime!==stateTime) throw Error("owner_time_not_consistent");
  console.log(JSON.stringify({ownerPublishedRecord:state.latest,profile:state.profile,status:"source_consistent"}));
  process.exit(0);
}
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
const publicDir=resolve(process.argv[2]??"public");
const r=JSON.parse(await readFile(join(publicDir,"api/current-record.json"),"utf8"));
const displayDate=formatCurrentRecordDate(r);
const pages=["index.html","vip10/index.html","growth-guys-discount-code/index.html","verification-archive/index.html","does-vip10-work/index.html","how-we-verify/index.html"];
for(const rel of pages){const html=await readFile(join(publicDir,rel),"utf8"); if(rel==="index.html"||rel==="vip10/index.html"){for(const value of [r.record_reference,r.observed_at,r.product_name,r.discount_amount,r.observed_total]){if(!html.includes(value)) throw new Error(`${rel}: missing authoritative current record field ${value}`);} if(!html.includes(r.evidence_url)) throw new Error(`${rel}: missing authoritative evidence link ${r.evidence_url}`);} else {for(const value of [r.record_reference,r.observed_at]) if(!html.includes(value)) throw new Error(`${rel}: missing ${value}`);}}
const archive=await readFile(join(publicDir,"verification-archive/index.html"),"utf8"); for(const value of [r.product_name,r.cart_subtotal,r.discount_amount,r.evidence_url]) if(!archive.includes(value)) throw new Error(`archive: missing ${value}`);
const feed=JSON.parse(await readFile(join(publicDir,"verification-feed.json"),"utf8")); if(!feed.records.some(x=>x.recordReference===r.record_reference)) throw new Error("current_record_missing_from_feed");

const currentBlockPattern = /<section\b[^>]*(?:current-record-refresh|current-verification-banner|verification-record-summary|current-verification-summary-title)[^>]*>[\s\S]*?<\/section>/gi;
for (const relative of pages) {
  const html = (await readFile(join(publicDir, relative), "utf8")).replace(/\s+/g, " ");
  for (const block of html.match(currentBlockPattern) ?? []) {
    if (/\bCurrent\b|\bLatest\b/i.test(block) && !block.includes(displayDate)) {
      throw new Error(`${relative}: stale dated current projection`);
    }
  }
}

console.log(JSON.stringify({pagesChecked:pages.length,record:r.record_reference,product:r.product_name,total:r.observed_total}));
