#!/usr/bin/env python3
"""Remove known Manus analytics loaders from four explicitly selected current routes.

Python standard library only. No network calls, archive traversal, HTML rewriting,
or broad rewriting. URLs are an exact allowlist of observed script sources, not a
hostname/substr match. Other scripts and every byte outside removed tags survive.
This is a network-dependency/privacy correction, not a ranking or LCP claim.
"""

import argparse
from collections import Counter
from html.parser import HTMLParser
import json
from pathlib import Path
import re

KNOWN_ANALYTICS_URLS = frozenset({
    "https://manus-analytics.com/umami",
    "https://manus-analytics.com/script.js",
})
CURRENT_ROUTES = {
    "growth10": ("index.html", "growth10/index.html", "how-we-verify/index.html", "about/index.html"),
    "vip10": ("index.html", "vip10/index.html", "how-we-verify/index.html", "about-the-desk/index.html"),
}


class AnalyticsScripts(HTMLParser):
    """Locate complete real script elements, ignoring comments and inline bodies."""

    def __init__(self, text):
        super().__init__(convert_charrefs=False)
        self.text = text
        self.line_starts = [0]
        self.line_starts.extend(match.end() for match in re.finditer("\n", text))
        self.pending = None
        self.matches = []

    def source_position(self):
        line, column = self.getpos()
        return self.line_starts[line - 1] + column

    @staticmethod
    def known_source(attrs):
        sources = [value for name, value in attrs if name == "src"]
        # Duplicate src attributes are ambiguous: leave the element untouched.
        return sources[0] if len(sources) == 1 and sources[0] in KNOWN_ANALYTICS_URLS else None

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            source = self.known_source(attrs)
            self.pending = (self.source_position(), source) if source else None

    def handle_startendtag(self, tag, attrs):
        if tag == "script":
            source = self.known_source(attrs)
            if source:
                start = self.source_position()
                self.matches.append((start, start + len(self.get_starttag_text()), source))

    def handle_endtag(self, tag):
        if tag == "script" and self.pending:
            start, source = self.pending
            close = re.match(r"</script\s*>", self.text[self.source_position():], re.IGNORECASE)
            if close:
                self.matches.append((start, self.source_position() + close.end(), source))
            self.pending = None


def strip_analytics(raw):
    # Latin-1 is a reversible one-byte mapping: preserve UTF-8/BOM/CRLF verbatim.
    text = raw.decode("latin-1")
    parser = AnalyticsScripts(text)
    parser.feed(text)
    parser.close()
    result = raw
    for start, end, _ in reversed(parser.matches):
        result = result[:start] + result[end:]
    return result, dict(sorted(Counter(url for _, _, url in parser.matches).items()))


def cleanup(root, site, dry_run=False, *, public_dir=None):
    if site not in CURRENT_ROUTES:
        raise ValueError("site must be growth10 or vip10")
    if public_dir is not None:
        if root is not None:
            raise ValueError("root and public_dir are mutually exclusive")
        public = Path(public_dir).absolute()
        if public.resolve(strict=True) != public:
            raise ValueError("public_dir must be a real local directory, not a symlink")
        receipt_root = public
    else:
        root = Path(root if root is not None else Path.cwd()).resolve(strict=True)
        public = root / "public"
        receipt_root = root
    if public.is_symlink() or not public.is_dir():
        raise ValueError("public must be a real directory, not a symlink")
    plans = []
    # Validate and read ALL targets before writing, so a missing/unsafe target
    # cannot leave an incomplete four-route operation.
    for relative in CURRENT_ROUTES[site]:
        path = public / relative
        if path.resolve(strict=True) != path or not path.is_file():
            raise ValueError(f"current-route target is not a real local file: {path}")
        before = path.read_bytes()
        after, counts = strip_analytics(before)
        plans.append((path, before, after, counts))
    files = []
    totals = Counter()
    for path, before, after, counts in plans:
        changed = before != after
        if changed and not dry_run:
            path.write_bytes(after)
        totals.update(counts)
        files.append({
            "path": path.relative_to(receipt_root).as_posix(),
            "status": ("would_change" if dry_run else "changed") if changed else "not_changed",
            "removed_references": sum(counts.values()),
            "analytics_urls": counts,
        })
    return {
        "site": site,
        "dry_run": dry_run,
        "scope": "network-dependency/privacy correction only",
        "removed_references": sum(totals.values()),
        "analytics_urls": dict(sorted(totals.items())),
        "files": files,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    location = parser.add_mutually_exclusive_group()
    location.add_argument("--root", type=Path, help="repository tree containing public (default: working directory)")
    location.add_argument("--public-dir", type=Path, help="real Pages/public directory directly containing current HTML routes")
    parser.add_argument("--site", required=True, choices=tuple(CURRENT_ROUTES))
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    try:
        receipt = cleanup(args.root, args.site, args.dry_run, public_dir=args.public_dir)
    except (OSError, ValueError) as error:
        parser.exit(1, f"analytics cleanup refused: {error}\n")
    print(json.dumps(receipt, indent=2))


if __name__ == "__main__":
    main()
