"""Separate public owner confirmation from retained machine checkout evidence.

This module never collects evidence or edits checkout JSON, history or artifacts.
It only prepends owner status inside the existing primary current-record module.
"""
from datetime import date
from html import escape
from html.parser import HTMLParser
from pathlib import Path
import argparse
import json
import re

FIELDS = {'code', 'status', 'source', 'confirmation_date', 'time_zone', 'basis'}
STATUS = 'Verified working at checkout'
BASIS = 'Explicit owner confirmation; separate from retained machine checkout evidence.'
MARKER = re.compile(r'<!-- OWNER_CONFIRMATION_START -->[\s\S]*?<!-- OWNER_CONFIRMATION_END -->\n?')
SCHEMA = re.compile(r'<script\b[^>]*\bid="owner-confirmation-schema"[^>]*>[\s\S]*?</script>\n?')
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'}


def load_owner_confirmation(public, code):
    path = Path(public) / 'owner-confirmation.json'
    if not path.exists():
        return None
    value = json.loads(path.read_text())
    if (not isinstance(value, dict) or set(value) != FIELDS or value['code'] != code
            or value['status'] != STATUS or value['source'] != 'owner_confirmation'
            or value['time_zone'] != 'America/Toronto' or value['basis'] != BASIS):
        raise ValueError('invalid_owner_confirmation_schema')
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', value['confirmation_date']):
        raise ValueError('invalid_owner_confirmation_date')
    date.fromisoformat(value['confirmation_date'])
    return value


class Modules(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=False)
        self.source = source
        self.lines = [0] + [m.end() for m in re.finditer('\n', source)]
        self.stack = []
        self.modules = []
        self.feed(source)

    def position(self):
        line, column = self.getpos()
        return self.lines[line - 1] + column

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = set(attrs.get('class', '').split())
        primary = tag in {'section', 'div'} and (attrs.get('id') == 'current-record' or bool(classes & {
            'current-record-refresh', 'verification-record-summary', 'current-verification-banner'}))
        if tag not in VOID:
            self.stack.append((tag, self.position() + len(self.get_starttag_text()), primary))

    def handle_startendtag(self, tag, attrs):
        pass

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                entry = self.stack[index]
                del self.stack[index:]
                if entry[2]:
                    self.modules.append((entry[1], self.position()))
                return


def project_owner_confirmation(html, confirmation, relative):
    if confirmation is None or relative not in {'index.html', confirmation['code'].lower() + '/index.html'}:
        return html
    html = MARKER.sub('', html)
    html = SCHEMA.sub('', html)
    modules = Modules(html).modules
    if len(modules) != 1:
        raise ValueError('owner_confirmation_requires_one_primary_module:' + relative)
    observed = date.fromisoformat(confirmation['confirmation_date'])
    display = f'{observed:%B} {observed.day}, {observed.year}'
    code = confirmation['code']
    text = f'{code}: {STATUS}. Owner-confirmed on {display} (Toronto; America/Toronto). Basis: explicit owner confirmation.'
    block = ('<!-- OWNER_CONFIRMATION_START -->'
             '<div id="owner-confirmation" data-source="owner_confirmation" data-confirmation-date="' + confirmation['confirmation_date'] + '">'
             '<p><strong>' + escape(code + ': Verified at checkout') + '</strong></p>'
             '<p>Owner-confirmed on <time datetime="' + confirmation['confirmation_date'] + '">' + display + '</time> (Toronto; America/Toronto). Basis: explicit owner confirmation.</p>'
             '</div><p><strong>Latest retained checkout record</strong> — dated evidence below.</p>'
             '<!-- OWNER_CONFIRMATION_END -->')
    start, _ = modules[0]
    html = html[:start] + block + html[start:]
    canonical = re.search(r'<link\b[^>]*rel=["\']canonical["\'][^>]*href=["\']([^"\']+)', html)
    if not canonical or '</head>' not in html:
        raise ValueError('owner_confirmation_canonical_missing:' + relative)
    origin = 'https://growthguysgrowth10.ca' if code == 'GROWTH10' else 'https://growthguysvip10.ca'
    claim = {'@context': 'https://schema.org', '@type': 'Claim',
             '@id': canonical[1] + '#owner-confirmation', 'url': canonical[1] + '#owner-confirmation',
             'text': text, 'temporalCoverage': confirmation['confirmation_date'],
             'citation': origin + '/owner-confirmation.json', 'inLanguage': 'en-CA'}
    encoded = json.dumps(claim, ensure_ascii=False, separators=(',', ':')).replace('<', '\u003c')
    return html.replace('</head>', '<script type="application/ld+json" id="owner-confirmation-schema">' + encoded + '</script></head>', 1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('public_directory', type=Path)
    args = parser.parse_args()
    public = args.public_directory.resolve()
    path = public / 'owner-confirmation.json'
    if not path.exists():
        return
    code = json.loads(path.read_text()).get('code')
    if code not in {'GROWTH10', 'VIP10'}:
        raise ValueError('invalid_owner_confirmation_code')
    confirmation = load_owner_confirmation(public, code)
    outputs = []
    for relative in ['index.html', code.lower() + '/index.html']:
        path = public / relative
        original = path.read_text()
        projected = project_owner_confirmation(original, confirmation, relative)
        if projected != original:
            outputs.append((path, projected))
    for path, projected in outputs:
        path.write_text(projected)
        print(path.relative_to(public))
    # Content edits and evidence observations have independent date provenance.
    import runpy
    dates = runpy.run_path(str(Path(__file__).with_name('project-page-modification-dates.py')))
    dates['project'](public, code)


if __name__ == '__main__':
    main()
