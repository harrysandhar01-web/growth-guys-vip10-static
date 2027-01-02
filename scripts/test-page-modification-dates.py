"""Offline page-date regressions; no merchant, network or publication."""
from pathlib import Path
import importlib.util
import json
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('page_dates', Path(__file__).with_name('project-page-modification-dates.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class PageDatesTests(unittest.TestCase):
    def fixture(self, root, code='GROWTH10'):
        public = root / 'public'
        public.mkdir()
        (public / 'index.html').write_text('<h1>Existing page</h1>')
        (public / 'current-record.json').write_text('{"observed_at":"2026-12-16T05:23:00Z","total_cad":214.40}')
        (public / 'checkout.jpg').write_bytes(b'original-evidence-bytes')
        origin = 'https://growthguys' + code.lower() + '.ca'
        (public / 'sitemap.xml').write_text('<urlset><url><loc>' + origin + '/</loc><lastmod>2026-12-16</lastmod></url><url><loc>' + origin + '/archive/</loc><lastmod>2026-10-27</lastmod></url></urlset>')
        manifest = root / 'dates.json'
        manifest.write_text(json.dumps({'version':1,'code':code,'origin':origin,'pages':{'/':'2026-12-18T06:18:00Z'}}))
        return public, manifest

    def test_actual_edit_date_only_sitemap_and_idempotence(self):
        with tempfile.TemporaryDirectory() as d:
            public, manifest = self.fixture(Path(d))
            before = {p.name:p.read_bytes() for p in public.iterdir()}
            self.assertEqual(module.project(public, 'GROWTH10', manifest)['changed'],1)
            sitemap = (public/'sitemap.xml').read_bytes()
            self.assertIn(b'2026-12-18T06:18:00Z',sitemap)
            self.assertIn(b'2026-10-27',sitemap)
            self.assertEqual(module.project(public, 'GROWTH10', manifest)['changed'],0)
            for name,raw in before.items():
                if name != 'sitemap.xml': self.assertEqual((public/name).read_bytes(),raw)

    def test_future_genuine_publication_not_moved_backwards(self):
        with tempfile.TemporaryDirectory() as d:
            public, manifest = self.fixture(Path(d))
            p=public/'sitemap.xml';p.write_text(p.read_text().replace('2026-12-16','2026-12-19T05:30:00Z'))
            module.project(public,'GROWTH10',manifest)
            self.assertIn('2026-12-19T05:30:00Z',p.read_text())

    def test_reapplication_after_record_projector_reset(self):
        with tempfile.TemporaryDirectory() as d:
            public,manifest=self.fixture(Path(d))
            module.project(public,'GROWTH10',manifest)
            p=public/'sitemap.xml';p.write_text(p.read_text().replace('2026-12-18T06:18:00Z','2026-12-16'))
            module.project(public,'GROWTH10',manifest)
            self.assertIn('2026-12-18T06:18:00Z',p.read_text())

    def test_reject_other_lane_and_operational_paths_before_write(self):
        with tempfile.TemporaryDirectory() as d:
            public,manifest=self.fixture(Path(d));before=(public/'sitemap.xml').read_bytes()
            with self.assertRaises(ValueError): module.project(public,'VIP10',manifest)
            value=json.loads(manifest.read_text());value['pages']={'/api/':'2026-12-18T06:18:00Z'};manifest.write_text(json.dumps(value))
            with self.assertRaises(ValueError): module.project(public,'GROWTH10',manifest)
            self.assertEqual((public/'sitemap.xml').read_bytes(),before)

    def test_operational_sitemap_cleanup_preserves_customer_urls_and_files(self):
        with tempfile.TemporaryDirectory() as d:
            public,manifest=self.fixture(Path(d));p=public/'sitemap.xml'
            operational='<url><loc>https://growthguysgrowth10.ca/verification-ledger/</loc></url>'
            valuable='<url><loc>https://growthguysgrowth10.ca/how-we-verify/</loc></url>'
            p.write_text(p.read_text().replace('</urlset>',operational+valuable+'</urlset>'))
            (public/'verification-ledger.html').write_bytes(b'historical-original')
            module.project(public,'GROWTH10',manifest)
            self.assertNotIn(operational,p.read_text())
            self.assertIn(valuable,p.read_text())
            self.assertEqual((public/'verification-ledger.html').read_bytes(),b'historical-original')

    def test_webpage_metadata_only_uses_committed_page_edit_not_verification_date(self):
        with tempfile.TemporaryDirectory() as d:
            public, manifest = self.fixture(Path(d))
            schema = {'@context':'https://schema.org','@graph':[
                {'@type':'WebPage','url':'https://growthguysgrowth10.ca/','dateModified':'2026-12-16T05:29:25Z'},
                {'@type':'Article','dateModified':'2026-12-16T05:23:00Z'}]}
            html='<html><head><title>Unchanged heading</title><script type="application/ld+json">'+json.dumps(schema)+'</script></head><body><h1>Unchanged heading</h1><time>Dec16 original</time></body></html>'
            p=public/'index.html';p.write_text(html)
            original_json=(public/'current-record.json').read_bytes()
            original_image=(public/'checkout.jpg').read_bytes()
            module.project(public,'GROWTH10',manifest)
            updated=p.read_text()
            import re
            ld=json.loads(re.search(r'ld\+json">(.*?)</script>',updated)[1])
            self.assertEqual(ld['@graph'][0]['dateModified'],'2026-12-18T06:18:00Z')
            self.assertEqual(ld['@graph'][1],schema['@graph'][1])
            self.assertEqual(updated.split('</head>')[1],html.split('</head>')[1])
            self.assertEqual((public/'current-record.json').read_bytes(),original_json)
            self.assertEqual((public/'checkout.jpg').read_bytes(),original_image)
            self.assertEqual(module.project(public,'GROWTH10',manifest)['changed'],0)

    def test_unrelated_or_later_webpage_metadata_not_backdated(self):
        html='<head><script type="application/ld+json">'+json.dumps([
            {'@type':'WebPage','url':'https://growthguysgrowth10.ca/','dateModified':'2026-12-19T05:30:00Z'},
            {'@type':'WebPage','url':'https://example.invalid/','dateModified':'2026-12-01T00:00:00Z'}])+'</script></head><body>Same body</body>'
        self.assertEqual(module.page_schema(html,'https://growthguysgrowth10.ca/',module.timestamp('2026-12-18T06:18:00Z')),html)

    def test_body_nested_page_date_preserves_article_claim_record_and_all_visible_bytes(self):
        page='https://growthguysvip10.ca/vip10/'
        old='2026-12-16T05:32:01.184Z'
        schema={'@type':'Article','dateModified':old,'mainEntityOfPage':{'@type':'WebPage','@id':page,'dateModified':old},
                'mainEntity':{'@type':'WebPage','url':'https://growthguysvip10.ca/owner-records/original/','dateModified':old},
                'citation':{'@type':'Claim','dateModified':old}}
        prefix='<head><title>Same title</title></head><body><h1>Unchanged</h1><p>Dec16 verification.</p>'
        suffix='<p>Same footer</p></body>'
        html=prefix+'<script type="application/ld+json">'+json.dumps(schema)+'</script>'+suffix
        updated=module.page_schema(html,page,module.timestamp('2026-12-18T06:25:37Z'))
        self.assertTrue(updated.startswith(prefix));self.assertTrue(updated.endswith(suffix))
        import re
        parsed=json.loads(re.search(r'ld\+json">(.*?)</script>',updated)[1])
        self.assertEqual(parsed['mainEntityOfPage']['dateModified'],'2026-12-18T06:25:37Z')
        for key in ['dateModified','mainEntity','citation']:self.assertEqual(parsed[key],schema[key])
        self.assertEqual(module.page_schema(updated,page,module.timestamp('2026-12-18T06:25:37Z')),updated)

    def test_missing_manifest_is_noop_not_runtime_date(self):
        with tempfile.TemporaryDirectory() as d:
            public,manifest=self.fixture(Path(d));before=(public/'sitemap.xml').read_bytes();manifest.unlink()
            self.assertEqual(module.project(public,'GROWTH10',manifest),{'changed':0})
            self.assertEqual((public/'sitemap.xml').read_bytes(),before)


if __name__ == '__main__':
    unittest.main(verbosity=2)
