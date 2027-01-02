"""Project a bound date-only confirmation; immutable archive/evidence files are read-only."""
from importlib.machinery import SourceFileLoader
from pathlib import Path
from datetime import datetime
from html import escape
import json
import re
import sys

p = SourceFileLoader('existing_projection', str(Path(__file__).with_name('project-existing-current-record.py'))).load_module()
HOST = 'https://growthguysvip10.ca'
STATUS = 'Verified at Checkout'
CART = 'vip10-cart-cd9f2eb8d92def7c5e8731ba'
MODULES = p.CONFIRMED_MODULES | {'vip10-canada-proof'}


def project(root, validate=False):
    root = Path(root)
    current = json.loads((root / 'api/current-record.json').read_text())
    date = current['verification_date']
    display = datetime.fromisoformat(date).strftime('%B %d, %Y').replace(' 0', ' ')
    modified = json.loads((root / 'date-only-publication.json').read_text())['page_modified_at']
    example_file = root / 'owner-records' / CART / 'record.json'
    example = json.loads(example_file.read_text()) if example_file.exists() else None
    if example and (example['code'] != 'VIP10' or example['observation_type'] != 'cart' or
                    example['product_name'] != 'Ipamorelin 10 mg' or example['subtotal_cad'] != '70.00' or
                    example['discount_cad'] != '7.00' or example['quantity'] != 1):
        raise ValueError('authorized_promo_example_mismatch')
    summary = 'VIP10: ' + STATUS + ' on ' + display + '.'
    example_text = 'Promo example: Ipamorelin 10 mg · quantity 1 · CAD $7.00 off the CAD $70.00 item subtotal with VIP10 (10%).'
    current_url = HOST + current['record_url']
    changed = []
    seen = 0
    for file in sorted(root.rglob('*.html')):
        rel = file.relative_to(root)
        if rel.parts[0] in {'api','evidence','owner-records','observations','records','_next'} or (rel.parts[0]=='verification-archive' and str(rel)!='verification-archive/index.html'):
            continue
        original = file.read_text()
        # The review-cadence guide is editorial history, not a verification surface.
        if 'checkout' not in original.lower() and 'verification:date' not in original:
            continue
        # Unrelated editorial source stays byte-identical. The existing Pages
        # sanitizer already removes stale runtime scripts in deployed output.
        if not any(n.classes & MODULES for n in p.descendants(p.Document(original).root)):
            continue
        source = original
        if not validate:
            source = re.sub(r'<!-- CHECKOUT_CONFIRMATION_START -->[\s\S]*?<!-- CHECKOUT_CONFIRMATION_END -->', '', source)
            source = re.sub(r'<script\b([^>]*)>([\s\S]*?)(?:</script>|$)', lambda m: '' if '__next_f' in m[2] or re.search(r'\bsrc=["\x27]/_next/',m[1]) else m[0], source, flags=re.I)
        doc = p.Document(source)
        has_current = any(n.classes & MODULES for n in p.descendants(doc.root))
        page_url = HOST + '/' + str(rel).removesuffix('index.html')
        def schema(value):
            if isinstance(value, list): return [schema(x) for x in value]
            if not isinstance(value, dict): return value
            value = dict(value)
            kind = value.get('@type')
            identity = value.get('url') or value.get('@id','').split('#')[0]
            if has_current and kind=='WebPage' and '/owner-records/' in identity:
                return {'@type':'Claim','text':'VIP10: '+STATUS,'temporalCoverage':date,'citation':current_url+'record.json'}
            if kind == 'Claim' and ('VIP10' in value.get('text','')):
                value.update(text='VIP10: '+STATUS,temporalCoverage=date,citation=current_url+'record.json')
            if has_current and kind in {'WebPage','Article','WebSite'} and (identity.rstrip('/')==page_url.rstrip('/') or kind=='WebSite' and rel.as_posix()=='index.html'):
                if 'description' in value: value['description'] = summary
                if 'dateModified' in value: value['dateModified'] = modified
            if has_current and kind == 'Question' and value.get('name') in {'What is the Growth Guys discount code?','What does verified at checkout mean here?','How should a reader use a current verification record?'}:
                value['acceptedAnswer']={'@type':'Answer','text':summary}
            return {k:schema(v) if isinstance(v,(dict,list)) else v for k,v in value.items()}
        def status():
            return p.el('p',p.el('strong','VIP10: '+STATUS),' · Last verified: ',p.el('time',display,datetime=date),className='current-checkout-confirmation')
        def links():
            return p.el('p',p.el('a','View dated record',href=current['record_url']),' · ',p.el('a','Browse history',href='/verification-archive/'),className='reader-notice-links')
        def preserve_layout(node):
            """Keep the existing design/classes/copy buttons; change only live facts."""
            def update(item):
                classes=item.classes
                item.props['children']=[x for x in item.children if not (isinstance(x,p.Element) and x.classes & {'current-checkout-confirmation','original-commercial-date'})]
                for key in list(item.props):
                    if key in {'data-observed-at','data-observation-date','data-owner-current-record','data-current-record'}:
                        del item.props[key];item.opening=None
                if classes & MODULES:
                    item.props['data-verification-date']=date
                if item.tag=='a' and '/owner-records/' in str(item.props.get('href','')):
                    item.props['href']=current['record_url']
                if 'verified-at-checkout' in classes:
                    item.put(p.el('strong',STATUS),p.el('span','Last verified: '+display,className='verified-date'),p.el('em','View dated record'));return
                if 'artifact-result-line' in classes: item.put(example_text);return
                if 'artifact-status' in classes:
                    item.put(p.el('p','Promo example'),p.el('strong','Save CAD $7.00 (10%) on the CAD $70.00 item subtotal'),p.el('small','Ipamorelin 10 mg · quantity 1'));return
                if 'artifact-merchant-context' in classes: item.put('Use VIP10 for 10% off eligible merchandise.');return
                if 'ledger-copy' in classes:
                    for child in item.children:
                        if isinstance(child,p.Element) and child.tag=='h2': child.put('VIP10 · 10% off eligible merchandise')
                        if isinstance(child,p.Element) and child.tag=='p' and 'eyebrow' not in child.classes: child.put(example_text)
                if 'ledger-paper' in classes:
                    for child in item.children:
                        if isinstance(child,p.Element) and child.tag=='em': child.put('−CAD $7.00')
                        if isinstance(child,p.Element) and child.tag=='small': child.put('Ipamorelin 10 mg · promo example')
                if 'check-list' in classes:
                    item.put(p.el('span','VIP10 promo code'),p.el('span','10% eligible-subtotal discount'),p.el('span','Dated record history'));return
                if 'status-band-copy' in classes: item.put(status());return
                if 'promo-proof-label' in classes: item.put('VIP10 promo example')
                if 'promo-proof-card' in classes:
                    for child in item.children:
                        if isinstance(child,p.Element) and child.tag=='dl':
                            child.put(*[p.el('div',p.el('dt',label),p.el('dd',value)) for label,value in [('Product','Ipamorelin 10 mg'),('Item subtotal','CAD $70.00'),('VIP10 code discount','CAD $7.00'),('Promo rate','10%')]])
                if 'evidence-matrix' in classes:
                    labels=[('Code','VIP10 · '+STATUS+' · '+display),('Promo example','Ipamorelin 10 mg · quantity 1'),('VIP10 code discount','CAD $7.00 off CAD $70.00 (10%)'),('History','Browse dated records')]
                    for cell,(label,text) in zip([x for x in item.children if isinstance(x,p.Element)],labels):
                        for child in cell.children:
                            if isinstance(child,p.Element) and child.tag=='strong':child.put(label)
                            if isinstance(child,p.Element) and child.tag=='p':child.put(text)
                    return
                if 'evidence-visual-copy' in classes:
                    for child in item.children:
                        if isinstance(child,p.Element) and child.tag=='p' and 'eyebrow' not in child.classes:child.put('VIP10 code status, a product promo example and links to dated history.')
                if classes & {'verification-dashboard-grid-status','system-status-grid','verification-summary'}:
                    retained=len(json.loads((root/'verification-feed.json').read_text())['records'])
                    for card in item.children:
                        if not isinstance(card,p.Element):continue
                        label=p.plain(card.children[0]) if card.children else ''
                        for child in card.children:
                            if isinstance(child,p.Element) and child.tag in {'strong','small'}:
                                child.put(str(retained) if 'Retained records' in label and child.tag=='strong' else (display if child.tag=='strong' else STATUS))
                for child in item.children:
                    if isinstance(child,p.Element):update(child)
            update(node)
            node.props['children'].insert(0,status())
        def visit(node, historical=False):
            nonlocal seen
            if node.tag=='tr' or node.classes & p.PROTECTED_CLASSES:
                return
            classes=node.classes
            if node.tag=='script':
                if node.props.get('type')=='application/ld+json':
                    raw=p.plain(node)
                    try:
                        value=json.loads(raw);expected=schema(value)
                        if validate and value!=expected: raise ValueError('stale_current_jsonld:'+str(rel))
                        if not validate: node.put(p.dumps(expected))
                    except ValueError: raise ValueError('invalid_jsonld:'+str(rel))
                return
            if node.tag=='meta':
                key=node.props.get('name',node.props.get('property'))
                if validate and key in {'verification:date','verification:checkout-date'} and node.props.get('content')!=date: raise ValueError('stale_verification_meta:'+str(rel))
                if validate and key=='verification:record-reference' and node.props.get('content')!=current['record_reference']: raise ValueError('stale_record_meta:'+str(rel))
                if key in {'verification:date','verification:checkout-date'}: node.props['content']=date
                if key=='verification:record-reference': node.props['content']=current['record_reference']
                if key=='verification:publication-date': node.props['content']=modified
                if has_current and key in {'description','og:description','twitter:description'}:
                    title=next((p.plain(n) for n in p.descendants(doc.root) if n.tag=='title'),'Growth Guys VIP10')
                    node.props['content']=title+'. '+summary
            if classes & MODULES:
                seen += 1
                if validate:
                    if 'vip10-canada-proof' in classes:
                        if example_text not in p.plain(node) or node.props.get('data-example-record-reference')!=CART: raise ValueError('promo_example_binding_mismatch')
                        return
                    if node.props.get('data-verification-date')!=date or STATUS not in p.plain(node) or display not in p.plain(node): raise ValueError('stale_current_module:'+str(rel))
                    if re.search(r'2026-12-19|December 19, 2026|Bitcoin|Interac|48\.80|56\.70|TB-500|before payment|no payment',p.plain(node),re.I): raise ValueError('commercial_current_leak:'+str(rel))
                    return
                for key in list(node.props):
                    if key.startswith('data-') and key not in {'data-verification-date'}: del node.props[key]
                node.original_props = node.original_props or {}
                # Rebuild only the opening so removed commercial data attributes cannot survive.
                node.opening = None
                node.props['data-verification-date']=date
                if 'aria-label' in node.props: node.props['aria-label']='VIP10 current code status'
                if 'verified-at-checkout' in classes:
                    node.props['href']=current['record_url']
                    node.put(p.el('strong',STATUS),p.el('span','Last verified: '+display,className='verified-date'),p.el('em','View dated record'))
                elif 'hero-deck' in classes:
                    node.put(summary)
                elif 'vip10-canada-proof' in classes:
                    node.put(p.el('h2','VIP10 promo example',id='vip10-canada-proof-heading'),p.el('p',example_text) if example else p.el('p','Use VIP10 for 10% off eligible merchandise.'),p.el('p',p.el('a','Dated promo example',href='/owner-records/'+CART+'/')))
                    node.props['data-example-record-reference']=CART
                elif classes & {'verification-artifact','ledger-section','promo-proof-card','evidence-visual-summary','status-band','verification-dashboard-grid-status','system-status-grid','verification-summary'}:
                    preserve_layout(node)
                else:
                    # Preserve existing wrapper classes, fonts and stable H1/title outside these modules.
                    heading = 'Growth Guys promo code: VIP10' if 'current-record-refresh' in classes else 'VIP10 · 10% off'
                    heading_id=node.props.get('aria-labelledby')
                    node.put(p.el('h2',heading,**({'id':heading_id} if heading_id else {})),status(),links())
                return
            if has_current and node.tag=='p':
                text=p.plain(node)
                if ('TB-5005mg' in text or 'CAD 48.80' in text or 'Original commercial observation:' in text or
                    text.startswith(('The current record uses ','The record is limited to the visible guest-cart response.','VIP10 saved CAD 4.00','Verified at Checkout documented the 10% eligible-subtotal discount.','The checkout record shows the item discount, shipping, separate adjustment'))):
                    if not validate: node.put(summary+' Browse the dated history for previous records.')
                if rel.as_posix()=='index.html' and 'illustrative totals are 35.2%' in text and not validate:
                    node.put('20% sale followed by a 10% code reduction equals 28% effective merchandise savings in this historical promotion.')
            for child in node.children:
                if isinstance(child,p.Element): visit(child)
        visit(doc.root)
        if validate:
            head=original.split('</head>')[0]
            if has_current and re.search('December 19, 2026|2026-12-19|48\\.80|TB-500',head): raise ValueError('stale_current_metadata:'+str(rel))
            clean=re.sub(r'<tr\b[\s\S]*?</tr>', '', original, flags=re.I)
            for match in re.finditer(r'(?:Last verified:\s*(?:<[^>]+>)*|' + STATUS + r'(?:\s+on|\s*·)?\s+)((?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}|\d{4}-\d{2}-\d{2})',clean):
                if match[1] not in {date,display}: raise ValueError('contradictory_current_claim:'+str(rel))
            if '__next_f' in original: raise ValueError('stale_hydration:'+str(rel))
            continue
        projected=p.render(doc.root)
        if has_current:
            claim={'@context':'https://schema.org','@type':'Claim','text':'VIP10: '+STATUS,'temporalCoverage':date,'citation':current_url+'record.json'}
            projected=re.sub(r'<script\b[^>]*id="checkout-confirmation-schema"[^>]*>[\s\S]*?</script>', '', projected)
            projected=re.sub(r'<meta\b[^>]*name="verification:checkout-date"[^>]*>', '', projected)
            projected=projected.replace('</head>','<meta name="verification:checkout-date" content="'+date+'"><script type="application/ld+json" id="checkout-confirmation-schema">'+p.dumps(claim)+'</script></head>')
        if projected!=original:
            file.write_text(projected); changed.append('/'+str(rel).removesuffix('index.html'))
    sitemap=root/'sitemap.xml'
    raw=sitemap.read_text()
    url=HOST+current['record_url']
    def mod(match):
        block=match[0];loc=re.search(r'<loc>(.*?)</loc>',block)
        if loc and loc[1] in {HOST+x for x in changed}:
            block=re.sub(r'<lastmod>.*?</lastmod>','<lastmod>'+modified+'</lastmod>',block) if '<lastmod>' in block else block.replace('</url>','<lastmod>'+modified+'</lastmod></url>')
        return block
    if not validate:
        raw=re.sub(r'<url\b[^>]*>[\s\S]*?</url>',mod,raw)
        if '<loc>'+url+'</loc>' not in raw: raw=raw.replace('</urlset>','<url><loc>'+url+'</loc><lastmod>'+modified+'</lastmod></url></urlset>')
        sitemap.write_text(raw)
        route=root/'static-route-map.json'; mapping=json.loads(route.read_text());mapping[current['record_url']]=current['record_url']+'index.html';route.write_text(json.dumps(mapping,indent=2)+'\n')
        manifest=root/'deployment-manifest.json';value=json.loads(manifest.read_text()); count=len(re.findall('<loc>',raw));value['canonicalSnapshot'].update(publicRouteCount=count,sitemapUrlCount=count);manifest.write_text(json.dumps(value,indent=2)+'\n')
    if validate and seen==0: raise ValueError('date_only_current_modules_missing')
    print(json.dumps({'date_only_html_modules':seen,'changed_routes':changed,'verification_date':date}))

if __name__=='__main__': project(sys.argv[1], '--validate' in sys.argv)
