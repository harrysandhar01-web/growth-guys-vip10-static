"""Serve missing legacy RSS destinations from already-public, corroborated rows."""
from collections import defaultdict
from html import escape
import json
import re
from xml.etree import ElementTree as ET


def restore(root):
    required = ['CNAME','feed.xml','api/verification-history.json']
    if not all((root/f).is_file() for f in required):
        return 0
    host = (root/'CNAME').read_text().strip()
    if host not in ('growthguysgrowth10.ca','growthguysvip10.ca'):
        return 0
    origin = 'https://' + host
    history = defaultdict(list)
    for row in json.loads((root/required[2]).read_bytes()).get('records', []):
        if row.get('current') is False:
            history[row.get('record_url')].append(row)
    count = 0
    for item in ET.parse(root/'feed.xml').findall('./channel/item'):
        link = item.findtext('link') or ''
        if len(history[link]) != 1:
            continue
        row = history[link][0]
        if host == 'growthguysgrowth10.ca':
            match = re.fullmatch(r'growth10-history-([0-9]{6,9})', row.get('record_reference') or '')
            if not match or item.findtext('guid') != row['record_reference']:
                continue
            key = match[1]
        else:
            key = row.get('record_reference') or ''
            if not re.fullmatch(r'vip10-observed-2026[0-9]{4}-[0-9]{6}', key) or item.findtext('guid') != link:
                continue
        route = '/verification-archive/' + key
        if link not in (origin+route, origin+route+'/'):
            continue
        folder = root / route[1:]
        if folder.exists() or folder.is_symlink() or folder.parent.is_symlink():
            continue
        title, description = item.findtext('title'), item.findtext('description')
        observed = row.get('observed_at')
        if not all((title,description,observed)):
            continue
        # These previously missing feed targets are reference-only, like the
        # retained observations. Never alter an existing page or add a sitemap row.
        folder.mkdir(parents=True)
        page = f"""<!doctype html>
<html lang="en-CA"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,follow">
<title>{escape(title)} · {escape(key)}</title></head>
<body><main><h1>{escape(title)}</h1>
<p><time datetime="{escape(observed)}">{escape(observed)}</time></p>
<p>{escape(description)}</p><p><code>{escape(row['record_reference'])}</code></p>
<p><a href="/verification-archive/">Verification archive</a></p></main></body></html>
"""
        (folder/'index.html').write_text(page,encoding='utf-8')
        count += 1
    return count
