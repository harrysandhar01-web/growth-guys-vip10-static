"""Offline owner-claim cleanup tests; original artifacts remain byte-identical."""
from datetime import datetime
from zoneinfo import ZoneInfo
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from owner_confirmation_projection import BASIS, MARKER, SCHEMA, Modules, load_owner_confirmation, project_owner_confirmation

ROOT = Path(__file__).resolve().parents[1]
CODE = 'VIP10'
ROUTES = ['index.html','vip10/index.html']


def hashes(root):
    return {p.relative_to(root).as_posix():hashlib.sha256(p.read_bytes()).hexdigest()
            for p in root.rglob('*') if p.is_file()}


class OwnerConfirmationTests(unittest.TestCase):
    def test_original_legacy_confirmation_is_retained_not_promoted(self):
        value=load_owner_confirmation(ROOT/'public',CODE)
        self.assertEqual(value['source'],'owner_confirmation')
        self.assertEqual(value['confirmation_date'],'2026-12-17')
        self.assertEqual(value['basis'],BASIS)
        self.assertEqual(len(value),6)
        for relative in ROUTES:
            html=(ROOT/'public'/relative).read_text()
            self.assertNotIn('id="owner-confirmation"',html)
            self.assertNotIn('id="owner-confirmation-schema"',html)
            self.assertEqual(project_owner_confirmation(html,value,relative),html)
            self.assertEqual(len(Modules(html).modules),1)
            record=json.loads((ROOT/'public/api/current-record.json').read_text())
            self.assertIn(record['observed_at'],html)

    def test_cleanup_removes_only_legacy_block_and_schema(self):
        block='<!-- OWNER_CONFIRMATION_START --><p>VIP10: Owner Verified</p><!-- OWNER_CONFIRMATION_END -->'
        schema='<script type="application/ld+json" id="owner-confirmation-schema">{"text":"Verified working at checkout"}</script>'
        original='<head>'+schema+'</head><section id="current-record">'+block+'<p>Original dated evidence.</p></section>'
        expected='<head></head><section id="current-record"><p>Original dated evidence.</p></section>'
        for confirmation in [None,load_owner_confirmation(ROOT/'public',CODE)]:
            result=project_owner_confirmation(original,confirmation,'index.html')
            self.assertEqual(result,expected)
            self.assertEqual(project_owner_confirmation(result,confirmation,'index.html'),expected)
        self.assertEqual(project_owner_confirmation('arbitrary\x00\r\n',None,'other.html'),'arbitrary\x00\r\n')

    def test_invalid_original_artifact_is_rejected(self):
        value=load_owner_confirmation(ROOT/'public',CODE)
        for update in [{'source':'checkout'},{'run_id':'fake'},{'evidence_url':'/fake.jpg'},{'confirmation_date':'2026-02-30'}]:
            with tempfile.TemporaryDirectory() as d:
                public=Path(d);(public/'owner-confirmation.json').write_text(json.dumps(value|update))
                with self.assertRaises(ValueError):load_owner_confirmation(public,CODE)

    def test_cleanup_and_publisher_preserve_originals_and_dated_commercial_facts(self):
        with tempfile.TemporaryDirectory() as d:
            public=Path(d)/'public';out=Path(d)/'pages';shutil.copytree(ROOT/'public',public)
            before=hashes(public)
            subprocess.run(['python3','-B',str(ROOT/'scripts/owner_confirmation_projection.py'),str(public)],cwd=ROOT,check=True,capture_output=True)
            self.assertEqual(hashes(public),before)
            subprocess.run(['node',str(ROOT/'scripts/prepare-pages-tree.mjs'),str(public),str(out)],cwd=ROOT,check=True,capture_output=True)
            self.assertEqual(hashes(public),before)
            self.assertFalse((out/'owner-confirmation.json').exists())
            source=json.loads((public/'api/current-record.json').read_text());deployed=json.loads((out/'api/current-record.json').read_text())
            self.assertEqual(deployed['status'],'Verified at Checkout')
            for key in ['record_reference','observed_at','published_at','subtotal_cad','discount_cad','total_cad','evidence_url']:
                self.assertEqual(deployed[key],source[key])
            for relative in ROUTES:
                html=(out/relative).read_text()
                self.assertNotIn('id="owner-confirmation"',html)
                observed=datetime.fromisoformat(source['observed_at'].replace('Z','+00:00'))
                local=observed.astimezone(ZoneInfo(source['observed_timezone']))
                self.assertIn(f'{local:%B} {local.day}, {local.year}',html)
                self.assertIn('Verified at Checkout',html)


if __name__=='__main__':unittest.main(verbosity=2)
