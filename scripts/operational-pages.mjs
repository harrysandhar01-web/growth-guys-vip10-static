import fs from 'node:fs';
import path from 'node:path';

// The source snapshots remain private. Do not ship their stale dashboard or hydration data.
export function operationalPages(root, confirmation, verify = false) {
  const current = JSON.parse(fs.readFileSync(path.join(root, 'api/current-record.json')));
  const date = confirmation?.verification_date ?? current.observed_at.slice(0,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\/owner-records\/vip10-[a-z0-9-]+\/$/.test(current.record_url))
    throw Error('invalid_operational_record');
  const display = new Date(date+'T00:00:00Z').toLocaleDateString('en-US',{timeZone:'UTC',dateStyle:'long'});
  for (const [route,title] of [['evidence-system-status','VIP10 evidence status'],['verification-ledger','VIP10 verification records']]) {
    const file = path.join(root,route,'index.html');
    const html = `<!doctype html>
<html lang="en-CA"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><meta property="og:url" content="https://growthguysvip10.ca/${route}/">
<meta name="description" content="Current VIP10 checkout status and links to dated records.">
<link rel="canonical" href="https://growthguysvip10.ca/${route}/">
<style>body{font:1.12rem/1.6 system-ui;color:#172d38;max-width:42rem;margin:7vh auto;padding:1rem}a{color:#095e60}h1{line-height:1.2}section{background:#eff8f5;padding:1.3rem;border-left:4px solid #14706a}</style></head>
<body><nav><a href="/">Growth Guys VIP10</a></nav><main><h1>${title}</h1>
<section><strong>VIP10: Verified at Checkout</strong><br>Last verified: ${display}</section>
<p>Prices, discounts and screenshots belong to the <a href="${current.record_url}">original checkout record</a>. A later code check does not change that record.</p>
<p><a href="/verification-archive/">Browse dated records</a> · <a href="/api/verification-history.json">Download verification history</a></p>
</main></body></html>\n`;
    if (verify) {
      if (fs.readFileSync(file,'utf8') !== html) throw Error('operational_page_mismatch:'+route);
    } else fs.writeFileSync(file,html);
  }
}
