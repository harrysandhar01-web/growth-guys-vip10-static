#!/usr/bin/env python3
"""Offline regressions for two current-page misrouted guide links; no network."""
from collections import Counter
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

REPO = Path(__file__).resolve().parents[1]


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, REPO / 'scripts' / file)
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result


links = module('guide_links', 'repair-current-guide-links.py')
graphs = module('crawl_graph', 'current-crawlability-graph.py')


def fixture(root):
    public = root / 'public'
    for relative in links.ROUTES:
        p = public / relative
        p.parent.mkdir(parents=True, exist_ok=True)
        anchors = b''.join(old for _, _, old, _ in links.pairs())
        p.write_bytes(b'\xef\xbb\xbf<!doctype html>\r\n<body>' + anchors +
                      '\r\nCafé · VIP10 · December 16, 2026 · CAD 311.60'.encode() + b'</body>\r\n')
    for slug, heading, _, _ in links.pairs():
        p = public / 'guides' / slug / 'index.html'
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(f'<link rel="canonical" href="{links.ORIGIN}/guides/{slug}/">'
                     f'<meta name="robots" content="index, follow"><h1>{heading}</h1>')
    for relative in ['guides/index.html', 'history/old.html', 'api/current.json', 'assets/font.woff2']:
        p = public / relative
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b'unrelated bytes\r\n\x00')
    return public


def source_fixture(public):
    """Give integration tests their exact guide anchors, not mutable sales copy."""
    shutil.copytree(REPO / 'public', public)
    for relative in links.ROUTES:
        p = public / relative
        raw = p.read_bytes()
        for _, _, old, new in links.pairs():
            if old not in raw and new not in raw:
                raw = raw.replace(b'</body>', b'<aside>' + new + b'</aside></body>', 1)
        p.write_bytes(raw)


class GuideLinkTests(unittest.TestCase):
    def test_current_source_requires_corrected_signatures_and_target_identity(self):
        result = links.integrate(REPO / 'public', check=True)
        self.assertEqual(result['href_occurrences_changed'], 0)
        for relative in links.ROUTES:
            raw = (REPO / 'public' / relative).read_bytes()
            for _, _, old, new in links.pairs():
                self.assertEqual(raw.count(old), 0)
                if raw.count(new):
                    self.assertEqual(raw.count(new), 1)
                    self.assertEqual(links.font_baseline_bytes(raw, relative).count(old), 1)
                else:
                    # The current promo-only example no longer carries these
                    # editorial links. Exact four-link repair is tested below.
                    current = json.loads((REPO / 'public/api/current-record.json').read_text())
                    if not current.get('observed_at') and current.get('verification_date_precision') == 'date':
                        self.assertFalse(current.get('observed_at'))
                    else:
                        self.assertEqual(current['code'], 'VIP10')
                        self.assertEqual(current['observation_type'], 'checkout')
                        archive = REPO / 'public/owner-records' / current['record_reference'] / 'record.json'
                        original = json.loads(archive.read_text())
                        for key in ('observed_at', 'observed_time_precision', 'timestamp_precision'):
                            self.assertEqual(current[key], original[key])
                        self.assertIn(current['timestamp_precision'], ('minute', 'second', 'milliseconds'))
                        if current['timestamp_precision'] == 'minute':
                            self.assertTrue(current['observed_at'].endswith(':00.000Z'))
                        self.assertRegex(current['observed_at'], r'^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$')
                        self.assertTrue(current['record_reference'])
                        self.assertIn(current['record_reference'].encode(), raw)
        with tempfile.TemporaryDirectory() as d:
            public = fixture(Path(d))
            links.integrate(public)
            for relative in links.ROUTES:
                for _, _, old, new in links.pairs():
                    raw = (public / relative).read_bytes()
                    self.assertEqual(raw.count(new), 1)
                    self.assertEqual(links.font_baseline_bytes(raw, relative).count(old), 1)

    def test_only_four_href_occurrences_change_and_all_other_bytes_preserved(self):
        with tempfile.TemporaryDirectory() as d:
            public = fixture(Path(d))
            before = {p.relative_to(public).as_posix(): p.read_bytes() for p in public.rglob('*') if p.is_file()}
            receipt = links.integrate(public)
            self.assertEqual(receipt['href_occurrences_changed'], 4)
            for relative, raw in before.items():
                after = (public / relative).read_bytes()
                self.assertEqual(links.font_baseline_bytes(after, relative), raw, relative)
                if relative not in links.ROUTES:
                    self.assertEqual(after, raw)
            hashes = graphs.hashes(public)
            self.assertEqual(links.integrate(public)['href_occurrences_changed'], 0)
            self.assertEqual(graphs.hashes(public), hashes)

    def test_dry_run_and_check_never_write(self):
        with tempfile.TemporaryDirectory() as d:
            public = fixture(Path(d))
            before = graphs.hashes(public)
            self.assertEqual(links.integrate(public, dry_run=True)['href_occurrences_changed'], 4)
            with self.assertRaises(ValueError):
                links.integrate(public, check=True)
            self.assertEqual(graphs.hashes(public), before)

    def test_target_missing_identity_heading_or_indexability_fails_without_writes(self):
        for fault in ['missing', 'canonical', 'heading', 'noindex', 'nofollow', 'symlink']:
            with self.subTest(fault=fault), tempfile.TemporaryDirectory() as d:
                public = fixture(Path(d))
                target = public / 'guides' / links.LINKS[0][0] / 'index.html'
                if fault == 'missing':
                    target.unlink()
                elif fault == 'symlink':
                    saved = Path(d) / 'outside'
                    target.rename(saved)
                    target.symlink_to(saved)
                else:
                    raw = target.read_text()
                    raw = raw.replace(links.ORIGIN, 'https://example.invalid') if fault == 'canonical' else raw
                    raw = raw.replace('<h1>', '<h1>Changed ') if fault == 'heading' else raw
                    raw = raw.replace('index, follow', fault + ', follow') if fault in {'noindex', 'nofollow'} else raw
                    target.write_text(raw)
                before = graphs.hashes(public)
                with self.assertRaises((OSError, ValueError)):
                    links.integrate(public)
                self.assertEqual(graphs.hashes(public), before)

    def test_duplicate_or_edited_known_anchor_fails_without_partial_writes(self):
        for fault in ['duplicate', 'label']:
            with self.subTest(fault=fault), tempfile.TemporaryDirectory() as d:
                public = fixture(Path(d))
                target = public / links.ROUTES[-1]
                old = next(links.pairs())[2]
                raw = target.read_bytes()
                target.write_bytes(raw + old if fault == 'duplicate' else raw.replace(old, old.replace(b'Conditions', b'Changed')))
                before = graphs.hashes(public)
                with self.assertRaises(ValueError):
                    links.integrate(public)
                self.assertEqual(graphs.hashes(public), before)

    def test_comment_and_script_string_not_treated_as_a_real_known_anchor(self):
        with tempfile.TemporaryDirectory() as d:
            public = fixture(Path(d))
            target = public / links.ROUTES[-1]
            old = next(links.pairs())[2]
            raw = target.read_bytes()
            for replacement in [b'<!--' + old + b'-->', b'<script>const markup=`' + old + b'`;</script>']:
                target.write_bytes(raw.replace(old, replacement))
                before = graphs.hashes(public)
                with self.assertRaises(ValueError):
                    links.integrate(public)
                self.assertEqual(graphs.hashes(public), before)

    def test_absent_fixture_pages_are_not_created_and_unrelated_anchors_not_rewritten(self):
        with tempfile.TemporaryDirectory() as d:
            public = Path(d)
            self.assertEqual(links.integrate(public)['files'], [])
            self.assertEqual(list(public.iterdir()), [])
            p = public / 'index.html'
            p.write_bytes(b'<a href="/editorials/unrelated/">Other</a>')
            before = p.read_bytes()
            self.assertEqual(links.integrate(public)['href_occurrences_changed'], 0)
            self.assertEqual(p.read_bytes(), before)

    def test_permanent_generator_and_reprojection_keep_corrected_hrefs(self):
        generator = (REPO / 'scripts/vip10_reader_content.py').read_text()
        for slug, label, _ in links.LINKS:
            self.assertIn(f"el('a', '{label}', href='/guides/{slug}/')", generator)
            self.assertNotIn('/editorials/' + slug + '/', generator)
        with tempfile.TemporaryDirectory() as d:
            public = Path(d) / 'public'
            source_fixture(public)
            result = subprocess.run(['python3', '-B', str(REPO / 'scripts/project-existing-current-record.py'),
                                     '--public-dir', str(public)], capture_output=True, text=True, cwd=REPO)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(links.integrate(public, check=True)['href_occurrences_changed'], 0)
            for relative in links.ROUTES:
                for _, _, old, new in links.pairs():
                    raw = (public / relative).read_bytes()
                    self.assertEqual(raw.count(old), 0)
                    self.assertEqual(raw.count(new), 1)

    def test_graph_resolves_existing_aliases_and_confirms_no_important_orphans(self):
        g = graphs.graph(REPO / 'public')
        self.assertEqual(g['indexable_current_orphans'], [])
        # Legitimate accepted owner archives add reachable pages. Pin the
        # minimum original coverage, not a frozen total that blocks publication.
        self.assertGreaterEqual(g['canonical_content_page_count'], 264)
        self.assertGreaterEqual(g['reachable_count'], 222)
        self.assertEqual(g['canonical_html_source_count'],
                         g['canonical_content_page_count'] + len(g['alias_source_pages']))
        self.assertEqual(g['reachable_count'], len(g['paths_from_root']))
        self.assertEqual(g['reachable_count'] + len(g['historical_orphans']),
                         g['canonical_content_page_count'])
        # Historical records accumulate independently of important current pages.
        # Keep the strict current-orphan assertion and graph accounting above.
        for route in g['historical_orphans']:
            self.assertTrue(g['nodes'][route]['historical'], route)
            self.assertNotIn(route, g['paths_from_root'])
        self.assertEqual(g['alias_source_pages'], {
            '/research/recordal-studies-and-trials/': '/research/observational-studies-and-trials/',
            '/verification-history/': '/verification-archive/'})
        for slug, _, _, _ in links.pairs():
            self.assertNotIn('/editorials/' + slug + '/', g['missing_local_anchor_targets'])
            self.assertIn('/guides/' + slug + '/', g['paths_from_root'])

    def test_pages_hook_repairs_reintroduced_known_links_without_touching_source(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            public = root / 'public'
            source_fixture(public)
            for relative in links.ROUTES:
                p = public / relative
                p.write_bytes(links.font_baseline_bytes(p.read_bytes(), relative))
            before = graphs.hashes(public)
            result = subprocess.run(['node', str(REPO / 'scripts/prepare-pages-tree.mjs'), str(public), str(root / 'pages')],
                                    capture_output=True, text=True, cwd=REPO)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(graphs.hashes(public), before)
            links.integrate(root / 'pages', check=True)
            receipt = json.loads((root / 'pages-deploy-receipt.json').read_text())
            self.assertEqual(receipt['current_route_guide_links']['href_occurrences_changed'], 4)

    def test_pages_preflight_preserves_previous_output_on_missing_target(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            public = root / 'public'
            source_fixture(public)
            (public / 'guides' / links.LINKS[0][0] / 'index.html').unlink()
            output = root / 'pages'
            output.mkdir()
            (output / 'keep').write_bytes(b'previous output')
            before = graphs.hashes(root)
            result = subprocess.run(['node', str(REPO / 'scripts/prepare-pages-tree.mjs'), str(public), str(output)],
                                    capture_output=True, text=True, cwd=REPO)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('guide link repair refused', result.stderr)
            self.assertEqual(graphs.hashes(root), before)

    def test_static_and_deploy_gates_keep_all_previous_font_and_seo_checks(self):
        for name in ['static-validate.yml', 'deploy-pages.yml']:
            text = (REPO / '.github/workflows' / name).read_text()
            for command in ['python3 -B scripts/test-current-guide-links.py',
                            'scripts/repair-current-guide-links.py --public-dir public --check',
                            'scripts/repair-current-guide-links.py --public-dir .pages-deploy --check',
                            'scripts/test-current-fonts.py', 'scripts/test-current-manus-analytics.py',
                            'scripts/validate-seo-snapshot.mjs']:
                self.assertIn(command, text)
        self.assertTrue(all((REPO / 'scripts/vip10-fonts' / p).exists() for p in
                            ['route-preservation.json', 'source-preservation.json', 'manifest.json']))


if __name__ == '__main__':
    unittest.main(verbosity=2)
