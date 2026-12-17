#!/usr/bin/env python3
"""Offline HTML-anchor graph; same-origin canonical/refresh aliases resolve locally.

No HTTP or browser access. Canonical self-identity selects real content over alias
stubs; refresh stubs are aliases, not important orphan content. All excluded alias
and historical identities remain explicit in the receipt.
"""
from collections import defaultdict, deque
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
from urllib.parse import urljoin, urlsplit

ORIGIN = 'https://growthguysvip10.ca'
HISTORICAL = ('/observations/', '/owner-records/', '/verification-archive/', '/evidence/', '/manus-storage/')


class Page(HTMLParser):
    def __init__(self, text):
        super().__init__(convert_charrefs=True)
        self.canonicals, self.links, self.robots, self.headings, self.refresh = [], [], [], [], []
        self.heading = None
        self.feed(text)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'link' and 'canonical' in attrs.get('rel', '').split():
            self.canonicals.append(attrs.get('href', ''))
        if tag == 'a' and attrs.get('href'):
            self.links.append((attrs['href'], attrs.get('rel', '')))
        if tag == 'meta':
            if attrs.get('name', '').lower() in {'robots', 'googlebot', 'bingbot'}:
                self.robots.append(attrs.get('content', ''))
            if attrs.get('http-equiv', '').lower() == 'refresh':
                m = re.search(r'url\s*=\s*(.+)', attrs.get('content', ''), re.I)
                if m:
                    self.refresh.append(m[1].strip(' \"\''))
        if tag == 'h1':
            self.heading = []

    def handle_data(self, data):
        if self.heading is not None:
            self.heading.append(data)

    def handle_endtag(self, tag):
        if tag == 'h1' and self.heading is not None:
            self.headings.append(' '.join(''.join(self.heading).split()))
            self.heading = None


def route(url):
    u = urlsplit(url)
    if u.netloc != urlsplit(ORIGIN).netloc or u.scheme not in {'http', 'https'}:
        return None
    return u.path.rstrip('/') + '/'


def hashes(root):
    return {p.relative_to(root).as_posix(): sha256(p.read_bytes()).hexdigest()
            for p in sorted(root.rglob('*')) if p.is_file()}


def graph(root):
    root = Path(root)
    nodes, pages, aliases, candidates = {}, {}, {}, defaultdict(list)
    for file in sorted(root.rglob('*.html')):
        text = file.read_text()
        p = Page(text)
        if len(p.canonicals) != 1 or not route(p.canonicals[0]):
            continue
        actual = '/' + file.relative_to(root).as_posix().removesuffix('index.html')
        canonical = route(p.canonicals[0])
        candidates[canonical].append(file.relative_to(root).as_posix())
        if p.refresh:
            target = route(urljoin(ORIGIN + actual, p.refresh[0]))
            if target:
                aliases[actual] = target
            continue
        if actual != canonical:
            aliases[actual] = canonical
            continue
        pages[actual] = p
        nodes[actual] = {'source_file': file.relative_to(root).as_posix(),
                         'canonical': p.canonicals[0], 'headings': p.headings,
                         'robots': p.robots,
                         'indexable': not any(re.search(r'\b(?:noindex|none)\b', r, re.I) for r in p.robots),
                         'historical': actual.startswith(HISTORICAL),
                         'sha256': sha256(file.read_bytes()).hexdigest()}

    def resolve(target):
        seen = set()
        while target in aliases and target not in seen:
            seen.add(target)
            target = aliases[target]
        return target

    edges, missing = {}, defaultdict(set)
    for source, p in pages.items():
        outgoing = set()
        for href, rel in p.links:
            if 'nofollow' in rel.lower().split():
                continue
            u = urljoin(ORIGIN + source, href)
            target = resolve(route(u))
            if target in nodes:
                outgoing.add(target)
            elif target:
                raw = urlsplit(u).path
                f = root / raw.lstrip('/')
                if not f.exists() and not (f / 'index.html').exists():
                    missing[raw].add(source)
        edges[source] = sorted(outgoing)
    seen, queue, paths = {'/'}, deque(['/']), {'/': ['/']}
    while queue:
        source = queue.popleft()
        for target in edges.get(source, []):
            if target not in seen:
                seen.add(target)
                paths[target] = paths[source] + [target]
                queue.append(target)
    unreachable = sorted(set(nodes) - seen)
    current = [r for r in unreachable if nodes[r]['indexable'] and not nodes[r]['historical']]
    return {'method': 'BFS from / on real canonical-source HTML anchors; same-origin slash aliases and local canonical/refresh redirect stubs resolved; refresh stubs excluded from content-node and orphan counts; noindex historical content retained and classified separately',
            'canonical_content_page_count': len(nodes),
            'canonical_html_source_count': sum(map(len, candidates.values())),
            'reachable_count': len(seen), 'unreachable_count': len(unreachable),
            'indexable_current_orphan_count': len(current), 'indexable_current_orphans': current,
            'historical_orphans': [r for r in unreachable if nodes[r]['historical']],
            'alias_source_pages': dict(sorted(aliases.items())),
            'canonical_source_variants': dict(sorted(candidates.items())),
            'missing_local_anchor_targets': {k: sorted(v) for k, v in sorted(missing.items())},
            'paths_from_root': paths, 'nodes': nodes, 'edges': edges}


if __name__ == '__main__':
    print(json.dumps(graph(Path(sys.argv[1] if len(sys.argv) > 1 else 'public')), ensure_ascii=False, indent=2))
