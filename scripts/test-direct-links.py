from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
import json
from direct_links import project


class ProjectionTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        (self.root / 'CNAME').write_text('example.ca')
        self.page = self.root / 'index.html'
        self.page.write_text('<html></html>')
        (self.root / 'guide').mkdir()
        (self.root / 'guide/index.html').write_text('<p>Guide</p>')

    def test_internal_only(self):
        original = """<script>let a='<a href="/guide">'</script>
        <!-- <a href="/guide"> -->
        <a data-href="/guide" href="/guide?q=2&amp;y=1#part">link</a>
        <a href='https://example.ca/guide'>local</a>
        <a href="https://example.ca.other/guide">external</a>
        <a href="//other/guide">external</a><a href="/missing">unknown</a>"""
        self.page.write_text(original)
        with self.assertRaises(ValueError):
            project(self.root, check=True)
        self.assertEqual(project(self.root), 2)
        self.assertEqual(self.page.read_text(), original.replace('/guide?', '/guide/?')
                         .replace("example.ca/guide'", "example.ca/guide/'"))
        self.assertEqual(project(self.root, check=True), 0)

    def test_evidence_requires_exact_feed_identity_and_missing_file(self):
        key = 'vip10-observed-20260918-005800'
        url = '/evidence/' + key + '/'
        (self.root / 'api').mkdir()
        feed = self.root / 'api/verification-feed.json'
        self.page.write_text(f'<a href="{url}">Entry</a>')
        for ref in ('other', key):
            feed.write_text(json.dumps(dict(records=[dict(recordReference=ref, evidenceUrl=url)])))
            if ref == 'other':
                self.assertEqual(project(self.root), 0)
        evidence = self.root / url[1:] / 'index.html'
        evidence.parent.mkdir(parents=True)
        evidence.write_text('<a href="/guide">Original</a>')
        self.assertEqual(project(self.root), 0)
        self.assertEqual(evidence.read_text(), '<a href="/guide">Original</a>')
        evidence.unlink()
        self.assertEqual(project(self.root), 1)
        self.assertIn('aria-disabled="true"', self.page.read_text())
        self.assertIn('Entry', self.page.read_text())


if __name__ == '__main__':
    unittest.main()
