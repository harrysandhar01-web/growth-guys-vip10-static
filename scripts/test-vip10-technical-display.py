#!/usr/bin/env python3
"""Offline nightly display regressions; no network, merchant or publishers."""
from pathlib import Path
import importlib.util
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('vip10_technical_display', ROOT/'scripts/repair-vip10-technical-display.py')
r = importlib.util.module_from_spec(spec); spec.loader.exec_module(r)
BASE = '9c14c69ff269be18ab0aa47e911483e5f9c20b79'


def original(relative):
    return subprocess.check_output(['git','show',BASE+':public/'+relative],cwd=ROOT)


def small_fixture(public):
    for relative in r.CURRENT+r.NAV+(r.PROVENANCE,'guides/reading-lab-reports/index.html'):
        path=public/relative; path.parent.mkdir(parents=True,exist_ok=True); path.write_bytes(original(relative))


class TechnicalDisplayTests(unittest.TestCase):
    def test_source_has_visible_coupon_and_no_false_note(self):
        for relative in r.CURRENT[:-1]:
            html=(ROOT/'public'/relative).read_text()
            self.assertNotIn(r.OLD_NOTE,html,relative)
            self.assertIn('VIP10 code discount',html,relative)
            self.assertIn('10%',html,relative)
        record=json.loads((ROOT/'public/current-record.json').read_text())
        state=json.loads((ROOT/'public/owner-publication-state.json').read_text())
        for relative in r.projector.routes(ROOT/'public'):
            first=r.projector.Projection(record,state,relative).html((ROOT/'public'/relative).read_text())
            second=r.projector.Projection(record,state,relative).html(first)
            self.assertNotIn(r.OLD_NOTE,first,relative)
            self.assertEqual(first,second,relative)

    def test_exact_original_byte_changes_only_and_idempotence(self):
        with tempfile.TemporaryDirectory() as temporary:
            public=Path(temporary); small_fixture(public)
            sentinel=public/'evidence/do-not-change'; sentinel.parent.mkdir(parents=True); sentinel.write_bytes(b'original evidence\x00\r\n')
            before={str(p.relative_to(public)):p.read_bytes() for p in public.rglob('*') if p.is_file()}
            result=r.repair(public)
            self.assertEqual(result['false_evidence_notes_corrected'],15)
            self.assertEqual(result['broken_links_corrected'],10)
            after={str(p.relative_to(public)):p.read_bytes() for p in public.rglob('*') if p.is_file()}
            self.assertEqual(after['evidence/do-not-change'],before['evidence/do-not-change'])
            for relative in r.CURRENT:
                self.assertEqual(after[relative],before[relative].replace(r.OLD_NOTE.encode(),r.projector.SCREENSHOT_LIMITATION_NOTE.encode()))
            self.assertEqual(r.repair(public)['changed_files'],[])
            self.assertEqual(after,{str(p.relative_to(public)):p.read_bytes() for p in public.rglob('*') if p.is_file()})

    def test_fail_closed_before_any_writes(self):
        with tempfile.TemporaryDirectory() as temporary:
            public=Path(temporary); small_fixture(public)
            (public/'guides/reading-lab-reports/index.html').unlink()
            before={str(p.relative_to(public)):p.read_bytes() for p in public.rglob('*') if p.is_file()}
            with self.assertRaises(ValueError):r.repair(public)
            self.assertEqual(before,{str(p.relative_to(public)):p.read_bytes() for p in public.rglob('*') if p.is_file()})

    def test_existing_detail_note_corrected_by_generator_without_mutating_original(self):
        with tempfile.TemporaryDirectory() as temporary:
            record={'record_reference':r.projector.SCREENSHOT_LIMITATION_REF,'evidence_url':'/evidence/vip10-checkout-20261216052600-49727167244/checkout.jpg'}
            public=Path(temporary); relative=f"owner-records/{record['record_reference']}/index.html"; path=public/relative; path.parent.mkdir(parents=True); path.write_bytes(original(relative))
            original_detail=path.read_bytes()
            result=r.projector.project_current_record_detail(public,record)
            self.assertEqual(path.read_bytes(),original_detail)
            self.assertNotIn(r.OLD_NOTE,result[1])
            self.assertEqual(result[1],original_detail.decode().replace(r.OLD_NOTE,r.projector.SCREENSHOT_LIMITATION_NOTE))
            path.write_text(result[1]); self.assertEqual(r.projector.project_current_record_detail(public,record)[1],result[1])

    def test_all_records_images_dates_amounts_and_provenance_unchanged(self):
        files=subprocess.check_output(['git','ls-tree','-r','--name-only',BASE],cwd=ROOT,text=True).splitlines()
        allowed='public/'+r.CURRENT[-1]
        mutable_outputs={'operations/accepted-checkout.json','operations/indexnow/config.json','operations/manual-cart-observation.json','public/current-record.json','public/owner-publication-state.json','public/owner-records/current.json','public/api/current-record.json','public/api/evidence-index.json','public/api/verification-feed.json','public/api/verification-history.json','public/verification-feed.json','public/deployment-manifest.json','public/static-route-map.json','public/feed.xml'}
        for relative in files:
            protected=(relative.startswith(('evidence/','owner-uploads/','operations/','public/evidence/','public/observations/','public/owner-records/')) or (relative.startswith('public/') and relative.endswith('.json')) or relative=='public/feed.xml')
            if protected and relative!=allowed and relative not in mutable_outputs:
                prior = subprocess.check_output(['git','show',BASE+':'+relative],cwd=ROOT)
                actual = (ROOT/relative).read_bytes()
                guide = '/guides/daily-code-review/'
                if relative in ('public/deployment-manifest.json', 'public/static-route-map.json'):
                    expected = json.loads(prior)
                    routes = expected.get('staticRoutes', expected)
                    routes[guide] = guide + 'index.html'
                    if 'canonicalSnapshot' in expected:
                        count = (ROOT/'public/sitemap.xml').read_text().count('<loc>')
                        expected['canonicalSnapshot'].update(publicRouteCount=count, sitemapUrlCount=count)
                    self.assertEqual(json.loads(actual), expected, relative)
                elif relative == 'public/editorial-publications.json':
                    ledger = json.loads(actual)
                    event = ledger['publications'].pop()
                    self.assertEqual(event['route'], guide)
                    self.assertEqual(ledger, json.loads(prior))
                else:
                    self.assertEqual(actual, prior, relative)


if __name__=='__main__':unittest.main(verbosity=2)
