// Apply only to the disposable Pages tree. Keep accepted records and feeds intact.
import fs from 'node:fs';
import path from 'node:path';

export function linkPublishedPages(root) {
  const file = rel => path.join(root, rel);
  const origin = 'https://growthguysvip10.ca';
  if (!fs.existsSync(file('sitemap.xml'))) return;
  const sitemap = fs.readFileSync(file('sitemap.xml'), 'utf8');
  const routes = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map(m => m[1]).filter(url => url.startsWith(origin + '/')).map(url => url.slice(origin.length)));
  const exists = route => /^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/$/i.test(route)
    && fs.existsSync(file(route + 'index.html'));
  function edit(route, transform) {
    if (!exists(route)) return;
    const target = file(route + 'index.html');
    const html = fs.readFileSync(target, 'utf8');
    const updated = transform(html);
    if (updated !== html) fs.writeFileSync(target, updated);
  }

  // These static exports reference a Manus-only manifest absent from Pages.
  if (!fs.existsSync(file('__manus/pwa/manifest.webmanifest'))) {
    for (const route of routes) {
      if (!/^\/(guides|editorials)\//.test(route)) continue;
      edit(route, html => html.replace(/<link\b[^>]*>/gi, tag =>
        tag.includes('rel="manifest"') && tag.includes('href="/__manus/pwa/manifest.webmanifest"') ? '' : tag));
    }
  }

  // Resolve legacy redirects directly. Operational pages keep their sitemap policy.
  const aliases = {
    "/research/recordal-studies-and-trials/": "/research/observational-studies-and-trials/"
  };
  const operational = new Set(["/verification-ledger/", "/evidence-system-status/"]);
  for (const hub of ['/guides/', '/editorials/', '/library/']) {
    edit(hub, html => html.replace(/<a\b[^>]*>/gi, tag =>
      tag.replace(/(\shref=")(\/[a-z0-9_/-]+)"/i, (attr, prefix, href) => {
        const dir = href.endsWith('/') ? href : href + '/';
        const target = aliases[dir] || dir;
        return (routes.has(target) || operational.has(target)) && exists(target)
          ? prefix + target + '"' : attr;
      })));
  }
  edit('/library/', html => html.includes('id="more-reading"') ? html : html.replace('</main>',
    '<section id="more-reading"><h2>Methods and study design</h2><p><a href="/verification-protocol/">How VIP10 checks are documented</a> · <a href="/research/observational-studies-and-trials/">Observational studies and trials</a></p></section></main>'));
  // Resolve legacy calendar entries by exact feed identity, never by date.
  edit('/verification-archive/', html => {
    const feed = file('api/verification-feed.json');
    if (!fs.existsSync(feed) || html.includes('id="legacy-checks"')) return html;
    const { records } = JSON.parse(fs.readFileSync(feed, 'utf8'));
    const summaries = [];
    for (const row of records || []) {
      const { code, recordReference: ref, evidenceUrl: url, recordUrl, checkedAt } = row;
      if ((code !== undefined && code !== 'VIP10') || !html.includes('href="' + url + '"') || exists(url)) continue;
      let target;
      if (recordUrl === '/verification-archive/' + ref + '/' && /^vip10-observed-\d{8}-\d{6}$/.test(ref) && url === '/evidence/' + ref + '/' &&
          /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(checkedAt)) {
        target = '#' + ref;
        summaries.push('<li id="' + ref + '" style="scroll-margin-top:6rem">VIP10 · <time>' +
          checkedAt + '</time> · ' + ref + '</li>');
      } else if (/^\/records\/2026-10-2[79]\/$/.test(url) && recordUrl === '/owner-records/' + ref + '/' &&
                 routes.has(recordUrl) && exists(recordUrl)) {
        target = recordUrl;
      } else continue;
      html = html.replaceAll('href="' + url + '" target="_blank" rel="noopener noreferrer"',
        'href="' + target + '"');
    }
    if (!summaries.length) return html;
    const section = '<section id="legacy-checks" style="margin:1rem auto;max-width:68rem;padding:1rem;overflow-wrap:anywhere">' +
      '<h2>Historical VIP10 checks</h2><p>The original evidence links are unavailable. Times and references come from the ' +
      '<a href="/api/verification-feed.json">public verification feed</a>.</p><ul>' + summaries.join('') + '</ul></section>';
    return html.replace('<section class="live-history"', section + '<section class="live-history"');
  });

  const rows = [];
  for (const route of routes) {
    const match = route.match(/^\/(?:owner-records|verification-archive)\/vip10-(?:owner|observed|confirmation|checkout)(?:-date)?-(\d{4})(\d{2})(\d{2})[a-z0-9-]*\/$/);
    if (!match || !exists(route)) continue;
    const date = match.slice(1).join('-');
    rows.push({date, route});
    // Two legacy links point to absent source pages. A same-day observation
    // can be a different transaction. Offer only this record's own public JSON.
    if (['2026-10-27', '2026-10-29'].includes(date) && route.startsWith('/owner-records/')
        && !exists('/records/' + date + '/') && fs.existsSync(file(route + 'record.json'))) {
      const record = JSON.parse(fs.readFileSync(file(route + 'record.json'), 'utf8'));
      if (record.record_url === route && record.code === 'vip10'.toUpperCase()) {
        edit(route, html => html.replace('<a href="/records/' + date + '/">View evidence</a>',
          'Original link unavailable. <a href="' + route + 'record.json">Read the archived record (JSON)</a>'));
      }
    }
  }
  rows.sort((a, b) => b.date.localeCompare(a.date) || b.route.localeCompare(a.route));
  edit('/verification-archive/', html => {
    if (!rows.length || html.includes('id="dated-record-links"')) return html;
    const months = new Map();
    for (const {date, route} of rows) {
      const month = date.slice(0, 7);
      if (!months.has(month)) months.set(month, []);
      const ref = route.slice(0, -1).split('-').pop();
      months.get(month).push('<li><a style="text-decoration:underline" href="' + route + '">' +
        date + ' · ' + (route.startsWith('/owner') ? 'Record ' : 'Observation ') + ref + '</a></li>');
    }
    const groups = [...months].map(([month, links]) =>
      '<details style="margin:.75rem 0"><summary style="cursor:pointer">' +
      new Date(month + '-01T00:00Z').toLocaleString('en-CA', {month:'long', year:'numeric', timeZone:'UTC'}) +
      ' (' + links.length + ')</summary><ul style="line-height:2;columns:16rem">' + links.join('') + '</ul></details>');
    const section = '<section id="dated-record-links" style="margin:1.5rem auto;padding:1rem;max-width:68rem">' +
      '<h2 style="font-size:1.4rem;font-weight:700">Browse VIP10 records by month</h2>' +
      '<p>Choose a month to open a dated entry. Each entry describes a single check. Eligibility can change.</p>' +
      groups.join('') + '</section>';
    const marker = '<section class="live-history"';
    return html.replace(marker, section + marker);
  });
}
