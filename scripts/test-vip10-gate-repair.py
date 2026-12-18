#!/usr/bin/env python3
"""Offline full-byte gate and five-head metadata regressions; no browser/network."""
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

import vip10_current_metadata as metadata
from vip10_presentation_baseline import editorial_baseline_bytes, removed_owner_baseline_bytes

ROOT = Path(__file__).resolve().parents[1]
BASE = '3dc0efa3900d6b239787b64a3e00fe95af7a42d3'
spec = importlib.util.spec_from_file_location('font_gate', ROOT / 'scripts/test-current-fonts.py')
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


def prior(relative):
    return subprocess.check_output(['git', 'show', BASE + ':public/' + relative], cwd=ROOT)


def hashes(root):
    return {p.relative_to(root).as_posix(): sha256(p.read_bytes()).hexdigest()
            for p in root.rglob('*') if p.is_file()}


class GateRepairTests(unittest.TestCase):
    def test_five_metadata_heads_only_exact_inverse_and_no_false_events(self):
        for relative in metadata.ROUTES:
            raw = (ROOT / 'public' / relative).read_bytes()
            self.assertEqual(editorial_baseline_bytes(metadata.font_baseline_bytes(removed_owner_baseline_bytes(raw, relative), relative), relative), prior(relative), relative)
            self.assertEqual(editorial_baseline_bytes(removed_owner_baseline_bytes(raw, relative), relative).split(b'</head>', 1)[1], prior(relative).split(b'</head>', 1)[1])
            self.assertEqual(metadata.project(raw, relative), raw)
            schema = json.loads(re.search(rb'id="vip10-current-webpage-schema">(.*?)</script>', raw)[1])
            self.assertEqual(schema, metadata.webpage(relative))
            self.assertEqual(set(schema), {'@context', '@type', '@id', 'url', 'name', 'inLanguage'})
            self.assertEqual(schema['@type'], 'WebPage')
            self.assertEqual(metadata.Head(raw).meta['og:image'], [metadata.IMAGE])
            self.assertEqual(metadata.Head(raw).meta['og:site_name'], [metadata.SITE_NAME])
        self.assertEqual(metadata.integrate(ROOT / 'public', check=True)['changed_files'], [])

    def test_owner_pins_and_original_source_receipts_not_repinned(self):
        for relative in ['route-preservation.json', 'source-preservation.json', 'manifest.json']:
            path = ROOT / 'scripts/vip10-fonts' / relative
            if path.exists():
                owner = subprocess.check_output(['git', 'show', '9c14c69:scripts/vip10-fonts/' + relative], cwd=ROOT)
                self.assertEqual(path.read_bytes(), owner)

    def test_actual_full_font_gates_reject_unrelated_html_and_record_mutations(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            for folder in ['public', 'evidence', 'operations']:
                shutil.copytree(ROOT / folder, root / folder)
            original_root = gate.REPO
            gate.REPO = root
            try:
                tests = gate.CurrentFontTests()
                current = tests.test_current_source_single_local_link_and_non_font_bytes_preserved
                protected = tests.test_all_noncurrent_public_evidence_and_accepted_source_preserved
                current()
                protected()
                mutations = [
                    ('index.html', b'<title>', b'<title>Unrelated ', current),
                    ('vip10/index.html', b'CAD 311.60 displayed total', b'CAD 311.61 displayed total', current),
                    ('how-we-verify/index.html', b'<body', b'<body data-unrelated="mutation"', current),
                    ('does-vip10-work/index.html', b'<title>', b'<title>Unrelated ', protected),
                    ('editorials/coupon-aggregators-vs-dated-cart-records/index.html', b'<title>', b'<title>Unrelated ', protected),
                    ('owner-records/vip10-checkout-20261216052600-49727167244/record.json', b'311.60', b'311.61', protected),
                ]
                for relative, old, new, check in mutations:
                    with self.subTest(relative=relative):
                        path = root / 'public' / relative
                        raw = path.read_bytes()
                        self.assertIn(old, raw)
                        path.write_bytes(raw.replace(old, new, 1))
                        try:
                            with self.assertRaises(AssertionError):
                                check()
                        finally:
                            path.write_bytes(raw)
            finally:
                gate.REPO = original_root

    def test_corrected_notes_links_owner_labels_are_required_not_merely_allowed(self):
        display = gate.display
        replacements = [
            ('index.html', display.projector.SCREENSHOT_LIMITATION_NOTE.encode(), display.OLD_NOTE.encode()),
            ('vip10/index.html', b'</head>', b'<script id="owner-confirmation-schema"></script></head>'),
            ('index.html', b'</head>', b'<script id="owner-confirmation-schema"></script></head>'),
            ('does-vip10-work/index.html', display.projector.SCREENSHOT_LIMITATION_NOTE.encode(), display.OLD_NOTE.encode()),
            ('editorials/why-a-discount-code-result-can-change/index.html', b'<a href="/guides/reading-lab-reports/">Lab Report Guide</a>', b'<a href="/janoshik-archives">Janoshik Archives</a>'),
        ]
        for relative, new, old in replacements:
            with self.subTest(relative=relative, signature=new):
                raw = (ROOT / 'public' / relative).read_bytes()
                self.assertIn(new, raw)
                with self.assertRaises(ValueError):
                    gate.font_baseline_bytes(raw.replace(new, old, 1), relative)

    def test_metadata_missing_duplicate_changed_or_moved_fails_strict_inverse(self):
        for relative in metadata.ROUTES:
            raw = (ROOT / 'public' / relative).read_bytes()
            addition = metadata.bundle(relative)
            variants = [raw.replace(addition, b'', 1), raw.replace(addition, addition * 2, 1),
                        raw.replace(addition, addition.replace(b'WebPage', b'ClaimReview'), 1),
                        raw.replace(addition, addition.replace(b'en-CA', b'en-US'), 1),
                        raw.replace(addition, b'', 1).replace(b'<body', addition + b'<body', 1)]
            for variant in variants:
                with self.subTest(relative=relative), self.assertRaises(ValueError):
                    metadata.font_baseline_bytes(variant, relative)
        arbitrary = b'<!doctype html><head></head><body>Unrelated\r\n</body>'
        self.assertEqual(gate.font_baseline_bytes(arbitrary, 'owner-records/historical/index.html'), arbitrary)

    def test_metadata_preflight_failures_do_not_partially_write(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            public = root / 'public'
            shutil.copytree(ROOT / 'public', public)
            image = public / metadata.IMAGE_PATH
            raw = image.read_bytes()
            image.write_bytes(b'not an image')
            before = hashes(public)
            with self.assertRaises(ValueError):
                metadata.integrate(public)
            self.assertEqual(hashes(public), before)
            image.write_bytes(raw)
            detail = public / next(reversed(metadata.ROUTES))
            raw = detail.read_bytes()
            detail.write_bytes(raw.replace(b'</head>', b'', 1))
            before = hashes(public)
            with self.assertRaises(ValueError):
                metadata.integrate(public)
            self.assertEqual(hashes(public), before)

    def test_renderer_preserves_neutral_schema_and_rejects_date_injection(self):
        record = json.loads((ROOT / 'public/current-record.json').read_text())
        state = json.loads((ROOT / 'public/owner-publication-state.json').read_text())
        for relative in metadata.ROUTES:
            projection = gate.display.projector.Projection(record, state, relative)
            schema = metadata.webpage(relative)
            self.assertEqual(projection.structured(schema), schema)
            with self.assertRaises(ValueError):
                projection.structured(schema | {'dateModified': '2026-12-17'})
            if not relative.startswith('owner-records/'):
                raw = (ROOT / 'public' / relative).read_text()
                projected = projection.html(raw)
                self.assertIn(metadata.bundle(relative).decode(), projected)
                self.assertEqual(projection.html(projected), projected)


if __name__ == '__main__':
    unittest.main(verbosity=2)
