import fs from "node:fs";
import path from "node:path";
import { updateRssRecord, updateSitemapRecord } from "./current-record-xml.mjs";
import { publishCartObservation } from "./publish-cart-observation.mjs";
import { assertCorrectionPreservesObservation, correctionEventKey, immutableObservationSnapshot } from "./correction-integrity.mjs";

const configs = {
  vip10: { code: "VIP10", domain: "growthguysvip10.ca", route: "vip10" },
  growth10: { code: "GROWTH10", domain: "growthguysgrowth10.ca", route: "growth10" }
};
const profile = process.env.SITE_PROFILE;
const cfg = configs[profile];
if (!cfg) throw new Error("unknown_profile");
if (process.env.GITHUB_ACTOR !== "harrysandhar01-web" || process.env.OWNER_CONFIRMED !== "true") {
  throw new Error("authenticated_owner_confirmation_required");
}
const mode = process.env.PUBLICATION_MODE;
if (!["new","correction","republish"].includes(mode)) throw new Error("invalid_publication_mode");
const scope = (process.env.OBSERVATION_SCOPE || "").trim();
const historicalOnly = mode === "new" && scope === "cart-only";
if (!["cart-only","checkout-payment-screen"].includes(scope)) throw new Error("invalid_observation_scope");
const checkout = scope === "checkout-payment-screen";
if (mode === "republish" && !checkout) throw new Error("republish_requires_checkout_record");
const reason = (process.env.OWNER_REASON || "").trim();
if (!reason || reason.length > 700) throw new Error("owner_reason_required");
if (historicalOnly) {
  publishCartObservation(profile, cfg);
  process.exit(0);
}
if (mode === "new") {
  if (!/^operations\/manual-checkout\/[A-Za-z0-9_-]+\/observation\.json$/.test(process.env.EVIDENCE_PACKAGE || "")) throw new Error("manual_checkout_evidence_required");
  await import("./owner-checkout-publish.mjs");
  process.exit(0);
}
const retained = mode === "new" ? null : new Date(JSON.parse(fs.readFileSync("public/api/current-record.json")).observed_at);
const eastern = String(process.env.OBSERVED_EASTERN || (retained && new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Toronto", dateStyle: "short", timeStyle: "short"
}).format(retained)) || "").trim();
const parts = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})$/.exec(eastern);
if (!parts) throw new Error("enter_observed_eastern_as_YYYY-MM-DD_HH:MM");
const [year,month,day,hour,minute] = parts.slice(1).map(Number);
if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) throw new Error("invalid_date_time");
const fmt = new Intl.DateTimeFormat("en-US",{ timeZone:"America/Toronto", year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23" });
const candidates = [4,5].map(offset=>new Date(Date.UTC(year,month-1,day,hour+offset,minute))).filter(d=>{
  const o = Object.fromEntries(fmt.formatToParts(d).map(x=>[x.type,x.value]));
  return +o.year===year && +o.month===month && +o.day===day && +o.hour===hour && +o.minute===minute;
});
if (retained && candidates.length === 2) candidates.splice(0, 2, retained);
if (candidates.length!==1) throw new Error("Eastern_time_ambiguous_or_invalid_choose_an_unambiguous_time");
const exactIso = String(process.env.OBSERVED_ISO || "").trim();
const exactDate = exactIso ? new Date(exactIso) : candidates[0];
if (exactIso && (!Number.isFinite(exactDate.getTime()) || exactDate.toISOString() !== exactIso)) throw new Error("observed_iso_must_be_exact_iso8601");
let observedAt = exactDate.toISOString();
const suppliedPrecision = (process.env.TIMESTAMP_PRECISION || "").trim();
const inferredPrecision = suppliedPrecision || (exactIso ? (/(?:\.\d{1,3})Z$/.test(exactIso) ? "millisecond" : /:\d{2}Z$/.test(exactIso) ? "second" : "minute") : "minute");
const torontoDate = value => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
const sameDayOwnerEvidence = process.env.GITHUB_ACTOR === "harrysandhar01-web" && process.env.OWNER_CONFIRMED === "true" && torontoDate(exactDate) === torontoDate(new Date());
if (exactDate.getTime()>Date.now()+300000 && !sameDayOwnerEvidence) throw new Error("future_evidence_time_not_allowed");
const pub = path.resolve("public");
const p=(f)=>path.join(pub,f);
const read=(f)=>fs.readFileSync(p(f),"utf8");
const readJson=(f)=>JSON.parse(read(f));
const write=(f,s)=>{fs.mkdirSync(path.dirname(p(f)),{recursive:true});fs.writeFileSync(p(f),s)};
const writeJson=(f,v)=>write(f,JSON.stringify(v,null,2)+"\n");
const prev=readJson("api/current-record.json");
if (prev.code!==cfg.code) throw new Error("record_site_identity_mismatch");
if (!prev.record_reference || !prev.observed_at) throw new Error("previous_record_incomplete");
if (mode === "republish") {
  if (prev.observation_type !== "checkout" || prev.status !== "Verified at checkout") throw new Error("republish_requires_retained_checkout_record");
  if (Math.floor(new Date(prev.observed_at).getTime()/60000) !== Math.floor(candidates[0].getTime()/60000) || (exactIso && exactIso !== prev.observed_at)) throw new Error("republish_observation_must_match_accepted_record");
  for (const [input, field] of Object.entries({PRODUCT_NAME:"product_name",CART_SUBTOTAL:"subtotal_cad",DISCOUNT_AMOUNT:"discount_cad",DISPLAYED_TOTAL:"total_cad",DISPLAYED_SHIPPING:"shipping_cad",PAYMENT_METHOD:"payment_method",PAYMENT_ADJUSTMENT:"currency_fee_discount_cad",BITCOIN_ADJUSTMENT:"bitcoin_adjustment_cad",QUANTITY:"quantity",EVIDENCE_URL:"evidence_url",PRODUCT_URL:"product_url"})) {
    if (process.env[input] && String(prev[field] ?? "") !== process.env[input].trim()) throw new Error("republish_values_must_match_accepted_record:" + field);
  }
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT,"record_reference="+prev.record_reference+"\nprevious_record_reference="+prev.record_reference+"\nreused=true\n");
  console.log("OWNER_EXISTING_PUBLICATION_REUSED " + prev.record_reference);
  process.exit(0); // Workflow repairs derived projections; never replace original timestamps/hash.
}
if (mode==="new" && candidates[0].getTime()<new Date(prev.observed_at).getTime()) throw new Error("new_record_cannot_precede_existing_record");

const oldRef=prev.record_reference;
let expectedEvent = null;
if (mode === "correction") {
  expectedEvent = correctionEventKey(prev);
  const suppliedEvent = (process.env.CORRECTION_EVENT_KEY || "").trim();
  if (suppliedEvent && suppliedEvent !== expectedEvent) throw new Error("correction_event_identity_mismatch");
  const priorObserved = new Date(prev.observed_at);
  if (!Number.isFinite(priorObserved.getTime()) || Math.floor(priorObserved.getTime()/60000) !== Math.floor(candidates[0].getTime()/60000)) throw new Error("correction_observation_must_match_accepted_record");
  observedAt = prev.observed_at;
}
const toCents=(value,label)=>{
  if (!/^\d+(?:\.\d{1,2})?$/.test(value??"")) throw new Error(label+"_must_be_CAD_number");
  const cents=Math.round(Number(value)*100);
  if (!Number.isSafeInteger(cents)) throw new Error(label+"_too_large");
  return cents;
};
const existingProduct=prev.product_name || prev.product || "";
const existingSubtotal=prev.cart_subtotal || prev.subtotal_cad || "";
const existingDiscount=prev.discount_amount || prev.discount_cad || "";
const existingTotal=prev.observed_total || prev.total_cad || "";
const product=(process.env.PRODUCT_NAME || (mode==="correction"?existingProduct:"")).trim();
if (!product || product.length>250) throw new Error("product_required");
const subtotal=toCents(process.env.CART_SUBTOTAL || (mode==="correction"?existingSubtotal:""),"subtotal");
const discount=toCents(process.env.DISCOUNT_AMOUNT || (mode==="correction"?existingDiscount:""),"discount");
const total=toCents(process.env.DISPLAYED_TOTAL || (mode==="correction"?existingTotal:""),"total");
const optionalCents=(value,label,prior)=>value ? toCents(value,label) : (mode==="correction" && prior!=null && prior!=="" ? toCents(String(prior),label) : null);
const bitcoin=optionalCents((process.env.BITCOIN_ADJUSTMENT || "").trim(),"bitcoin_adjustment",prev.bitcoin_adjustment_cad);
const shipping=optionalCents((process.env.DISPLAYED_SHIPPING || "").trim(),"displayed_shipping",prev.shipping_cad);
const paymentAdjustment=optionalCents((process.env.PAYMENT_ADJUSTMENT || "").trim(),"payment_adjustment",prev.currency_fee_discount_cad);
if (subtotal<=0 || discount<=0 || discount>subtotal) throw new Error("positive_discount_within_subtotal_required");
if (mode === "correction" && process.env.EVIDENCE_URL && process.env.EVIDENCE_URL.trim() !== prev.evidence_url) throw new Error("correction_evidence_must_match_original");
if ([bitcoin,shipping,paymentAdjustment].some(value=>value!==null && value<0) || total<0) throw new Error("invalid_total_components");
if ([bitcoin,shipping,paymentAdjustment].every(value=>value!==null)) {
  const reconciledTotal = subtotal-discount+shipping-bitcoin-paymentAdjustment;
  if (reconciledTotal!==total) throw new Error("checkout_total_components_do_not_reconcile");
}
const timestampUncertainty=(process.env.TIMESTAMP_UNCERTAINTY || "").trim();
const timestampPrecision=(process.env.TIMESTAMP_PRECISION || "").trim();
const evidence=(process.env.EVIDENCE_URL || (mode==="correction"?prev.evidence_url:"") || "").trim();
if (!evidence) throw new Error("evidence_link_required");
const allowRelative=/^\/(?:evidence|manus-storage|verification-archive|observations|owner-records)\/[a-zA-Z0-9_./-]+\/?$/;
const allowPublic=new RegExp("^https://"+cfg.domain.replaceAll(".","\\.")+"/(?:evidence|manus-storage|verification-archive|observations|owner-records)/[a-zA-Z0-9_./-]+/?$");
if (!allowRelative.test(evidence) && !allowPublic.test(evidence)) throw new Error("evidence_must_be_existing_site_record_or_screenshot_link");
const rel=evidence.startsWith("/") ? evidence : new URL(evidence).pathname;
if (!fs.existsSync(p(rel.slice(1)))) throw new Error("evidence_does_not_exist_in_site_files");
const id=mode === "republish" ? prev.record_reference : profile+"-owner-"+observedAt.replace(/[-:TZ.]/g,"").slice(0,14)+"-"+(process.env.GITHUB_RUN_ID || "manual");
if (mode !== "republish" && fs.existsSync(p("owner-records/"+id+"/index.html"))) throw new Error("duplicate_owner_publication");
const dollars=n=>(n/100).toFixed(2);
const escapeHtml=v=>String(v).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
const dateLabel = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Toronto",month:"long",day:"numeric",year:"numeric"}).format(candidates[0]);
const timeLabel = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Toronto",year:"numeric",month:"long",day:"numeric",hour:"numeric",minute:"2-digit",timeZoneName:"short"}).format(candidates[0]);
const url="/owner-records/"+id+"/";
const record={
  version:prev.version || "1.1", currency:"CAD", observation_type:checkout?"checkout":"cart", published_at:new Date().toISOString(),
  code:cfg.code, record_reference:id,record_url:url,
  observed_at:observedAt, observed_timezone:"America/Toronto", status:checkout?"Verified at checkout":"Verified cart-only observation",
  product_name:product,product,
  cart_subtotal:dollars(subtotal), subtotal_cad:dollars(subtotal),
  discount_amount:dollars(discount),discount_cad:dollars(discount),
  observed_total:dollars(total),total_cad:dollars(total),
  evidence_url:evidence,
  source_record_reference:oldRef,
  method:checkout?"Verified at checkout":"Verified cart-only evidence",
  payment_method_selected:checkout,
  payment_method: checkout ? ((process.env.PAYMENT_METHOD || "").trim() || null) : null,
  ...(shipping!==null ? {shipping_cad:dollars(shipping)} : {}),
  ...(paymentAdjustment!==null ? {currency_fee_discount_cad:dollars(paymentAdjustment)} : {}),
  ...(checkout && (process.env.PAYMENT_ADJUSTMENT_LABEL || "").trim() ? {payment_adjustment_label:(process.env.PAYMENT_ADJUSTMENT_LABEL || "").trim()} : {}),
  ...(bitcoin!==null ? {bitcoin_adjustment_cad:dollars(bitcoin)} : {}),
  ...(process.env.QUANTITY ? {quantity:Number(process.env.QUANTITY)} : {}),
  scope:checkout?"Checkout/payment screen observation stopped before payment. No personal, contact, identity, address or payment details were entered, and no order or payment was submitted.":"Documented pre-payment cart observation; no checkout, identity, address, payment details, order submission or purchase was used."
};
if (timestampPrecision) record.timestamp_precision=timestampPrecision;
if (timestampUncertainty) record.timestamp_uncertainty=timestampUncertainty;
// Never inherit product metadata from the previous record. These fields are
// published only when explicitly supplied for this exact cart event.
const explicitProductUrl=(process.env.PRODUCT_URL || "").trim();
if (explicitProductUrl) record.product_url=explicitProductUrl; else delete record.product_url;
const explicitLineItems=(process.env.LINE_ITEMS_JSON || "").trim();
if (explicitLineItems) {
  try { record.line_items=JSON.parse(explicitLineItems); }
  catch { throw new Error("line_items_json_must_be_valid_json"); }
} else delete record.line_items;
const now=new Date().toISOString();
if (mode === "correction") {
  if (Object.hasOwn(prev, "timestamp_precision")) record.timestamp_precision = prev.timestamp_precision;
} else if (inferredPrecision) record.timestamp_precision = inferredPrecision;
if (mode === "correction") {
  // Keep the event and its original evidence. The owner can correct transcription errors.
  const corrected = { ...prev, product_name: product, product, cart_subtotal: dollars(subtotal),
    subtotal_cad: dollars(subtotal), discount_amount: dollars(discount), discount_cad: dollars(discount),
    observed_total: dollars(total), total_cad: dollars(total) };
  if (shipping !== null) corrected.shipping_cad = dollars(shipping);
  const pinned = immutableObservationSnapshot(corrected);
  for (const [key, value] of Object.entries(pinned)) record[key] = value;
  assertCorrectionPreservesObservation(corrected, record);
}
const audit={schemaVersion:1,profile,code:cfg.code,mode,observationScope:scope,recordReference:id,sourceRecordReference:oldRef,correctionEventId:expectedEvent,previousObservedAt:prev.observed_at,observedAt,owner:"harrysandhar01-web",reason,originalEvidence:evidence,bitcoinAdjustmentCad:bitcoin===null?null:dollars(bitcoin),timestampUncertainty:timestampUncertainty||null,timestampPrecision:record.timestamp_precision||null,publishedByRun:process.env.GITHUB_RUN_ID||null,submittedAt:now};
const bannerKind = checkout ? "checkout result" : "cart observation";
  const observedLabel = checkout ? "Checkout observed" : "Cart observed";
  const paymentLabel = checkout ? ((process.env.PAYMENT_ADJUSTMENT_LABEL || "Payment-method discount").replace(/ discount$/i, "")) : "";
  const adjustmentText = checkout && paymentAdjustment ? " · CAD "+dollars(paymentAdjustment)+" "+escapeHtml(paymentLabel)+" discount" : "";
  const scopeText = checkout ? "Checkout/payment screen observed before payment; no personal, contact, identity, address or payment details were entered, and no order or payment was submitted." : "Documented pre-payment cart observation; no checkout, identity, address, payment details, order submission or purchase was used.";
  const badge = "<!-- OWNER_RECORD_START --><section aria-label=\"Current verified "+bannerKind+"\" data-owner-current-record=\""+id+"\" style=\"margin:12px auto;padding:16px;max-width:1200px;background:#f0f8ed;color:#16391c;border:3px solid #248044;font:16px/1.5 Arial,sans-serif;position:relative;z-index:10\"><strong>Latest verified "+escapeHtml(cfg.code)+" "+bannerKind+" — "+escapeHtml(dateLabel)+"</strong><p style=\"margin:5px 0\">"+observedLabel+" "+escapeHtml(timeLabel)+" · "+escapeHtml(product)+" · CAD "+dollars(subtotal)+" subtotal · CAD "+dollars(discount)+" code discount"+adjustmentText+" · CAD "+dollars(total)+" displayed total.</p><p style=\"margin:5px 0\">"+scopeText+" <a href=\""+url+"\">View record and evidence</a>.</p></section><!-- OWNER_RECORD_END -->";
const optionalAmount = (label, value) => value === null ? "" : "<p><strong>"+label+":</strong> CAD "+dollars(value)+"</p>";
const summary = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>"+cfg.code+" verified record — "+dateLabel+"</title><link rel=\"canonical\" href=\"https://"+cfg.domain+url+"\"></head><body style=\"font:18px/1.6 Arial,sans-serif;max-width:820px;margin:auto;padding:20px\"><p><a href=\"/\">Home</a></p><h1>"+cfg.code+" documented "+(checkout?"checkout record":"cart-only record")+"</h1><p><strong>Observed:</strong> "+escapeHtml(timeLabel)+"</p><p><strong>Product:</strong> "+escapeHtml(product)+"</p><p><strong>Subtotal:</strong> CAD "+dollars(subtotal)+"</p><p><strong>Code discount:</strong> CAD "+dollars(discount)+"</p>"+optionalAmount("Shipping", shipping)+optionalAmount("Separate payment-method discount", paymentAdjustment)+"<p><strong>Displayed total:</strong> CAD "+dollars(total)+"</p><p><strong>Source evidence:</strong> <a href=\""+escapeHtml(evidence)+"\">View evidence</a></p><p><strong>Record type:</strong> "+(checkout?"Verified at checkout":"Verified cart-only observation")+"</p><p>This reports a genuine pre-payment checkout observation. The timestamp is retained from the original evidence receipt. No personal, contact, identity, address or payment details were entered, and no order or payment was submitted.</p></body></html>";
// Stage every file in memory first; invalid input must cause no partial writes.
const out=new Map();
const put=(f,v)=>out.set(f,typeof v==="string"?v:JSON.stringify(v,null,2)+"\n");
put("owner-records/"+id+"/index.html",summary);
put("owner-records/"+id+"/record.json",record);
put("owner-records/"+id+"/audit.json",audit);
put("api/current-record.json",record);
put("api/current-record",record);
put("owner-records/current.json",record);
try {
const feed=readJson("verification-feed.json");
if (profile==="vip10"){
  if(!Array.isArray(feed.records)) throw Error("vip10_feed_schema_changed");
  if (mode !== "republish") feed.records.push({recordReference:id,recordUrl:url,checkedAt:observedAt,status:"accepted",recordType:checkout?"Verified at checkout":(mode==="correction"?"Verified cart-only correction":"Documented cart-only result"),productName:product,currency:"CAD",code:cfg.code,discountAmount:dollars(discount),bitcoinAdjustment:dollars(bitcoin),cartSubtotal:dollars(subtotal),displayedTotal:dollars(total),evidenceUrl:evidence});
}else{
  if(!Array.isArray(feed.items)) throw Error("growth10_feed_schema_changed");
  feed.items.unshift({id,url:"https://"+cfg.domain+url,title:cfg.code+" verified checkout record",date_published:observedAt,date_modified:now,content_text:product+": "+cfg.code+" reduced a CAD "+dollars(subtotal)+" cart by CAD "+dollars(discount)+" to CAD "+dollars(total)+". No purchase was made.",attachments:[{url:evidence.startsWith("/")?"https://"+cfg.domain+evidence:evidence,title:"Documented original evidence"}]});
}
put("verification-feed.json",feed);
put("api/verification-feed.json",feed);
const xml=read("feed.xml");
if(!xml.includes("<channel>")) throw Error("unsupported_rss_format");
const description=escapeHtml(cfg.code+" "+product+" observed "+timeLabel+"; subtotal CAD "+dollars(subtotal)+", discount CAD "+dollars(discount)+", total CAD "+dollars(total)+".");
const item="<item><guid>https://"+cfg.domain+url+"</guid><title>"+escapeHtml(cfg.code+" verified checkout record")+"</title><link>https://"+cfg.domain+url+"</link><pubDate>"+candidates[0].toUTCString()+"</pubDate><description>"+description+"</description></item>";
put("feed.xml",updateRssRecord(xml, "https://"+cfg.domain+url, item).replace(/<lastBuildDate>[^<]*<\/lastBuildDate>/,"<lastBuildDate>"+new Date().toUTCString()+"</lastBuildDate>"));
for(const file of ["index.html",cfg.route+"/index.html","growth-guys-discount-code/index.html","does-vip10-work/index.html","verification-archive/index.html","verification-history/index.html","how-we-verify/index.html"]){
if(!fs.existsSync(p(file))) continue;
let html=read(file);
if(!/<body(?:\s[^>]*)?>/i.test(html)) throw Error("missing_body_in_"+file);
html=html.replace(/<!-- OWNER_RECORD_START -->[\s\S]*?<!-- OWNER_RECORD_END -->/g,"");
const primaryPage = file === "index.html" || file === cfg.route + "/index.html";
const hasPrimaryProjection = primaryPage && /<section\b[^>]*\bclass="[^"]*\bcurrent-record-refresh\b[^"]*"/i.test(html);
if (!hasPrimaryProjection) html=html.replace(/(<body(?:\s[^>]*)?>)/i,(_match,opening)=>opening+badge);
if(primaryPage){
  html=html.replace(/<strong>Latest verified checkout record — [^<]+<\/strong>/i,"<strong>Latest verified checkout record — "+dateLabel+"</strong>");
  html=html.replace(/(<meta name="verification:date" content=")[^"]*(")/i,"$1"+escapeHtml(timeLabel)+"$2");
  html=html.replace(/(<meta name="verification:record-reference" content=")[^"]*(")/i,"$1"+id+"$2");
}
put(file,html);
}
const sitemap=read("sitemap.xml");
if(!sitemap.includes("</urlset>")) throw Error("sitemap_missing_urlset");
const updatedSitemap = updateSitemapRecord(sitemap, "https://"+cfg.domain+url, "<url><loc>https://"+cfg.domain+url+"</loc><lastmod>"+now.slice(0,10)+"</lastmod></url>");
put("sitemap.xml", updatedSitemap);
const routeMap=readJson("static-route-map.json");
routeMap[url]=" /owner-records/"+id+"/index.html";
routeMap[url]=routeMap[url].trim();
put("static-route-map.json",routeMap);
const manifest=readJson("deployment-manifest.json");
if (!Number.isInteger(manifest.canonicalSnapshot?.publicRouteCount)) throw Error("unexpected_route_count_metadata");
const sitemapCount = (updatedSitemap.match(/<loc>/g) || []).length;
manifest.canonicalSnapshot.publicRouteCount = sitemapCount;
manifest.canonicalSnapshot.sitemapUrlCount = sitemapCount;
manifest.eventKey=id;
manifest.recordPublishedAt=now;
manifest.generatedAt=now;
manifest.ownerControlled=true;
put("deployment-manifest.json",manifest);
put("owner-publication-state.json",{latest:id,profile,code:cfg.code,observedAt,submittedAt:now,mode,previousReference:oldRef});
} catch (error) {
  console.error("DOWNSTREAM_REPAIR_REQUIRED public_projection "+(error instanceof Error ? error.message : String(error)));
  throw error; // Required projections cannot be green or partially written when missing.
}
for(const [file,content] of out) write(file,content);
if(process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT,"record_reference="+id+"\nprevious_record_reference="+oldRef+"\n");
console.log("OWNER_PUBLICATION_STAGED "+JSON.stringify({id,profile,mode,historicalOnly,files:out.size,dateLabel}));
