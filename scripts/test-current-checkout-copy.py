"""Current factual corrections must never relabel historical payment evidence."""
import importlib.util
import json
from pathlib import Path
import re
import subprocess
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('vip10_current_copy', ROOT / 'scripts/project-existing-current-record.py')
p = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = p
spec.loader.exec_module(p)
record = json.loads(subprocess.check_output(['node', str(ROOT / 'scripts/current-checkout-facts.mjs'), str(ROOT / 'public')], text=True))
state = json.loads((ROOT / 'public/owner-publication-state.json').read_text())


class CurrentCheckoutCopy(unittest.TestCase):
    def test_exact_card_discount_and_customer_facts(self):
        projection = p.Projection(record, state, 'index.html')
        self.assertIn('Currency fee discount (2.5%): CAD 0.51', p.plain(projection.payment_highlight()))
        self.assertNotIn('Interac', p.plain(projection.payment_highlight()))
        for fact in ['Verified at checkout.', 'VIP10', 'GHK-Cu 50mg Single vial', 'quantity 1', 'CAD 22.50', 'CAD 2.25', 'CAD 0.51', 'CAD 20.00', 'CAD 39.74', 'December 29, 2026']:
            self.assertIn(fact, projection.customer_summary)
        self.assertNotRegex(projection.customer_summary, r'owner|laptop|GitHub|workflow|source_task')

    def test_each_actual_method_keeps_its_label(self):
        for method, label in [('Card','Currency fee discount (2.5%)'), ('Interac e-Transfer','Interac e-Transfer discount')]:
            r = dict(record, payment_method=method, payment_adjustment_label=label)
            projection = p.Projection(r, state, 'index.html')
            self.assertIn(label, p.plain(projection.payment_highlight()))
        r = dict(record, payment_method='Bitcoin', currency_fee_discount_cad=None, bitcoin_adjustment_cad='0.51', payment_adjustment_label=None)
        projection = p.Projection(r, state, 'index.html')
        self.assertIn('Bitcoin savings: CAD 0.51', p.plain(projection.payment_highlight()))
        self.assertNotIn('Interac', p.plain(projection.payment_highlight()))

    def test_current_claims_bind_same_record_and_actual_date(self):
        for relative in ['index.html','vip10/index.html']:
            text = (ROOT / '.pages-deploy' / relative).read_text()
            claims = []
            def collect(value):
                if isinstance(value,list):
                    for item in value: collect(item)
                elif isinstance(value,dict):
                    if value.get('@type') == 'Claim': claims.append(value)
                    for item in value.values(): collect(item)
            for block in re.findall(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>',text,re.S): collect(json.loads(block))
            self.assertTrue(claims)
            for claim in claims:
                self.assertEqual(claim['temporalCoverage'],'2026-12-29')
                self.assertEqual(claim['citation'],'https://growthguysvip10.ca' + record['record_url'] + 'record.json')
            nodes = list(p.descendants(p.Document(text).root))
            current = [node for node in nodes if node.props.get('id') == 'current-record']
            self.assertEqual(len(current),1)
            copy = p.plain(current[0])
            self.assertIn('Verified at checkout.',copy)
            self.assertIn('Currency fee discount (2.5%)',copy)
            self.assertNotRegex(copy,r'Interac|owner|laptop|GitHub|workflow|commercial observation')

    def test_llms_has_actual_payment_facts_and_no_null_bitcoin(self):
        text = (ROOT / '.pages-deploy/llms.txt').read_text().split('## Latest verified checkout\n')[1].split('\n## ')[0]
        self.assertIn('Currency fee discount (2.5%), CAD 0.51',text)
        self.assertNotRegex(re.sub(r'https?://\S+', '', text),r'Bitcoin|null|owner|laptop|GitHub|workflow')
        self.assertIn('Total: CAD 39.74',text)

    def test_generated_current_detail_uses_actual_discount(self):
        text = (ROOT / '.pages-deploy' / record['record_url'].lstrip('/') / 'index.html').read_text()
        self.assertIn('Currency fee discount (2.5%)',text)
        self.assertNotIn('0.51 Card discount',text)

    def test_cart_only_projection_preserves_its_discount_fields(self):
        cart = json.loads((ROOT / 'public/owner-records/vip10-owner-20261123052000-45119874256/record.json').read_text())
        projection = p.Projection(cart, dict(state, latest=cart['record_reference']), 'index.html')
        card = p.el('section', id='current-record', className='current-record-refresh')
        projection.card(card)
        self.assertFalse(projection.checkout)
        self.assertIn('Discount: CAD ' + cart['discount_cad'],p.plain(card))
        self.assertIn(cart['product_name'],p.plain(card))


if __name__ == '__main__':
    unittest.main(verbosity=2)
