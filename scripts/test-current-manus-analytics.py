#!/usr/bin/env python3
"""Isolated, network-free regression tests for current-route analytics cleanup."""

from collections import Counter
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("remove-current-manus-analytics.py")
spec = importlib.util.spec_from_file_location("analytics_cleanup", SCRIPT)
cleanup_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cleanup_module)
URL = "https://manus-analytics.com/umami"
VIP_URL = "https://manus-analytics.com/script.js"
LOADER = f'<script defer src="{URL}" data-website-id="original"></script>'.encode()


def hashes(root):
    return {p.relative_to(root).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob("*") if p.is_file()}


def fixture(root, site="growth10", body=None):
    if body is None:
        body = b'<!doctype html>\r\n' + LOADER + b'\r\n<script src="/app.js"></script>\r\n'
    for route in cleanup_module.CURRENT_ROUTES[site]:
        path = root / "public" / route
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(body)
    # Even a known loader in evidence, an archive, or another current route is
    # outside the selected four-route scope and must be byte-identical.
    for relative in ("public/archive/2026-10-18/index.html", "evidence/original.html",
                     "source-inventory/original.html", "public/guides/index.html",
                     "public/another-current-route/index.html", "public/app.js"):
        path = root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'preserved\r\n' + LOADER)


class CurrentAnalyticsTests(unittest.TestCase):
    def test_exact_known_sources_only_and_retained_other_scripts(self):
        decoys = [
            "http://manus-analytics.com/umami",
            "https://manus-analytics.com/umami?variant=1",
            "https://manus-analytics.com/umami/",
            "https://manus-analytics.com/script.js#fragment",
            "https://manus-analytics.com/other.js",
            "https://manus-analytics.com.evil.invalid/umami",
            "https://evil.invalid/manus-analytics.com/umami",
            "//manus-analytics.com/umami",
            "https://manus.im/analytics.js",
            "https://manus.im/app.js",
            "/app.js",
        ]
        retained = '\r\n'.join(f'<script src="{url}"></script>' for url in decoys)
        retained += '\r\n<script>const url="https://manus-analytics.com/umami";</script>'
        retained += '\r\n<script src="/app.js">const tag=\'<script src="https://manus-analytics.com/umami"></script>\';</script>'
        retained += '\r\n<!-- <script src="https://manus-analytics.com/umami"></script> -->'
        retained += '\r\n<script src="https://manus-analytics.com/umami" src="/app.js"></script>'
        known = (f'<SCRIPT\r\n defer SRC=\'{URL}\' data-id="x>y"></SCRIPT >'
                 f'<script nonce="kept-elsewhere" src="{VIP_URL}"></script>')
        raw = b'\xef\xbb\xbf' + retained.encode() + known.encode() + b'\r\n\xc3\xa9\xff'
        after, counts = cleanup_module.strip_analytics(raw)
        self.assertEqual(after, b'\xef\xbb\xbf' + retained.encode() + b'\r\n\xc3\xa9\xff')
        self.assertEqual(counts, {VIP_URL: 1, URL: 1})
        self.assertEqual(cleanup_module.strip_analytics(after), (after, {}))

    def test_no_script_and_incomplete_tag_are_not_changed(self):
        for raw in (b'plain content', b'<script src="https://manus-analytics.com/umami">',
                    b'<div data-src="https://manus-analytics.com/umami"></div>'):
            self.assertEqual(cleanup_module.strip_analytics(raw), (raw, {}))

    def test_only_four_routes_change_archives_and_all_other_files_survive(self):
        for site in cleanup_module.CURRENT_ROUTES:
            with self.subTest(site=site), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                fixture(root, site)
                before = hashes(root)
                originals = {route: (root / "public" / route).read_bytes()
                             for route in cleanup_module.CURRENT_ROUTES[site]}
                receipt = cleanup_module.cleanup(root, site)
                after = hashes(root)
                changed = {name for name in before if before[name] != after[name]}
                self.assertEqual(set(before), set(after))
                self.assertEqual(changed, {"public/" + route for route in originals})
                self.assertEqual(receipt["removed_references"], 4)
                self.assertEqual(receipt["analytics_urls"], {URL: 4})
                for route, original in originals.items():
                    self.assertEqual((root / "public" / route).read_bytes(), original.replace(LOADER, b''))
                second = cleanup_module.cleanup(root, site)
                self.assertEqual(second["removed_references"], 0)
                self.assertTrue(all(row["status"] == "not_changed" for row in second["files"]))
                self.assertEqual(hashes(root), after)

    def test_dry_run_and_cli(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture(root)
            before = hashes(root)
            process = subprocess.run([sys.executable, str(SCRIPT), "--root", str(root),
                                      "--site", "growth10", "--dry-run"],
                                     check=True, capture_output=True, text=True)
            receipt = json.loads(process.stdout)
            self.assertEqual(receipt["removed_references"], 4)
            self.assertTrue(all(row["status"] == "would_change" for row in receipt["files"]))
            self.assertEqual(hashes(root), before)

    def test_missing_route_fails_before_any_write(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture(root)
            (root / "public/about/index.html").unlink()
            before = hashes(root)
            with self.assertRaises(OSError):
                cleanup_module.cleanup(root, "growth10")
            self.assertEqual(hashes(root), before)

    def test_symlink_target_or_route_directory_is_refused(self):
        for directory_link in (False, True):
            with self.subTest(directory_link=directory_link), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                fixture(root)
                original = root / "public/about/index.html"
                external = root / "outside"
                external.mkdir()
                external_file = external / "index.html"
                external_file.write_bytes(LOADER)
                original.unlink()
                if directory_link:
                    original.parent.rmdir()
                    original.parent.symlink_to(external, target_is_directory=True)
                else:
                    original.symlink_to(external_file)
                before = hashes(root)
                with self.assertRaises(ValueError):
                    cleanup_module.cleanup(root, "growth10")
                self.assertEqual(hashes(root), before)

    def test_public_symlink_is_refused(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture(root)
            (root / "public").rename(root / "saved-public")
            (root / "public").symlink_to(root / "saved-public", target_is_directory=True)
            before = hashes(root)
            with self.assertRaises(ValueError):
                cleanup_module.cleanup(root, "growth10")
            self.assertEqual(hashes(root), before)

    def test_invalid_site_is_refused(self):
        with self.assertRaises(ValueError):
            cleanup_module.cleanup(Path.cwd(), "other-site")

    def test_existing_repo_routes_in_temporary_copy(self):
        repo = SCRIPT.parent.parent
        if (repo / "public/growth10/index.html").exists():
            site = "growth10"
        elif (repo / "public/vip10/index.html").exists():
            site = "vip10"
        else:
            self.skipTest("no repo snapshot available; fixture regression still applies")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture(root, site)
            expected = {}
            totals = Counter()
            for route in cleanup_module.CURRENT_ROUTES[site]:
                raw = (repo / "public" / route).read_bytes()
                (root / "public" / route).write_bytes(raw)
                after, counts = cleanup_module.strip_analytics(raw)
                expected[route] = after
                totals.update(counts)
            before = hashes(root)
            receipt = cleanup_module.cleanup(root, site)
            self.assertEqual(receipt["analytics_urls"], dict(sorted(totals.items())))
            for route, raw in expected.items():
                self.assertEqual((root / "public" / route).read_bytes(), raw)
            after = hashes(root)
            for name in before:
                if name not in {"public/" + route for route in expected}:
                    self.assertEqual(before[name], after[name])
            self.assertEqual(cleanup_module.cleanup(root, site)["removed_references"], 0)
            self.assertEqual(hashes(root), after)


class DirectPublicAnalyticsTests(unittest.TestCase):
    def cli(self, *arguments):
        return subprocess.run([sys.executable, '-B', str(SCRIPT), *map(str, arguments)],
                              capture_output=True, text=True)

    def test_direct_public_directory_preserves_bytes_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture(root, 'vip10')
            before = hashes(root)
            receipt = cleanup_module.cleanup(None, 'vip10', public_dir=root / 'public')
            self.assertEqual(receipt['removed_references'], 4)
            self.assertEqual([row['path'] for row in receipt['files']],
                             list(cleanup_module.CURRENT_ROUTES['vip10']))
            after = hashes(root)
            self.assertEqual({name for name in before if before[name] != after[name]},
                             {'public/' + route for route in cleanup_module.CURRENT_ROUTES['vip10']})
            self.assertEqual(cleanup_module.cleanup(None, 'vip10', public_dir=root / 'public')
                             ['removed_references'], 0)
            self.assertEqual(hashes(root), after)

    def test_direct_public_cli_dry_run_then_apply(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture(root, 'vip10')
            before = hashes(root)
            result = self.cli('--public-dir', root / 'public', '--site', 'vip10', '--dry-run')
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue(all(row['status'] == 'would_change'
                                for row in json.loads(result.stdout)['files']))
            self.assertEqual(hashes(root), before)
            result = self.cli('--public-dir', root / 'public', '--site', 'vip10')
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout)['removed_references'], 4)
            after = hashes(root)
            result = self.cli('--public-dir', root / 'public', '--site', 'vip10')
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue(all(row['status'] == 'not_changed'
                                for row in json.loads(result.stdout)['files']))
            self.assertEqual(hashes(root), after)

    def test_cli_locations_are_mutually_exclusive_and_no_write(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture(root, 'vip10')
            before = hashes(root)
            result = self.cli('--root', root, '--public-dir', root / 'public', '--site', 'vip10')
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('not allowed with argument', result.stderr)
            with self.assertRaises(ValueError):
                cleanup_module.cleanup(root, 'vip10', public_dir=root / 'public')
            self.assertEqual(hashes(root), before)

    def test_direct_public_missing_route_cli_refuses_before_write(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture(root, 'vip10')
            (root / 'public/about-the-desk/index.html').unlink()
            before = hashes(root)
            result = self.cli('--public-dir', root / 'public', '--site', 'vip10')
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('analytics cleanup refused:', result.stderr)
            self.assertEqual(hashes(root), before)

    def test_direct_public_symlink_directory_parent_and_routes_refuse_no_write(self):
        for kind in ('public', 'parent', 'route-directory', 'route-file'):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                fixture(root, 'vip10')
                public = root / 'public'
                if kind == 'public':
                    public.rename(root / 'saved-public')
                    public.symlink_to(root / 'saved-public', target_is_directory=True)
                elif kind == 'parent':
                    (root / 'linked-parent').symlink_to(root, target_is_directory=True)
                    public = root / 'linked-parent/public'
                else:
                    target = root / 'public/about-the-desk/index.html'
                    external = root / 'outside'
                    external.mkdir()
                    (external / 'index.html').write_bytes(LOADER)
                    target.unlink()
                    if kind == 'route-directory':
                        target.parent.rmdir()
                        target.parent.symlink_to(external, target_is_directory=True)
                    else:
                        target.symlink_to(external / 'index.html')
                before = hashes(root)
                result = self.cli('--public-dir', public, '--site', 'vip10')
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('analytics cleanup refused:', result.stderr)
                self.assertEqual(hashes(root), before)

    def test_direct_public_missing_or_file_directory_refuses(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            fixture(root, 'vip10')
            before = hashes(root)
            for public in (root / 'missing', root / 'public/index.html'):
                result = self.cli('--public-dir', public, '--site', 'vip10')
                self.assertNotEqual(result.returncode, 0)
                self.assertIn('analytics cleanup refused:', result.stderr)
                self.assertEqual(hashes(root), before)


class PagesAnalyticsIntegrationTests(unittest.TestCase):
    def test_existing_prepare_and_deploy_sanitizer_remove_only_three_vip_loaders(self):
        repo = SCRIPT.parent.parent
        for script in ('prepare-pages-tree.mjs', 'sanitize-automated-checkout-tree.mjs'):
            with self.subTest(script=script), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                retained = (b'<!doctype html>\r\n<script src="/app.js"></script>\r\n'
                            b'<script>const url="https://manus-analytics.com/script.js";</script>\r\n')
                # Font integration now preflights every prepared current route.
                # Preserve the analytics-only assertions with a valid local state.
                import shutil
                retained += b'<link rel="stylesheet" href="/assets/fonts/vip10/fonts.css"/>'
                fixture(root, 'vip10', retained)
                shutil.copytree(repo / 'public/assets/fonts/vip10', root / 'public/assets/fonts/vip10')
                vip_loader = f'<script defer src="{VIP_URL}" nonce="original"></script>'.encode()
                for route in cleanup_module.CURRENT_ROUTES['vip10'][1:]:
                    (root / 'public' / route).write_bytes(retained + vip_loader)
                before = hashes(root)
                result = subprocess.run(['node', str(repo / 'scripts' / script),
                                         str(root / 'public'), str(root / 'pages')],
                                        cwd=repo, capture_output=True, text=True)
                self.assertEqual(result.returncode, 0, result.stderr)
                after = hashes(root)
                for name in before:
                    self.assertEqual(after[name], before[name], 'source changed: ' + name)
                for route in cleanup_module.CURRENT_ROUTES['vip10']:
                    self.assertEqual((root / 'pages' / route).read_bytes(), retained)
                for route in ('archive/2026-10-18/index.html', 'guides/index.html',
                              'another-current-route/index.html', 'app.js'):
                    self.assertEqual((root / 'pages' / route).read_bytes(),
                                     (root / 'public' / route).read_bytes())
                receipt = json.loads((root / 'pages-deploy-receipt.json').read_text())
                analytics = receipt['current_route_analytics']
                self.assertEqual(analytics['removed_references'], 3)
                self.assertEqual(analytics['analytics_urls'], {VIP_URL: 3})
                self.assertEqual(analytics['files'][0]['status'], 'not_changed')
                self.assertEqual([row['path'] for row in analytics['files']],
                                 list(cleanup_module.CURRENT_ROUTES['vip10']))

    def test_existing_static_and_deploy_workflows_gate_analytics_regressions(self):
        repo = SCRIPT.parent.parent
        for name in ('static-validate.yml', 'deploy-pages.yml'):
            text = (repo / '.github/workflows' / name).read_text()
            self.assertIn('python3 -B scripts/test-current-manus-analytics.py', text)
            self.assertLess(text.index('test-current-manus-analytics.py'),
                            text.index('.pages-deploy'))
        prepare = (repo / 'scripts/prepare-pages-tree.mjs').read_text()
        self.assertIn("'--site', 'vip10', '--public-dir', destination", prepare)
        self.assertIn("new URL('./remove-current-manus-analytics.py', import.meta.url)", prepare)
        sanitizer = (repo / 'scripts/sanitize-automated-checkout-tree.mjs').read_text()
        self.assertIn("new URL('./prepare-pages-tree.mjs', import.meta.url)", sanitizer)


if __name__ == "__main__":
    unittest.main(verbosity=2)
