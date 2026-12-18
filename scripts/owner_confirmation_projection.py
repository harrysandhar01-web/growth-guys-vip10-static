"""Remove legacy owner-status claims; retained source artifacts are read-only.

A legacy owner confirmation is not a date-specific successful checkout attestation.
The separate authenticated GitHub ingress handles future explicit checkout dates.
"""
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
import argparse
import json
import re

FIELDS = {'code', 'status', 'source', 'confirmation_date', 'time_zone', 'basis'}
STATUS = 'Verified working at checkout'  # Immutable legacy artifact schema, never rendered.
BASIS = 'Explicit owner confirmation; separate from retained machine checkout evidence.'
MARKER = re.compile(r'<!-- OWNER_CONFIRMATION_START -->[\s\S]*?<!-- OWNER_CONFIRMATION_END -->\n?')
SCHEMA = re.compile(r'<script\b[^>]*\bid="owner-confirmation-schema"[^>]*>[\s\S]*?</script>\n?')
VOID = {'area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr'}


def load_owner_confirmation(public, code):
    path = Path(public) / 'owner-confirmation.json'
    if not path.exists():
        return None
    value = json.loads(path.read_text())
    if (not isinstance(value, dict) or set(value) != FIELDS or value['code'] != code
            or value['status'] != STATUS or value['source'] != 'owner_confirmation'
            or value['time_zone'] != 'America/Toronto' or value['basis'] != BASIS):
        raise ValueError('invalid_owner_confirmation_schema')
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
        primary = tag in {'section','div'} and (attrs.get('id') == 'current-record' or bool(set(attrs.get('class','').split()) & {'current-record-refresh','verification-record-summary','current-verification-banner'}))
        if tag not in VOID:
            self.stack.append((tag, self.position() + len(self.get_starttag_text()), primary))

    def handle_startendtag(self, tag, attrs):
        pass

    def handle_endtag(self, tag):
        for index in range(len(self.stack)-1,-1,-1):
            if self.stack[index][0] == tag:
                entry = self.stack[index]
                del self.stack[index:]
                if entry[2]:
                    self.modules.append((entry[1], self.position()))
                return


def project_owner_confirmation(html, confirmation, relative):
    # Cleanup applies whether or not a legacy artifact exists. No owner claim,
    # alternate status, schema or date is promoted into a checkout result.
    return SCHEMA.sub('', MARKER.sub('', html))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('public_directory', type=Path)
    public = parser.parse_args().public_directory.resolve()
    for path in public.rglob('*.html'):
        if any(part in {'evidence','owner-records','observations'} for part in path.relative_to(public).parts):
            continue
        original = path.read_text()
        projected = project_owner_confirmation(original, None, path.relative_to(public).as_posix())
        if projected != original:
            path.write_text(projected)
            print(path.relative_to(public))


if __name__ == '__main__':
    main()
