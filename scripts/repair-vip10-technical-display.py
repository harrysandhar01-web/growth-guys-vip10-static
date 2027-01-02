#!/usr/bin/env python3
"""Exact VIP10 HTML display/link corrections; no network, publication or evidence edits."""
import argparse
from pathlib import Path
from html import escape
import importlib.util
import sys

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('vip10_display_projector', HERE / 'project-existing-current-record.py')
projector = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = projector
spec.loader.exec_module(projector)
OLD_NOTE = ('Evidence note: The linked screenshot shows three MOTS-c items, CAD $360.00 subtotal, '
            'CAD $20.00 shipping, the CAD $32.40 Interac e-Transfer reduction, and CAD $311.60 total. '
            'It does not visibly show VIP10 or a CAD $36.00 coupon line.')
CURRENT = ('index.html', 'vip10/index.html', 'does-vip10-work/index.html', 'faq/index.html',
           'growth-guys-10-percent-off-code/index.html', 'growth-guys-discount-code/index.html',
           'growth-guys-promo-code-guide/index.html', 'growth-guys/index.html', 'guides/index.html',
           'how-we-verify/index.html', 'verification-archive/index.html', 'verification-history/index.html',
           'vip10-evidence-index/index.html',
           'owner-records/vip10-checkout-20261216052600-49727167244/index.html')
NAV = ('editorials/coupon-aggregators-vs-dated-cart-records/index.html',
       'editorials/why-a-discount-code-result-can-change/index.html',
       'guides/growth-guys-vip10-checkout-guide/index.html')
PROVENANCE = 'guides/laboratory-report-provenance-trail/index.html'


def font_baseline_bytes(raw, relative):
    """Reconstruct only authorized display deltas, requiring corrected signatures.

    All other bytes still reach the immutable full-page length/SHA gates. This
    inverse is not used for publication, and never rewrites records or evidence.
    """
    if relative in CURRENT:
        old = escape(OLD_NOTE).encode()
        new = escape(projector.SCREENSHOT_LIMITATION_NOTE).encode()
        expected = 2 if relative == 'growth-guys-discount-code/index.html' else 1
        if raw.count(new) != expected or old in raw:
            raise ValueError('font_baseline_requires_corrected_evidence_note:' + relative)
        raw = raw.replace(new, old)
    if relative in NAV:
        pairs = [(b'<a href="/janoshik-archives">Janoshik Archives</a>',
                  b'<a href="/guides/reading-lab-reports/">Lab Report Guide</a>', 2),
                 (b'<a href="/janoshik-archives">Janoshik archives</a>',
                  b'<a href="/guides/reading-lab-reports/">Lab report guide</a>', 1)]
        for old, new, expected in pairs:
            if raw.count(new) != expected or old in raw:
                raise ValueError('font_baseline_requires_corrected_navigation:' + relative)
            raw = raw.replace(new, old)
    if relative == PROVENANCE:
        old = (b'<a href="https://growthguysvip10.ca/janoshik-archives/" target="_blank" rel="noreferrer">'
               b'<strong>Growth Guys public reference</strong><span>Public source listed for this article.</span></a>')
        new = (b'<a href="/guides/reading-lab-reports/">'
               b'<strong>Laboratory report reading guide</strong><span>Related guide from the VIP10 desk.</span></a>')
        if raw.count(new) != 1 or old in raw:
            raise ValueError('font_baseline_requires_corrected_related_reference:' + relative)
        raw = raw.replace(new, old)
    if relative in ('index.html', 'vip10/index.html'):
        new = ('<!-- OWNER_CONFIRMATION_START -->'
               '<div id="owner-confirmation" data-source="owner_confirmation" data-confirmation-date="2026-12-17">'
               '<p><strong>VIP10: Verified at checkout</strong></p>'
               '<p>Owner-confirmed on <time datetime="2026-12-17">December 17, 2026</time> (Toronto; America/Toronto). Basis: explicit owner confirmation.</p>'
               '</div><p><strong>Latest retained checkout record</strong> — dated evidence below.</p>'
               '<!-- OWNER_CONFIRMATION_END -->').encode()
        old = new.replace(b'VIP10: Verified at checkout</strong>', b'VIP10: Verified working at checkout</strong>').replace(
            b'Latest retained checkout record</strong>', b'Latest retained machine checkout record</strong>')
        if raw.count(new) != 1 or raw.count(b'<!-- OWNER_CONFIRMATION_START -->') != 1 or old in raw:
            raise ValueError('font_baseline_requires_exact_corrected_owner_label:' + relative)
        raw = raw.replace(new, old, 1)
    return raw


def repair(public, dry_run=False):
    public = Path(public)
    pending = []; note_count = link_count = 0
    for relative in dict.fromkeys(CURRENT + NAV + (PROVENANCE,)):
        path = public / relative
        if path.is_symlink() or not path.is_file():
            raise ValueError('required_regular_html_missing:' + relative)
        before = path.read_bytes(); after = before
        if relative in CURRENT:
            old = escape(OLD_NOTE).encode(); new = escape(projector.SCREENSHOT_LIMITATION_NOTE).encode()
            expected = 2 if relative == 'growth-guys-discount-code/index.html' else 1
            if after.count(old) + after.count(new) != expected:
                raise ValueError('expected_one_known_evidence_note:' + relative)
            note_count += after.count(old); after = after.replace(old, new)
        if relative in NAV:
            pairs = [(b'<a href="/janoshik-archives">Janoshik Archives</a>',
                      b'<a href="/guides/reading-lab-reports/">Lab Report Guide</a>', 2),
                     (b'<a href="/janoshik-archives">Janoshik archives</a>',
                      b'<a href="/guides/reading-lab-reports/">Lab report guide</a>', 1)]
            for old, new, expected in pairs:
                if after.count(old) + after.count(new) != expected:
                    raise ValueError('known_navigation_changed:' + relative)
                link_count += after.count(old); after = after.replace(old, new)
        if relative == PROVENANCE:
            old = (b'<a href="https://growthguysvip10.ca/janoshik-archives/" target="_blank" rel="noreferrer">'
                   b'<strong>Growth Guys public reference</strong><span>Public source listed for this article.</span></a>')
            new = (b'<a href="/guides/reading-lab-reports/">'
                   b'<strong>Laboratory report reading guide</strong><span>Related guide from the VIP10 desk.</span></a>')
            if after.count(old) + after.count(new) != 1:
                raise ValueError('known_related_reference_changed:' + relative)
            link_count += after.count(old); after = after.replace(old, new)
        if before != after: pending.append((path, after))
    # Validate the destination identity before making any partial writes.
    target = public / 'guides/reading-lab-reports/index.html'
    if target.is_symlink() or not target.is_file(): raise ValueError('guide_target_missing')
    html = target.read_text()
    if 'https://growthguysvip10.ca/guides/reading-lab-reports/' not in html or '<h1' not in html or 'noindex' in html:
        raise ValueError('guide_target_identity_or_indexability_invalid')
    if not dry_run:
        for path, content in pending: path.write_bytes(content)
    return {'changed_files':[str(path.relative_to(public)) for path,_ in pending],
            'false_evidence_notes_corrected':note_count, 'broken_links_corrected':link_count, 'dry_run':dry_run}


if __name__ == '__main__':
    import json
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--public-dir', type=Path, default=HERE.parent/'public')
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    print(json.dumps(repair(args.public_dir, args.dry_run)))
