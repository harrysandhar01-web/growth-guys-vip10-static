"""Apply committed, genuine page-edit timestamps to sitemap entries only.

Evidence observation/publication timestamps are not page-edit timestamps. This
projection is deterministic and never derives a new date from runtime 'now'.
"""
from datetime import datetime, timezone
from pathlib import Path
import json
import re

MANIFEST = Path(__file__).resolve().parents[1] / 'operations/seo/page-modification-dates.json'
OPERATIONAL_PATHS = {'/evidence-system-status/', '/verification-ledger/'}


def timestamp(value):
    if not isinstance(value, str):
        raise ValueError('invalid_page_modification_timestamp')
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def project(public, code, manifest=MANIFEST):
    public = Path(public)
    sitemap = public / 'sitemap.xml'
    if not Path(manifest).exists() or not sitemap.exists():
        return {'changed': 0}
    value = json.loads(Path(manifest).read_text())
    if set(value) != {'version', 'code', 'origin', 'pages'} or value['version'] != 1 or value['code'] != code:
        raise ValueError('page_modification_lane_or_schema_mismatch')
    origin = 'https://growthguys' + code.lower() + '.ca'
    if value['origin'] != origin or not isinstance(value['pages'], dict):
        raise ValueError('page_modification_origin_mismatch')
    entries = {}
    for path, modified_at in value['pages'].items():
        if not re.fullmatch(r'/(?:[a-z0-9-]+/)*', path) or path.startswith(('/api/', '/evidence/', '/observations/')):
            raise ValueError('page_modification_path_out_of_scope')
        local = public / path.lstrip('/') / 'index.html'
        if not local.is_file() or local.is_symlink():
            raise ValueError('page_modification_html_missing:' + path)
        entries[origin + path] = timestamp(modified_at)
    original = sitemap.read_text()
    changed = 0

    def apply(match):
        nonlocal changed
        block = match[0]
        loc = re.search(r'<loc>([^<]+)</loc>', block)
        if loc and loc[1] in {origin + path for path in OPERATIONAL_PATHS}:
            changed += 1
            return ''
        if not loc or loc[1] not in entries:
            return block
        old = re.search(r'<lastmod>([^<]+)</lastmod>', block)
        maximum = max(entries[loc[1]], timestamp(old[1])) if old else entries[loc[1]]
        rendered = maximum.isoformat(timespec='seconds').replace('+00:00', 'Z')
        updated = re.sub(r'<lastmod>[^<]+</lastmod>', '<lastmod>' + rendered + '</lastmod>', block) if old else block.replace('</url>', '<lastmod>' + rendered + '</lastmod></url>')
        if updated != block:
            changed += 1
        return updated

    repaired = re.sub(r'<url\b[^>]*>[\s\S]*?</url>', apply, original)
    if repaired != original:
        sitemap.write_text(repaired)
    return {'changed': changed, 'basis': 'committed_actual_page_edit_timestamps', 'code': code}
