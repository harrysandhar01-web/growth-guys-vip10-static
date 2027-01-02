"""Exercise the real current-record projector without writing public records."""
import importlib.util
import json
import re
import sys
import subprocess
import tempfile
import shutil
from pathlib import Path

root = Path(__file__).resolve().parents[1]
source = root / 'public'
spec = importlib.util.spec_from_file_location('vip10_search_projector', root / 'scripts/project-existing-current-record.py')
module = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = module
spec.loader.exec_module(module)
active = json.loads((source / 'api/current-record.json').read_text())
# The retained MOTS-c screenshot-note assertions belong to that exact fixture,
# not every subsequently accepted product or a code-and-date-only confirmation.
fixture_revision = '49b35edd0f06b34778d21dfc1ed510da126ac44b'
def original_file(relative):
    return subprocess.check_output(['git', 'show', fixture_revision + ':public/' + relative], cwd=root).decode()
record = json.loads(original_file('api/current-record.json'))
state = json.loads(original_file('owner-publication-state.json'))
rollover = dict(record, observed_at='2027-01-01T16:00:00Z', published_at='2027-01-01T16:05:00Z')
rollover_state = dict(state, submittedAt='2027-01-01T16:05:00Z')
fixture_files = set(subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', fixture_revision], cwd=root, text=True).splitlines())
routes = [relative for relative in module.routes(source) if 'public/' + relative in fixture_files]


def metadata(page):
    tree = module.Document(page).root
    title = ''
    social = {}
    canonical = []
    for node in module.descendants(tree):
        if node.tag == 'title':
            title = module.plain(node)
        if node.tag == 'meta':
            key = node.props.get('name', node.props.get('property'))
            if key in ('og:title', 'twitter:title'):
                social[key] = node.props['content']
        if node.tag == 'link' and node.props.get('rel') == 'canonical':
            canonical.append(node.props.get('href'))
    return title, social, canonical


def section(page, attr):
    return re.search('<section(?=[^>]*' + attr + r')\b[^>]*>.*?</section>', page, re.S)[0]


# The three labels, canonical links, cart/checkout separation and historical
# markup must survive same-day reruns as well as the following January.
seen = set()
for relative in routes:
    original = original_file(relative)
    first = module.Projection(record, state, relative).html(original)
    second = module.Projection(record, state, relative).html(first)
    january = module.Projection(rollover, rollover_state, relative).html(second)
    title, social, canonical = metadata(first)
    assert title and not module.GENERATED_TITLE_DATES.search(title.removesuffix(module.DESK_TITLE_SUFFIX)), relative
    assert all(value == title for value in social.values()), relative
    assert metadata(second) == metadata(january) == (title, social, canonical), relative
    assert metadata(original)[2] == canonical, relative
    assert title not in seen, (relative, title)
    seen.add(title)
    if relative == 'index.html':
        assert title == module.HOME_SEARCH_TITLE
        assert social == {'og:title': title, 'twitter:title': title}
        checkout = section(second, 'id="current-record"')
        assert len(re.findall(r'id="current-record"', second)) == 1
        for value in (record['observed_at'], record['record_url'], record['evidence_url'], record['subtotal_cad'], record['discount_cad'], record['total_cad']):
            assert value in checkout, value
        assert module.SCREENSHOT_LIMITATION_NOTE in checkout
        assert 'min-height:48px' in checkout
        assert 'January 1, 2027' in section(january, 'id="current-record"')
        if 'class="latest-cart-observation"' in original:
            cart = 'class="latest-cart-observation"'
            assert section(original, cart) == section(second, cart) == section(january, cart)
        for output in (first, second, january):
            assert 'Copy VIP10 discount code' in output
            web_pages = [page for graph in re.findall(r'<script type="application/ld\+json">(.*?)</script>', output, re.S)
                         for page in json.loads(graph).get('@graph', [])
                         if page.get('@type') == 'WebPage' and page.get('url') == module.HOST + '/']
            assert {page.get('name') for page in web_pages} == {title}
    if relative == 'verification-history/index.html':
        for output, expected_record in ((first, record), (second, record), (january, rollover)):
            assert len(re.findall(r'<section\b[^>]*id="current-record"[^>]*>', output, re.I)) == 1
            current = section(output, 'id="current-record"')
            for value in (expected_record['observed_at'], expected_record['record_url'], expected_record['evidence_url'], expected_record['subtotal_cad'], expected_record['discount_cad'], expected_record['total_cad']):
                assert value in current, value
            assert module.SCREENSHOT_LIMITATION_NOTE in current
            assert 'min-height:48px' in current
detail_path = source / 'owner-records' / record['record_reference'] / 'index.html'
detail_original = detail_path.read_text()
detail_result = module.project_current_record_detail(source, record)
assert detail_result and module.SCREENSHOT_LIMITATION_NOTE in detail_result[1]
assert 'min-height:48px' in detail_result[1]
assert detail_path.read_text() == detail_original, 'detail test modified the working source'
print(f'Checked {len(routes)} distinct route titles across repeat and year rollover; current evidence stays separate from cart.')
if active.get('verification_date_precision') == 'date':
    subprocess.run(['node', 'scripts/validate-current-record-projection.mjs', str(source)], cwd=root, check=True)
    with tempfile.TemporaryDirectory() as temp:
        projected = Path(temp) / 'public'
        shutil.copytree(source, projected)
        before = {p.relative_to(projected): p.read_bytes() for p in projected.rglob('*') if p.is_file()}
        for _ in range(2):
            subprocess.run(['node', 'scripts/project-owner-date-only.mjs', str(projected)], cwd=root, check=True)
            assert before == {p.relative_to(projected): p.read_bytes() for p in projected.rglob('*') if p.is_file()}
        for relative in module.routes(source):
            assert metadata((source / relative).read_text()) == metadata((projected / relative).read_text()), relative
    print('Bound date-only current search presentation remains byte-idempotent; original legacy evidence assertions also passed.')
