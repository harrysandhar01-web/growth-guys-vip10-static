#!/usr/bin/env python3
"""Offline regressions for four-route exact-response VIP10 font integration."""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name('self-host-current-fonts.py')
spec = importlib.util.spec_from_file_location('current_fonts', SCRIPT)
fonts = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fonts)
REPO = SCRIPT.parent.parent
link_spec = importlib.util.spec_from_file_location('current_guide_links', SCRIPT.with_name('repair-current-guide-links.py'))
guide_links = importlib.util.module_from_spec(link_spec)
link_spec.loader.exec_module(guide_links)

display_spec = importlib.util.spec_from_file_location('current_display', SCRIPT.with_name('repair-vip10-technical-display.py'))
display = importlib.util.module_from_spec(display_spec)
display_spec.loader.exec_module(display)
from vip10_current_metadata import font_baseline_bytes as metadata_baseline_bytes


from vip10_presentation_baseline import editorial_baseline_bytes, removed_owner_baseline_bytes


def font_baseline_bytes(raw, relative):
    if relative == 'editorial-publications.json':
        # Verify the observed addition separately, then check the entire prior ledger.
        ledger = json.loads(raw)
        event = ledger['publications'].pop()
        if fonts.digest(json.dumps(event, sort_keys=True).encode()) != 'ce32fc729dfd5d7c7fdc85d11a2fdc6a69461746d1881f447c732f0011f440ca':
            raise ValueError('daily_review_event_changed')
        raw = (json.dumps(ledger, indent=2, ensure_ascii=False) + '\n').encode()
    if relative == 'guides/index.html':
        # Reverse only the published Dec 18 link before checking the original digest.
        link = (b'<!-- DAILY_REVIEW_GUIDE_LINK --><p><a href="/guides/daily-code-review/">'
                b'The VIP10 daily code review explained</a></p><!-- DAILY_REVIEW_GUIDE_LINK_END -->')
        if raw.count(link + b'</main>') != 1:
            raise ValueError('daily_review_link_missing_or_moved')
        raw = raw.replace(link, b'', 1)
    raw = removed_owner_baseline_bytes(raw, relative)
    raw = metadata_baseline_bytes(raw, relative)
    raw = display.font_baseline_bytes(raw, relative)
    return editorial_baseline_bytes(guide_links.font_baseline_bytes(raw, relative), relative)


# Owner publication eff43ab/0a5e5e3 legitimately regenerated these mutable
# outputs after the font snapshot. All accepted records and evidence retain
# the original hash checks; this allowlist never includes their paths.
LIVE_PUBLICATION_OUTPUTS = frozenset([
    'operations/indexnow/config.json', 'public/api/verification-feed.json',
    'public/deployment-manifest.json', 'public/feed.xml', 'public/sitemap.xml',
    'public/static-route-map.json', 'public/verification-archive/index.html',
    'public/verification-feed.json',
    # Authenticated intake is a mutable request, not an original evidence record.
    # The current byte-nonmutation test below still protects it during font work.
    'operations/manual-cart-observation.json',
    'public/api/current-record', 'public/api/current-record.json',
    'public/current-record.json', 'public/owner-records/current.json',
    'public/api/variants/index.html', 'public/api/verification-history.json',
    'public/api/evidence-index.json', 'public/api/checkout-confirmation.json',
    'public/llms.txt', 'public/owner-publication-state.json',
])


def mutable_current_pages():
    return {p.relative_to(REPO).as_posix() for p in (REPO / 'public').rglob('*.html')
            if not p.relative_to(REPO / 'public').parts[0] in
            {'owner-records', 'verification-archive', 'evidence', 'observations'}
            and b'data-verification-date=' in p.read_bytes()}


def hashes(root):
    return {p.relative_to(root).as_posix(): fonts.digest(p.read_bytes())
            for p in root.rglob('*') if p.is_file() and not p.is_symlink()}


def fixture(root, original=True):
    public = root / 'public'
    shutil.copytree(REPO / 'public/assets/fonts/vip10', public / 'assets/fonts/vip10')
    _, _, tags = fonts.provenance()
    for route in fonts.CURRENT_ROUTES:
        p = public / route
        p.parent.mkdir(parents=True, exist_ok=True)
        content = (b'\xef\xbb\xbf<!doctype html>\r\n<head>' + b'\r\n'.join(t.encode() for t in tags[route]) +
                   b'</head><body><a href="https://example.invalid/no-navigation">VIP10</a>' +
                   'Café · CAD 36.00 · December 16, 2026 · Café'.encode() +
                   b'<script src="/native.js">const code="VIP10";</script></body>\r\n')
        p.write_bytes(content if original else fonts.project(content, route)[0])
    for relative in ['archive/2026-10-18/index.html', 'verification-history/index.html',
                     'owner-records/accepted/index.html', 'evidence/accepted/proof.html',
                     'guides/index.html', 'growth10/index.html', 'About/index.html']:
        p = public / relative
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
    # Existing Pages sanitization retains evidence only when referenced by an
    # accepted projection root; authorize this synthetic record normally.
    (public / 'verification-feed.json').write_text(json.dumps({'evidence_url': '/evidence/accepted/proof.html'}) + '\n')
    return public


class CurrentFontTests(unittest.TestCase):
    def test_exact_original_faces_and_binary_hashes_preserved(self):
        manifest = fonts.validate_assets(REPO / 'public')
        self.assertEqual(manifest['faces'], 26)
        self.assertEqual(len(manifest['binaries']), 8)
        self.assertEqual(sum(b['bytes'] for b in manifest['binaries']), 160308)
        self.assertEqual(manifest['coverage']['returned_families'], ['DM Sans', 'JetBrains Mono'])
        self.assertEqual(manifest['coverage']['omitted_by_exact_upstream_response'], ['Playfair Display'])
        self.assertEqual(len(manifest['licenses']), 3)
        original = (fonts.PROVENANCE / 'google-original.css').read_bytes()
        local = (REPO / 'public' / manifest['css']['path']).read_bytes()
        for row in manifest['binaries']:
            local = local.replace(('/' + row['path']).encode(), row['url'].encode())
        # Stronger than parsing faces: all declarations, unicode ranges, comments,
        # weight, style, display, order, and original subset faces are byte-identical.
        self.assertEqual(local, original)
        self.assertEqual(len({r['url'] for r in manifest['binaries']}), 8)
        self.assertEqual(len({r['path'] for r in manifest['binaries']}), 8)

    def test_current_source_single_local_link_and_non_font_bytes_preserved(self):
        receipt = fonts.integrate(REPO / 'public', dry_run=True, check=True)
        self.assertEqual(receipt['external_tags_before'], 0)
        # Test the actual original font integration receipt, before its later
        # owner-confirmation projection. Neither retained manifest is rewritten.
        fixture_repo = Path(__file__).resolve().parents[1]
        original = json.loads(subprocess.check_output(['git', 'show',
            '15c7acf:scripts/vip10-fonts/route-preservation.json'], cwd=fixture_repo))
        rows = original['files']
        for row in rows:
            raw = (REPO / 'public' / row['path']).read_bytes()
            self.assertEqual(raw, (Path(__file__).resolve().parents[1] / 'public' / row['path']).read_bytes(), row['path'])
            self.assertEqual(raw.count(fonts.LOCAL_LINK), 1)
            self.assertNotIn(b'fonts.googleapis.com', raw)
            self.assertNotIn(b'fonts.gstatic.com', raw)
            # The original full-byte receipt remains tested against its own
            # immutable Git fixture, never a later legitimate current record.
            current_raw = raw
            projected, removed = fonts.project(current_raw, row['path'])
            self.assertEqual(projected, current_raw)
            self.assertEqual(removed, [])
            if not (REPO / '.git').exists():
                continue
            base = original['base_revision']
            raw = subprocess.check_output(['git','show',base+':public/'+row['path']], cwd=fixture_repo)
            raw = fonts.project(raw, row['path'])[0]
            # Every byte reaches the original full hash and length gates.
            self.assertEqual(fonts.digest(raw), row['after_sha256'])
            self.assertEqual(len(raw), row['after_bytes'])
            nonfont = raw.replace(fonts.LOCAL_LINK, b'')
            self.assertEqual(fonts.digest(nonfont), row['non_font_sha256'])
            self.assertEqual(len(nonfont), row['non_font_bytes'])

    def test_all_noncurrent_public_evidence_and_accepted_source_preserved(self):
        manifest = json.loads((fonts.PROVENANCE / 'source-preservation.json').read_text())
        self.assertTrue(manifest['files'])
        for relative, row in manifest['files'].items():
            # Do not repin historical font evidence to match a newer publication;
            # prove current generated-output non-mutation below instead.
            if relative in LIVE_PUBLICATION_OUTPUTS:
                continue
            if relative.startswith('public/') and relative.endswith('/index.html') and not relative.startswith(('public/owner-records/','public/verification-archive/','public/evidence/','public/observations/')):
                live=(REPO/relative).read_bytes()
                if b'data-verification-date=' in live:
                    # Mutable current projection: font integration must leave
                    # the entire present-day page byte-identical; the historical
                    # accepted records/images below still use pinned hashes.
                    if relative.removeprefix('public/') in fonts.CURRENT_ROUTES:
                        self.assertEqual(fonts.project(live,relative.removeprefix('public/'))[0],live)
                    continue
            p = REPO / relative
            self.assertTrue(p.is_file(), relative)
            raw = font_baseline_bytes(p.read_bytes(), relative.removeprefix('public/')) if relative.startswith('public/') else p.read_bytes()
            self.assertEqual(fonts.digest(raw), row['sha256'], relative)
            self.assertEqual(len(raw), row['bytes'], relative)

    def test_current_publication_outputs_preserved_without_repinning_history(self):
        current = {relative: (REPO / relative).read_bytes()
                   for relative in LIVE_PUBLICATION_OUTPUTS | mutable_current_pages()}
        historical = (fonts.PROVENANCE / 'source-preservation.json').read_bytes()
        self.assertIsInstance(json.loads(current['operations/indexnow/config.json']), dict)
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            public = fixture(root)
            for relative, raw in current.items():
                p = root / relative
                p.parent.mkdir(parents=True, exist_ok=True)
                p.write_bytes(raw)
            for _ in range(2):
                fonts.integrate(public)
                for relative, raw in current.items():
                    self.assertEqual((root / relative).read_bytes(), raw, relative)
        self.assertEqual((fonts.PROVENANCE / 'source-preservation.json').read_bytes(), historical)

    def test_projection_preserves_bom_unicode_crlf_every_other_byte_and_idempotence(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            public = fixture(root)
            before = {p: p.read_bytes() for p in public.rglob('*') if p.is_file()}
            receipt = fonts.integrate(public)
            self.assertEqual(receipt['external_tags_before'], 20)
            self.assertEqual(sum(r['removed_preloads'] for r in receipt['files']), 8)
            self.assertEqual(sum(r['removed_preconnects'] for r in receipt['files']), 8)
            for p, raw in before.items():
                relative = p.relative_to(public).as_posix()
                if relative not in fonts.CURRENT_ROUTES:
                    self.assertEqual(p.read_bytes(), raw, relative)
                else:
                    projected, removed = fonts.project(raw, relative)
                    self.assertEqual(p.read_bytes(), projected)
                    for tag in removed:
                        raw = raw.replace(tag, b'')
                    self.assertEqual(projected.replace(fonts.LOCAL_LINK, b''), raw)
            state = hashes(public)
            again = fonts.integrate(public)
            self.assertEqual(again['external_tags_before'], 0)
            self.assertEqual(hashes(public), state)

    def test_dry_run_changes_no_bytes(self):
        with tempfile.TemporaryDirectory() as d:
            public = fixture(Path(d))
            before = hashes(public)
            self.assertEqual(fonts.integrate(public, dry_run=True)['external_tags_before'], 20)
            self.assertEqual(hashes(public), before)
            with self.assertRaises(ValueError):
                fonts.integrate(public, check=True)
            self.assertEqual(hashes(public), before)

    def test_missing_corrupt_or_symlink_asset_fails_before_any_route_write(self):
        manifest, _, _ = fonts.provenance()
        for row in [manifest['css'], *manifest['binaries'], *manifest['licenses']]:
            for fault in ['missing', 'corrupt', 'symlink']:
                with self.subTest(path=row['path'], fault=fault), tempfile.TemporaryDirectory() as d:
                    public = fixture(Path(d))
                    p = public / row['path']
                    if fault == 'corrupt':
                        p.write_bytes(p.read_bytes() + b'corruption')
                    elif fault == 'symlink':
                        target = p.with_name('external-asset')
                        p.rename(target)
                        p.symlink_to(target)
                    else:
                        p.unlink()
                    state = hashes(public)
                    with self.assertRaises((OSError, ValueError)):
                        fonts.integrate(public)
                    self.assertEqual(hashes(public), state)

    def test_missing_or_symlink_route_and_asset_ancestors_fail_closed(self):
        for relative in [*fonts.CURRENT_ROUTES, 'assets/fonts/vip10']:
            for fault in ['missing', 'symlink']:
                with self.subTest(path=relative, fault=fault), tempfile.TemporaryDirectory() as d:
                    root = Path(d)
                    public = fixture(root)
                    p = public / relative
                    if fault == 'symlink':
                        target = root / 'outside'
                        p.rename(target)
                        p.symlink_to(target, target_is_directory=target.is_dir())
                    elif p.is_dir():
                        shutil.rmtree(p)
                    else:
                        p.unlink()
                    state = hashes(root)
                    with self.assertRaises((OSError, ValueError)):
                        fonts.integrate(public)
                    self.assertEqual(hashes(root), state)

    def test_no_partial_write_for_unknown_duplicate_or_comment_font_markup(self):
        with tempfile.TemporaryDirectory() as d:
            public = fixture(Path(d))
            p = public / fonts.CURRENT_ROUTES[-1]
            original = p.read_bytes()
            variants = [original.replace(b'display=swap', b'display=block'),
                        original + fonts.LOCAL_LINK,
                        original.replace(b'<link rel="preconnect"', b'<link href="/other" rel="preconnect"', 1),
                        original.replace(b'<link rel="preconnect" href="https://fonts.googleapis.com"/>', b''),
                        b'<!--' + original + b'-->',
                        b'<script>const html=' + original + b';</script>']
            for raw in variants:
                p.write_bytes(raw)
                before = hashes(public)
                with self.assertRaises(ValueError):
                    fonts.integrate(public)
                self.assertEqual(hashes(public), before)

    def test_public_root_symlinks_nonfiles_and_cli_fail_closed(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d)
            public = fixture(root)
            (root / 'alias').symlink_to(public, target_is_directory=True)
            for location in [root / 'alias', public / 'index.html', root / 'missing']:
                before = hashes(root)
                result = subprocess.run(['python3', '-B', str(SCRIPT), '--public-dir', str(location)],
                                        capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('font integration refused:', result.stderr)
                self.assertEqual(hashes(root), before)

    def test_pages_and_deploy_hook_project_original_and_leave_source_untouched(self):
        for script in ['prepare-pages-tree.mjs', 'sanitize-automated-checkout-tree.mjs']:
            with self.subTest(script=script), tempfile.TemporaryDirectory() as d:
                root = Path(d)
                public = fixture(root)
                before = hashes(public)
                result = subprocess.run(['node', str(REPO / 'scripts' / script), str(public), str(root / 'pages')],
                                        cwd=REPO, capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(hashes(public), before)
                fonts.integrate(root / 'pages', dry_run=True, check=True)
                for relative, digest in before.items():
                    if relative not in fonts.CURRENT_ROUTES:
                        self.assertEqual(fonts.digest((root / 'pages' / relative).read_bytes()), digest)
                receipt = json.loads((root / 'pages-deploy-receipt.json').read_text())
                self.assertEqual(receipt['current_route_fonts']['external_tags_before'], 20)

    def test_pages_preflight_rejects_missing_or_symlink_asset_before_copy_or_deletion(self):
        for fault in ['missing', 'symlink', 'corrupt', 'route_missing']:
            with self.subTest(fault=fault), tempfile.TemporaryDirectory() as d:
                root = Path(d)
                public = fixture(root)
                p = public / 'assets/fonts/vip10/fonts.css'
                if fault == 'missing':
                    p.unlink()
                elif fault == 'symlink':
                    target = root / 'css'
                    p.rename(target)
                    p.symlink_to(target)
                elif fault == 'corrupt':
                    p.write_bytes(b'corrupt')
                else:
                    (public / fonts.CURRENT_ROUTES[-1]).unlink()
                output = root / 'pages'
                output.mkdir()
                (output / 'keep').write_bytes(b'existing-output-must-survive')
                before = hashes(root)
                result = subprocess.run(['node', str(REPO / 'scripts/prepare-pages-tree.mjs'), str(public), str(output)],
                                        cwd=REPO, capture_output=True, text=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(hashes(root), before)

    def test_both_workflows_keep_existing_gates_and_require_font_tests(self):
        for name in ['static-validate.yml', 'deploy-pages.yml']:
            raw = (REPO / '.github/workflows' / name).read_text()
            for command in ['python3 -B scripts/test-current-fonts.py',
                            'scripts/self-host-current-fonts.py --public-dir public --check',
                            'scripts/self-host-current-fonts.py --public-dir .pages-deploy --check',
                            'scripts/test-current-manus-analytics.py', 'scripts/validate-seo-snapshot.mjs']:
                self.assertIn(command, raw)
            self.assertLess(raw.index('test-current-fonts.py'), raw.index('public .pages-deploy'))
        raw = (REPO / '.github/workflows/static-validate.yml').read_text()
        self.assertIn('node scripts/test-current-fonts-browser.mjs .pages-deploy', raw)
        prepare = (REPO / 'scripts/prepare-pages-tree.mjs').read_text()
        self.assertLess(prepare.index("'--dry-run'"), prepare.index('fs.rmSync(destination'))
        self.assertIn('current_route_fonts: currentFonts', prepare)

    def test_existing_browser_receipt_adds_actual_font_evidence_without_replacing_checks(self):
        raw = (REPO / 'scripts/verify-production-browser.mjs').read_text()
        for text in ['export async function recordFontEvidence', 'document.fonts.ready',
                     'fontFaceSetStatus: document.fonts.status', 'faces: [...document.fonts]',
                     "performance.getEntriesByType('resource')", 'localResources:',
                     'googleFontAttemptCount', 'blockedGoogleFontAttempts', 'extended, fontEvidence',
                     "const failed = receipt.checks.filter(x => x.extended.counts.failures > 0)",
                     "if (copied !== code) throw Error('public_browser_copy_code_mismatch')",
                     "if (data.overflow) throw Error('public_browser_horizontal_overflow:",
                     "['mobile', { width: 390, height: 844 }]", "['desktop', { width: 1440, height: 1000 }]"]:
            self.assertIn(text, raw)
        detector = (REPO / 'scripts/test-production-browser-isolated.mjs').read_text()
        self.assertIn('assertions: 14', detector)
        proof = (REPO / 'scripts/test-current-fonts-browser.mjs').read_text()
        for text in ['assert.equal(receipt.checks.length, 8)', 'CSS.getPlatformFontsForNode',
                     'face.status === \'loaded\'', 'font.isCustomFont',
                     'assert.equal(fontEvidence.googleFontAttemptCount, 0',
                     "return intercepted.abort('blockedbyclient')", 'routeWebSocket',
                     'assert.equal(response.sha256, pinned.sha256)']:
            self.assertIn(text, proof)


if __name__ == '__main__':
    unittest.main(verbosity=2)
