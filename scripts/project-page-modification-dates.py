"""Apply committed genuine page-edit dates to sitemap and matching WebPage JSON-LD.

Evidence observation/publication dates and Article/ClaimReview dates are untouched.
No runtime date is used to make evidence or page content appear fresher.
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


def page_schema(html, url, modified):
    """Repair only existing self-identified page dates in JSON-LD, anywhere.

    All non-JSON-LD bytes, visible body text and other entity dates are preserved.
    """
    def apply(match):
        raw = match.group(2)
        value = json.loads(raw)
        changed = False
        def walk(node):
            nonlocal changed
            if isinstance(node, list):
                for child in node:
                    walk(child)
            elif isinstance(node, dict):
                types = node.get('@type', [])
                types = types if isinstance(types, list) else [types]
                if 'WebPage' in types and node.get('dateModified') and (node.get('url') == url or node.get('@id', '').split('#')[0] == url):
                    date = max(modified, timestamp(node['dateModified'])) if node.get('dateModified') else modified
                    rendered = date.isoformat(timespec='seconds').replace('+00:00', 'Z')
                    if node.get('dateModified') != rendered:
                        node['dateModified'] = rendered
                        changed = True
                for child in node.values():
                    if isinstance(child, (dict, list)):
                        walk(child)
        walk(value)
        if not changed:
            return match.group(0)
        return match.group(1) + json.dumps(value, ensure_ascii=False, separators=(',', ':')).replace('</', r'<\/') + match.group(3)
    pattern = r'(<script\b[^>]*\btype=["\']application/ld\+json["\'][^>]*>)([\s\S]*?)(</script>)'
    return re.sub(pattern, apply, html, flags=re.I)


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
    staged = {}
    for path, modified_at in value['pages'].items():
        if not re.fullmatch(r'/(?:[a-z0-9-]+/)*', path) or path.startswith(('/api/', '/evidence/', '/observations/')):
            raise ValueError('page_modification_path_out_of_scope')
        local = public / path.lstrip('/') / 'index.html'
        if not local.is_file() or local.is_symlink():
            raise ValueError('page_modification_html_missing:' + path)
        entries[origin + path] = timestamp(modified_at)
        original_html = local.read_text()
        updated_html = page_schema(original_html, origin + path, entries[origin + path])
        if updated_html != original_html:
            staged[local] = updated_html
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
    # Validate all metadata/sitemap before writes; do not leave partial projections.
    for local, content in staged.items():
        local.write_text(content)
    if repaired != original:
        sitemap.write_text(repaired)
    manifest_file = public / 'deployment-manifest.json'
    if manifest_file.exists():
        deployment = json.loads(manifest_file.read_text())
        count = len(re.findall(r'<loc\b', repaired, flags=re.I))
        snapshot = deployment.setdefault('canonicalSnapshot', {})
        snapshot.update(publicRouteCount=count, sitemapUrlCount=count)
        manifest_file.write_text(json.dumps(deployment, indent=2) + '\n')
    return {'changed': changed + len(staged), 'basis': 'committed_actual_page_edit_timestamps', 'code': code}
