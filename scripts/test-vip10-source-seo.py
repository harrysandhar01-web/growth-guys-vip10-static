"""Offline source/projection regressions. Fixtures are never production acceptance."""
from decimal import Decimal
import importlib.util
import json
import re
import subprocess
import sys
import unittest
from pathlib import Path

from vip10_current_metadata import font_baseline_bytes as metadata_baseline_bytes

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('vip10_remediation_projector', ROOT / 'scripts/project-existing-current-record.py')
p = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = p
spec.loader.exec_module(p)
display_spec = importlib.util.spec_from_file_location('vip10_display_inverse', ROOT / 'scripts/repair-vip10-technical-display.py')
display = importlib.util.module_from_spec(display_spec)
display_spec.loader.exec_module(display)
record = json.loads(subprocess.check_output(['node', str(ROOT / 'scripts/current-checkout-facts.mjs'), str(ROOT / 'public')], text=True))
state = json.loads((ROOT / 'public/owner-publication-state.json').read_text())
date_only = record.get('verification_date_precision') == 'date' and not record.get('observed_at')


def nodes(html):
    return list(p.descendants(p.Document(html).root))


class Vip10SourceSeo(unittest.TestCase):
    def assert_publisher_boundary(self, section):
        text = p.plain(section)
        self.assertIn('The VIP10 Verification Desk publishes dated VIP10 checkout records at growthguysvip10.ca.', text)
        self.assertIn('It is not the Growth Guys merchant and does not handle orders or payments.', text)

    def assert_checkout_proof(self, proof):
        text = p.plain(proof)
        self.assertIn('Use VIP10 at checkout to save 10% on the eligible item subtotal.', text)
        self.assertIn('Confirm the discount before completing payment.', text)
        self.assert_publisher_boundary(proof)
        product = record['product_name']
        if record.get('quantity') is not None:
            product += f" · quantity {record['quantity']}"
        expected = [('Product', product), ('VIP10 discount', f"CAD {record['discount_cad']} (10%)")]
        label = record.get('payment_adjustment_label') or ('Interac e-Transfer discount' if record.get('payment_method') == 'Interac e-Transfer' else 'Payment discount')
        for field, label in [('currency_fee_discount_cad', label),
                             ('bitcoin_adjustment_cad', 'Bitcoin savings')]:
            amount = record.get(field)
            if amount is not None and Decimal(amount) > 0:
                expected.append((label, f'CAD {amount}'))
        cells = [p.plain(n) for n in p.descendants(proof) if n.tag in ('dt', 'dd')]
        self.assertEqual(cells, [value for pair in expected for value in pair])
        hrefs = [n.props['href'] for n in p.descendants(proof) if 'href' in n.props]
        self.assertEqual(hrefs, [record['record_url'], record['evidence_url'], '/verification-archive/'])

    def test_historical_cart_highlights_only_its_own_payment_adjustment(self):
        cart = json.loads((ROOT / 'public/owner-records/vip10-owner-20261123052000-45119874256/record.json').read_text())
        projection = p.Projection(cart, dict(state, latest=cart['record_reference']), 'index.html')
        self.assertFalse(projection.checkout)
        highlights = ''.join(p.plain(node) for node in projection.payment_highlight())
        self.assertIn('Bitcoin savings: CAD 9.00', highlights)
        self.assertNotIn('Interac', highlights)

    def test_primary_content_and_manual_proof(self):
        for relative in ['index.html', 'vip10/index.html']:
            html = (ROOT / 'public' / relative).read_text()
            all_nodes = nodes(html)
            proof = [n for n in all_nodes if 'vip10-canada-proof' in n.classes]
            self.assertEqual(len(proof), 1)
            main = next(n for n in all_nodes if n.tag == 'main')
            self.assertIn(proof[0], main.children, 'proof must not be inside an absolute hero card')
            self.assertIn('data-vip10-static-controls="1"', html)
            self.assertIn('min-height:44px', html)
            text = p.plain(proof[0])
            if date_only:
                for value in ['Ipamorelin 10 mg', 'quantity 1', 'CAD $7.00', 'CAD $70.00', 'VIP10', '10%']:
                    self.assertIn(value, text)
                for value in ['Bitcoin', 'Interac', '56.70', 'before payment', 'no payment']:
                    self.assertNotIn(value, text)
                self.assertEqual(proof[0].props['data-example-record-reference'], 'vip10-cart-cd9f2eb8d92def7c5e8731ba')
                continue
            self.assert_checkout_proof(proof[0])
            self.assertNotIn('Endotoxin testing on every current batch', html)
            self.assertNotIn('Automated checkout observed', html)

    def test_one_current_module_and_role_specific_metadata(self):
        descriptions = set()
        for relative in p.BASE_PAGES:
            html = (ROOT / 'public' / relative).read_text()
            all_nodes = nodes(html)
            self.assertEqual(len([n for n in all_nodes if n.props.get('id') == 'current-record']), 1, relative)
            d = [n.props['content'] for n in all_nodes if n.tag == 'meta' and n.props.get('name') == 'description']
            self.assertEqual(len(d), 1)
            self.assertNotIn(d[0], descriptions)
            descriptions.add(d[0])
            if date_only:
                self.assertIn('Verified at Checkout', d[0])
                self.assertIn('December 20, 2026', d[0])
                self.assertNotRegex(d[0], r'48\.80|56\.70|TB-500|December 19')
                continue
            for value in [record['product_name'], record['total_cad'], p.Projection(record, state, relative).date]:
                self.assertIn(value, d[0])
            publication = [n.props['content'] for n in all_nodes if n.tag == 'meta' and n.props.get('name') == 'verification:publication-date']
            self.assertEqual(publication, [record['published_at']])

    def test_heading_schema_and_evergreen_daily_wording(self):
        for relative in ['index.html', 'vip10/index.html', 'does-vip10-work/index.html', 'how-we-verify/index.html']:
            html = (ROOT / 'public' / relative).read_text()
            h1 = [p.plain(n) for n in nodes(html) if n.tag == 'h1']
            self.assertEqual(len(h1), 1)
            if relative == 'index.html':
                self.assertEqual(h1, [p.HOME_HEADING])
            else:
                graphs = [json.loads(p.plain(n)) for n in nodes(html) if n.tag == 'script' and n.props.get('type') == 'application/ld+json']
                article = [g for g in graphs if g.get('@type') == 'Article']
                self.assertEqual([g['headline'] for g in article], h1)

    def test_same_record_rerun_and_rollover_are_idempotent(self):
        if date_only:
            import tempfile, shutil
            with tempfile.TemporaryDirectory() as temp:
                out = Path(temp) / 'public'
                shutil.copytree(ROOT / 'public', out)
                subprocess.run(['node', str(ROOT / 'scripts/project-owner-date-only.mjs'), str(out)], check=True, capture_output=True)
                first = {str(f.relative_to(out)): f.read_bytes() for f in out.rglob('*') if f.is_file()}
                subprocess.run(['node', str(ROOT / 'scripts/project-owner-date-only.mjs'), str(out)], check=True, capture_output=True)
                self.assertEqual(first, {str(f.relative_to(out)): f.read_bytes() for f in out.rglob('*') if f.is_file()})
            return
        for relative in p.routes(ROOT / 'public'):
            original = (ROOT / 'public' / relative).read_text()
            first = p.Projection(record, state, relative).html(original)
            self.assertEqual(first, p.Projection(record, state, relative).html(first), relative)
        # Rollover must not depend on the latest owner's zone or precision.
        fixture = dict(record, observed_at='2027-01-01T01:26:00.000Z',
                       observed_timezone='America/Vancouver', observed_time_precision='second',
                       timestamp_precision='second')
        projection = p.Projection(fixture, state, 'index.html')
        self.assertEqual(projection.date, 'December 31, 2026')
        self.assertIn('December 31, 2026 at 6:26:00 p.m. Vancouver (UTC−07:00)', projection.time)
        manual = dict(fixture, run_type='checkout', observed_time_precision='minute',
                      timestamp_precision='minute')
        self.assertEqual(p.Projection(manual, state, 'index.html').time,
                         'December 31, 2026 at 6:26 p.m. Vancouver (UTC−07:00) (approx.)')
        toronto = dict(fixture, observed_timezone='America/Toronto', run_type='checkout',
                       observed_time_precision='minute', timestamp_precision='minute')
        local = p.Projection(toronto, state, 'index.html')
        self.assertEqual(local.time, 'December 31, 2026 at 8:26 p.m. EST (approx.)')
        self.assertEqual(fixture['observed_at'], '2027-01-01T01:26:00.000Z')

    def test_identity_source_no_hydration_and_clear_owner(self):
        for relative in p.IDENTITY_PAGES:
            html = (ROOT / 'public' / relative).read_text()
            self.assertNotIn('__next_f', html)
            self.assertNotRegex(html, r'<script[^>]*src=["\x27]/_next/')
            disclosures = [n for n in nodes(html) if 'vip10-publisher-disclosure' in n.classes]
            self.assertEqual(len(disclosures), 1, relative)
            self.assert_publisher_boundary(disclosures[0])
            self.assertIn('Publisher ownership and commercial disclosure', p.plain(disclosures[0]))
            links = [n.props['href'] for n in p.descendants(disclosures[0]) if 'href' in n.props]
            self.assertEqual(links, ['/vip10/', '/how-we-verify/', '/corrections-log/'])
            self.assertNotIn('Independent editorial reference · Canada', html)

    def test_current_copy_no_previous_unscoped_amounts(self):
        html = (ROOT / 'public/growth-guys-discount-code/index.html').read_text()
        if date_only or record['subtotal_cad'] != '55.00':
            self.assertNotIn('VIP10 saved CAD 5.50', html)
            self.assertNotIn('CAD 55.00 item subtotal', html)
        self.assertNotIn('No minimum order requirement is documented for VIP10', html)
        publisher = (ROOT / 'scripts/owner-checkout-publish.mjs').read_text()
        self.assertNotIn('price_cad: candidate.subtotal', publisher)
        self.assertIn('line_items: [{ name: candidate.product, quantity: candidate.quantity ?? 1 }]', publisher)

    def test_prepared_tree_preserves_commercial_facts_without_flight(self):
        root = ROOT / '.pages-deploy'
        self.assertTrue(root.is_dir(), 'Run node scripts/prepare-pages-tree.mjs public .pages-deploy first')
        for file in root.rglob('*.html'):
            html = file.read_text()
            self.assertNotIn('__next_f', html, str(file))
            self.assertNotRegex(html, r'<script[^>]*src=["\x27]/_next/', str(file))
        for relative in ['index.html', 'vip10/index.html']:
            html = (root / relative).read_text()
            if date_only:
                self.assertIn('Ipamorelin 10 mg', html)
                self.assertIn('CAD $7.00', html)
                self.assertNotIn('TB-5005mg', html)
                self.assertNotIn('CAD 48.80', html)
                continue
            proof = [n for n in nodes(html) if 'vip10-canada-proof' in n.classes]
            self.assertEqual(len(proof), 1, relative)
            self.assert_checkout_proof(proof[0])
            expected = {'record-reference': record['record_reference'], 'publication-date': record['published_at']}
            confirmation = record.get('checkout_confirmation')
            if confirmation:
                expected['date'] = expected['checkout-date'] = confirmation['verification_date']
            else:
                expected['date'] = p.Projection(record, state, relative).time
            metadata = nodes(html)
            for key, value in expected.items():
                values = [n.props['content'] for n in metadata if n.tag == 'meta'
                          and n.props.get('name') == 'verification:' + key]
                self.assertEqual(values, [value], relative)
        current = json.loads((root / 'api/current-record.json').read_text())
        if date_only:
            self.assertEqual(set(current), {'code','status','verification_date','verification_date_precision','record_reference','record_url'})
            self.assertEqual(current['verification_date'], record['verification_date'])
        else:
            self.assertEqual(current['observed_at'], record['observed_at'])
        self.assertEqual(current['record_reference'], record['record_reference'])

    def test_immutable_originals_and_lane_paths(self):
        if record['record_reference'] != 'vip10-checkout-20261216052600-49727167244':
            self.skipTest('Base-specific remediation audit is not a gate against later legitimate acceptance')
        # Preserve the concurrent owner's truthful derived evidence note as well
        # as all original accepted records. Runner source is tested separately;
        # it is not immutable checkout evidence.
        base = 'c3126c90da1400e882f122ef55141166d995fff2'
        files = subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', base], cwd=ROOT, text=True).splitlines()
        checked = 0
        # Owner acceptance eff43ab/0a5e5e3 legitimately regenerated these.
        # They are mutable indexes/configuration, never original records or
        # screenshots. Font regressions separately prove their current bytes
        # survive transformation, without repinning this historical source.
        generated_outputs = {
            'operations/manual-cart-observation.json',
            'operations/indexnow/config.json', 'public/api/verification-feed.json',
            'public/deployment-manifest.json', 'public/feed.xml', 'public/sitemap.xml',
            'public/static-route-map.json', 'public/verification-archive/index.html',
            'public/verification-feed.json',
        }
        for relative in files:
            protected = (relative.startswith(('operations/', 'owner-uploads/', 'evidence/',
                                             'public/evidence/', 'public/owner-records/', 'public/observations/', 'public/verification-archive/'))
                         and relative != 'public/verification-archive/index.html')
            protected = protected or (relative.startswith('public/') and (relative.endswith('.json') or relative in ['public/api/current-record', 'public/feed.xml']))
            if protected and relative not in generated_outputs:
                original = subprocess.check_output(['git', 'show', base + ':' + relative], cwd=ROOT)
                raw = (ROOT / relative).read_bytes()
                if relative == 'public/editorial-publications.json':
                    ledger = json.loads(raw)
                    event = ledger['publications'].pop()
                    self.assertEqual(event['route'], '/guides/daily-code-review/')
                    raw = (json.dumps(ledger, ensure_ascii=False, indent=2) + '\n').encode()
                if relative == 'public/owner-records/vip10-checkout-20261216052600-49727167244/index.html':
                    page = relative.removeprefix('public/')
                    raw = display.font_baseline_bytes(metadata_baseline_bytes(raw, page), page)
                self.assertEqual(raw, original, relative)
                checked += 1
        self.assertGreater(checked, 200)
        import hashlib
        jpeg = ROOT / 'public' / record['evidence_url'].lstrip('/')
        self.assertEqual(hashlib.sha256(jpeg.read_bytes()).hexdigest(), '4f81b9254f2702dc4e0f5f3dedf59855e85a110a289dd147326e53bf0a10ee78')
        print(f'Immutable original files compared to base: {checked}; current original JPEG hash unchanged')


if __name__ == '__main__':
    unittest.main(verbosity=2)
