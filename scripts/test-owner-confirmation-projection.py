"""Offline regression tests; no merchant, SMTP, database or publication calls."""
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

from owner_confirmation_projection import (
    BASIS, MARKER, SCHEMA, Modules, load_owner_confirmation, project_owner_confirmation,
)
from vip10_current_metadata import font_baseline_bytes as metadata_baseline_bytes

ROOT = Path(__file__).resolve().parents[1]
CODE = json.loads((ROOT / 'public/owner-confirmation.json').read_text())['code']
ROUTES = ['index.html', CODE.lower() + '/index.html']


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def protected(public):
    folders = ['api', 'owner-records', 'observations', 'evidence', 'manus-storage']
    paths = [path for folder in folders for path in (public / folder).rglob('*') if path.is_file()]
    paths += [public / name for name in ['owner-publication-state.json', 'verification-feed.json', 'feed.xml'] if (public / name).exists()]
    return {str(path.relative_to(public)): digest(path) for path in paths}


class OwnerConfirmationTests(unittest.TestCase):
    def setUp(self):
        self.confirmation = load_owner_confirmation(ROOT / 'public', CODE)

    def test_exact_separate_provenance(self):
        self.assertEqual(self.confirmation['source'], 'owner_confirmation')
        self.assertEqual(self.confirmation['confirmation_date'], '2026-12-17')
        self.assertEqual(self.confirmation['time_zone'], 'America/Toronto')
        self.assertEqual(self.confirmation['basis'], BASIS)
        self.assertEqual(len(self.confirmation), 6)

    def test_primary_one_module_and_idempotent(self):
        for relative in ROUTES:
            html = (ROOT / 'public' / relative).read_text()
            self.assertEqual(project_owner_confirmation(html, self.confirmation, relative), html)
            self.assertEqual(len(Modules(html).modules), 1)
            self.assertEqual(html.count('id="owner-confirmation"'), 1)
            self.assertEqual(html.count('id="owner-confirmation-schema"'), 1)
            start, end = Modules(html).modules[0]
            self.assertIn(CODE + ': Verified at checkout</strong></p><p>Owner-confirmed on ', html[start:end])
            self.assertNotIn('Verified working at checkout</strong>', html[start:end])
            self.assertIn('December 17, 2026', html[start:end])
            self.assertIn('Latest retained checkout record', html[start:end])
            self.assertNotIn('Latest retained machine checkout record', html[start:end])
            self.assertIn('December 16, 2026', html[start:end])
            if CODE == 'GROWTH10':
                self.assertLess(html.index('id="owner-confirmation"'), html.index('id="root"'))

    def test_preserves_every_existing_html_byte(self):
        for relative in ROUTES:
            original = subprocess.check_output(['git', 'show', 'HEAD:public/' + relative], cwd=ROOT).decode()
            current = (ROOT / 'public' / relative).read_text()
            current = metadata_baseline_bytes(current.encode(), relative).decode()
            if 'id="vip10-current-webpage-schema"' in original:
                original = metadata_baseline_bytes(original.encode(), relative).decode()
            self.assertEqual(SCHEMA.sub('', MARKER.sub('', current)), SCHEMA.sub('', MARKER.sub('', original)))

    def test_claim_has_basis_not_new_checkout_proof(self):
        for relative in ROUTES:
            html = (ROOT / 'public' / relative).read_text()
            schema = json.loads(re.search(r'<script[^>]*id="owner-confirmation-schema"[^>]*>(.*?)</script>', html, re.S)[1])
            self.assertEqual(schema['@type'], 'Claim')
            self.assertIn('explicit owner confirmation', schema['text'])
            self.assertEqual(schema['temporalCoverage'], '2026-12-17')
            self.assertTrue(schema['citation'].endswith('/owner-confirmation.json'))
            for field in ['dateModified', 'datePublished', 'observed_at', 'runId', 'evidence_url', 'verifiedAt', 'reviewRating']:
                self.assertNotIn(field, schema)

    def test_rejects_fake_evidence_or_wrong_source(self):
        for update in [{'source': 'checkout'}, {'run_id': 'fake'}, {'evidence_url': '/fake.jpg'}, {'confirmation_date': '2026-02-30'}]:
            with tempfile.TemporaryDirectory() as temporary:
                public = Path(temporary)
                (public / 'owner-confirmation.json').write_text(json.dumps(self.confirmation | update))
                with self.assertRaises(ValueError):
                    load_owner_confirmation(public, CODE)

    def test_requires_exactly_one_primary_module(self):
        head = '<head><link rel="canonical" href="https://example.test/"></head>'
        module = '<section id="current-record"><p>December 9 machine history.</p></section>'
        for body in ['', module + module]:
            with self.assertRaises(ValueError):
                project_owner_confirmation(head + body, self.confirmation, 'index.html')
        self.assertEqual(project_owner_confirmation(head + module, None, 'index.html'), head + module)
        self.assertEqual(project_owner_confirmation(head + module, self.confirmation, 'verification-archive/index.html'), head + module)

    def test_existing_renderer_keeps_owner_status_and_protected_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            public = Path(temporary) / 'public'
            shutil.copytree(ROOT / 'public', public)
            before = protected(public)
            command = ([sys.executable, str(ROOT / 'scripts/project-current-checkout-copy.py'), str(public)]
                       if CODE == 'GROWTH10' else
                       [sys.executable, str(ROOT / 'scripts/project-existing-current-record.py'), '--public-dir', str(public)])
            subprocess.run(command, cwd=ROOT, check=True, capture_output=True, text=True)
            # The publication workflow reapplies this reviewed public projection after
            # the retained machine-record renderer has synchronized its aliases.
            for relative in ROUTES:
                path = public / relative
                projected = project_owner_confirmation(path.read_text(), self.confirmation, relative)
                path.write_text(projected)
            self.assertEqual(protected(public), before)
            for relative in ROUTES:
                html = (public / relative).read_text()
                self.assertEqual(len(Modules(html).modules), 1)
                self.assertEqual(html.count('id="owner-confirmation"'), 1)
                self.assertIn('datetime="2026-12-17"', html)
                self.assertIn('December 16, 2026', html)
                self.assertIn('data-source="owner_confirmation"', html)

    def test_sanitized_build_preserves_owner_source_and_machine_history(self):
        with tempfile.TemporaryDirectory() as temporary:
            out = Path(temporary) / 'pages'
            before = protected(ROOT / 'public')
            subprocess.run(['node', str(ROOT / 'scripts/prepare-pages-tree.mjs'), str(ROOT / 'public'), str(out)],
                           cwd=ROOT, check=True, capture_output=True, text=True)
            self.assertEqual(protected(ROOT / 'public'), before)
            self.assertEqual(json.loads((out / 'owner-confirmation.json').read_text()), self.confirmation)
            source = json.loads((ROOT / 'public/api/current-record.json').read_text())
            deployed = json.loads((out / 'api/current-record.json').read_text())
            self.assertEqual(deployed['observed_at'], source['observed_at'])
            self.assertTrue(deployed['observed_at'].startswith('2026-12-16T'))
            self.assertEqual(deployed['record_reference'], source['record_reference'])
            self.assertNotIn('source', deployed)
            self.assertNotIn('confirmation_date', deployed)
            self.assertEqual(json.loads((out / 'api/current-record.json').read_text()), deployed)
            for relative in ROUTES:
                html = (out / relative).read_text()
                self.assertEqual(len(Modules(html).modules), 1)
                self.assertEqual(html.count('id="owner-confirmation"'), 1)
                self.assertIn('December 17, 2026', html)
                self.assertIn('December 16, 2026', html)


if __name__ == '__main__':
    unittest.main(verbosity=2)
