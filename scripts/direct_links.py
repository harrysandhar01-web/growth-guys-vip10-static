"""Resolve links only in the generated Pages tree. Never modify evidence or source."""
from collections import Counter
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit


ROUTE = re.compile(r'/[A-Za-z0-9_-]+(?:/[A-Za-z0-9_-]+)*')
MISSING = re.compile(r'/evidence/(vip10-observed-2026[0-9]{4}-[0-9]{6})/')
ART = re.compile(r'/record-art/(2026-10-27)/(growth10|vip10)-cart-record[.]webp')


class Links(HTMLParser):
    def __init__(self, html, routes, files, missing, origin):
        super().__init__()
        self.routes, self.files, self.missing = routes, files, missing
        self.origin = origin
        self.edits = []
        self.lines = [0] + [m.end() for m in re.finditer('\n', html)]
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag not in ('a', 'img'):
            return
        key = 'href' if tag == 'a' else 'src'
        value = dict(attrs).get(key) or ''
        prefix = self.origin if self.origin and value.startswith(self.origin + '/') else ''
        value = value[len(prefix):]
        if not value.startswith('/') or value.startswith('//'):
            return
        path = urlsplit(value).path
        replacement = None
        if tag == 'a' and ROUTE.fullmatch(path) and path + '/' in self.routes:
            replacement = path + '/'
        elif tag == 'a' and path in ('/records/2026-10-27/', '/records/2026-10-29/'):
            target = path.replace('/records/', '/observations/')
            if path + 'index.html' not in self.files and target + 'index.html' in self.files:
                replacement = target
        elif tag == 'img' and ART.fullmatch(path) and path not in self.files:
            target = path.replace('/record-art/', '/observation-art/').replace('-record.', '-observation.')
            if target in self.files:
                replacement = target
        elif tag == 'a' and value in self.missing and path + 'index.html' not in self.files:
            replacement = ''
        if replacement is None:
            return
        raw = self.get_starttag_text()
        # Match a single real attribute, preserving quotes, escapes, query and fragment.
        matches = list(re.finditer(r'\s([\w:-]+)\s*=\s*(["\x27])(.*?)\2', raw, re.S))
        found = [m for m in matches if m[1].lower() == key and m[3].startswith(prefix + path)]
        if len(found) != 1:
            return
        m = found[0]
        line, col = self.getpos()
        start = self.lines[line-1] + col
        if replacement:
            pos = start + m.start(3) + len(prefix)
            self.edits.append((pos, pos + len(path), replacement))
        else:
            self.edits.append((start + m.start(), start + m.end(),
                               ' aria-disabled="true" title="Original evidence file unavailable"'))


def project(root, check=False):
    cname = root / 'CNAME'
    origin = 'https://' + cname.read_text().strip() if cname.exists() else ''
    files = {'/' + f.relative_to(root).as_posix() for f in root.rglob('*') if f.is_file()}
    routes = {f.removesuffix('index.html') for f in files if f.endswith('/index.html')
              and not f.startswith(('/api/', '/evidence/', '/assets/'))}
    feed = root / 'api/verification-feed.json'
    missing = set()
    if feed.exists():
        for row in json.loads(feed.read_bytes()).get('records', []):
            value = row.get('evidenceUrl') or ''
            match = MISSING.fullmatch(value)
            if match and row.get('recordReference') == match[1] and value+'index.html' not in files:
                missing.add(value)
    changed = Counter()
    for route in sorted(routes):
        file = root / route.lstrip('/') / 'index.html'
        html = file.read_bytes().decode()
        if not html.lstrip().startswith('<'):
            continue
        edits = Links(html, routes, files, missing, origin).edits
        if edits:
            changed[route] = len(edits)
            if not check:
                for a,b,value in reversed(edits):
                    html = html[:a] + value + html[b:]
                file.write_bytes(html.encode())
    print(json.dumps(dict(routes=len(routes), changed=len(changed), links=sum(changed.values()))))
    if check and changed:
        raise ValueError(f'Noncanonical internal links on {list(changed)[:5]}')
    return sum(changed.values())


if __name__ == '__main__':
    if '--check' not in sys.argv:
        from archive_routes import restore
        restore(Path(sys.argv[1]))
    project(Path(sys.argv[1]), '--check' in sys.argv)
