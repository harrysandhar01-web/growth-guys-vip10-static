import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

// This is a four-route, two-viewport regression probe, NOT a whole-site or WCAG audit.
// The inspector is shared with the guarded production checker. Direct execution serves
// only the already-prepared Pages tree; it never builds, projects, or reads source.
export async function captureWithRetries(page, output, stem, attempts, details = {}) {
  fs.mkdirSync(output, { recursive: true });
  try { fs.writeFileSync(path.join(output, stem + '.html'), await page.content()); }
  catch (error) { attempts.push({ ...details, stem, status: 'html_capture_failed', message: error.message }); }
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.screenshot({ path: path.join(output, stem + '.png'), fullPage: true, timeout: 15000 });
      attempts.push({ ...details, stem, attempt, at: new Date().toISOString(), status: 'original_capture_retained' });
      return true;
    } catch (error) {
      attempts.push({ ...details, stem, attempt, at: new Date().toISOString(), status: 'capture_failed', message: error.message });
    }
  }
  return false;
}

export async function measureSurface(page) {
  return page.evaluate(() => {
    const selector = e => {
      if (e.tagName === 'A' && e.hasAttribute('href')) {
        const stable = 'a[href="' + CSS.escape(e.getAttribute('href')) + '"]';
        if (document.querySelectorAll(stable).length === 1) return stable;
      }
      const parts = [];
      for (; e && e.nodeType === 1; e = e.parentElement) {
        if (e.id && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) { parts.unshift('#' + CSS.escape(e.id)); break; }
        if (['HEADER', 'FOOTER', 'MAIN', 'ARTICLE', 'NAV'].includes(e.tagName) && document.querySelectorAll(e.tagName.toLowerCase()).length === 1) { parts.unshift(e.tagName.toLowerCase()); break; }
        const siblings = e.parentElement ? [...e.parentElement.children].filter(x => x.tagName === e.tagName) : [e];
        parts.unshift(e.tagName.toLowerCase() + ':nth-of-type(' + (siblings.indexOf(e) + 1) + ')');
      }
      return parts.join(' > ');
    };
    const rect = r => ({ x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, right: r.right, bottom: r.bottom, left: r.left });
    const visible = e => {
      if (!e.getClientRects().length || !e.getBoundingClientRect().width || !e.getBoundingClientRect().height) return false;
      for (let a = e; a; a = a.parentElement) {
        const s = getComputedStyle(a);
        if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || Number(s.opacity) === 0 || a.hidden || a.inert) return false;
      }
      return true;
    };
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const rgba = color => {
      try {
        ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
        const p = ctx.getImageData(0, 0, 1, 1).data;
        return [p[0] / 255, p[1] / 255, p[2] / 255, p[3] / 255];
      } catch { return null; }
    };
    const over = (fg, bg) => [0, 1, 2].map(i => fg[i] * fg[3] + bg[i] * (1 - fg[3]));
    const luminance = c => c.map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [.2126, .7152, .0722][i], 0);
    const font = e => {
      const s = getComputedStyle(e), backgrounds = [], indeterminate = [];
      let opaqueFound = false;
      for (let a = e; a; a = a.parentElement) {
        const x = getComputedStyle(a);
        if (Number(x.opacity) < 1 || x.filter !== 'none' || x.backdropFilter !== 'none' || x.mixBlendMode !== 'normal') indeterminate.push('opacity_filter_or_blend:' + selector(a));
        if (!opaqueFound) {
          // Positioned siblings can paint behind text without appearing in its
          // ancestor background chain. Never infer white-on-white from that chain.
          const textBounds = e.getBoundingClientRect();
          for (const layer of a.children) {
            if (layer === e || layer.contains(e)) continue;
            const paint = getComputedStyle(layer), bounds = layer.getBoundingClientRect();
            if (!['absolute', 'fixed'].includes(paint.position) || !visible(layer)) continue;
            if (bounds.left > textBounds.left || bounds.right < textBounds.right || bounds.top > textBounds.top || bounds.bottom < textBounds.bottom) continue;
            if (layer.tagName === 'IMG' || paint.backgroundImage !== 'none') indeterminate.push('positioned_image_or_gradient_layer:' + selector(layer));
          }
          if (x.backgroundImage !== 'none') indeterminate.push('background_image_or_gradient:' + selector(a));
          const color = rgba(x.backgroundColor);
          if (!color) indeterminate.push('unresolved_background:' + selector(a));
          else { backgrounds.push(color); if (color[3] === 1) opaqueFound = true; }
        }
      }
      let bg = [1, 1, 1];
      for (const c of backgrounds.reverse()) bg = over(c, bg);
      const fg = rgba(s.color);
      if (!fg) indeterminate.push('unresolved_foreground');
      if (s.webkitTextFillColor && s.webkitTextFillColor !== s.color) indeterminate.push('different_text_fill');
      const ratio = fg && !indeterminate.length ? (Math.max(luminance(over(fg, bg)), luminance(bg)) + .05) / (Math.min(luminance(over(fg, bg)), luminance(bg)) + .05) : null;
      const size = parseFloat(s.fontSize), weight = parseInt(s.fontWeight, 10) || 400;
      const large = size >= 24 || (size >= 18.6667 && weight >= 700);
      return { family: s.fontFamily, sizePx: size, weight, lineHeight: s.lineHeight, lineHeightPx: s.lineHeight === 'normal' ? null : parseFloat(s.lineHeight), letterSpacing: s.letterSpacing, color: s.color, backgroundRgb: bg.map(v => Math.round(v * 255)), contrastRatio: ratio, contrastRequired: large ? 3 : 4.5, contrastStatus: ratio === null ? 'indeterminate' : ratio < (large ? 3 : 4.5) ? 'fail' : 'pass', indeterminateReasons: [...new Set(indeterminate)] };
    };
    const inline = e => {
      if (e.tagName !== 'A' || !['inline', 'inline-block'].includes(getComputedStyle(e).display)) return false;
      // The inline exception is for running text, not standalone inline-style nav/CTA links.
      const parent = e.parentElement;
      return !!parent && !!parent.closest('p, li, dd, td, blockquote') && [...parent.childNodes].some(n => n !== e && n.nodeType === 3 && n.textContent.trim());
    };
    const candidates = [...document.querySelectorAll('button, a[href], input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="tab"], [tabindex]:not([tabindex="-1"])')];
    const inventory = candidates.map(e => {
      const s = getComputedStyle(e), bounds = rect(e.getBoundingClientRect()), isVisible = visible(e);
      const enabled = !e.matches(':disabled') && e.getAttribute('aria-disabled') !== 'true';
      const label = (e.getAttribute('aria-label') || (e.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.innerText || '').join(' ').trim() || [...(e.labels || [])].map(n => n.innerText).join(' ').trim() || e.innerText || [...e.querySelectorAll('img[alt]')].map(n => n.alt).join(' ').trim() || e.getAttribute('alt') || e.getAttribute('title') || '').trim().replace(/\s+/g, ' ');
      const positionedAncestor = [e, ...function* () { for (let a = e.parentElement; a; a = a.parentElement) yield a; }()].find(a => ['absolute', 'fixed', 'sticky'].includes(getComputedStyle(a).position));
      return { selector: selector(e), tag: e.tagName.toLowerCase(), id: e.id || null, role: e.getAttribute('role'), type: e.getAttribute('type'), label, text: (e.innerText || '').trim().replace(/\s+/g, ' '), href: e.getAttribute('href'), resolvedHref: e.href || null, target: e.getAttribute('target'), download: e.hasAttribute('download'), inNavigation: !!e.closest('nav, header, [role="navigation"]'), visible: isVisible, enabled, excludedReason: !isVisible ? 'not_rendered_visible' : !enabled ? 'disabled' : null, inlineTextException: inline(e), bounds, clientRects: [...e.getClientRects()].map(rect), font: font(e), display: s.display, position: s.position, positionedAncestor: positionedAncestor ? selector(positionedAncestor) : null, expanded: e.getAttribute('aria-expanded'), controls: e.getAttribute('aria-controls'), hasForm: !!e.closest('form') };
    });
    for (const item of inventory) {
      if (!item.visible || !item.enabled) { item.target24 = { status: 'excluded', reason: item.excludedReason }; continue; }
      if (item.inlineTextException) { item.target24 = { status: 'inline_text_exception', criterion: 'WCAG_2.5.8_inline' }; continue; }
      const r = item.bounds;
      if (r.width >= 24 && r.height >= 24) item.target24 = { status: 'pass_size', criterion: 'WCAG_2.5.8' };
      else {
        const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
        const conflicts = inventory.filter(other => {
          if (other === item || !other.visible || !other.enabled || item.selector.startsWith(other.selector + ' > ') || other.selector.startsWith(item.selector + ' > ')) return false;
          // Content beneath fixed/sticky headers or an absolute dropdown is an
          // obstruction issue, checked by ordinary trials, not in-layer spacing.
          if (item.positionedAncestor !== other.positionedAncestor) return false;
          const b = other.bounds;
          if (b.width < 24 || b.height < 24) return Math.hypot(cx - b.x - b.width / 2, cy - b.y - b.height / 2) < 24 - .01;
          const dx = cx - Math.max(b.left, Math.min(cx, b.right)), dy = cy - Math.max(b.top, Math.min(cy, b.bottom));
          return Math.hypot(dx, dy) < 12 - .01;
        }).map(x => ({ selector: x.selector, label: x.label, bounds: x.bounds }));
        item.target24 = { status: conflicts.length ? 'fail_spacing' : 'spacing_exception', criterion: 'WCAG_2.5.8', circle: { cx, cy, radius: 12 }, conflicts };
      }
      item.target44 = { status: r.width >= 44 && r.height >= 44 ? 'pass_size' : 'below_enhanced_size', criterion: 'WCAG_2.5.5_enhanced_advisory_not_AA_failure' };
    }
    const bodyCopy = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode, e = node.parentElement, text = node.textContent.trim().replace(/\s+/g, ' ');
      if (!text || !e || !visible(e) || e.closest('script, style, noscript, svg, button, a, input, select, textarea, h1, h2, h3, h4, h5, h6, nav, header')) continue;
      if (!e.closest('main, article, p, li, td, th, dd, dt, blockquote, footer')) continue;
      const range = document.createRange(); range.selectNodeContents(node);
      bodyCopy.push({ selector: selector(e), text, bounds: rect(range.getBoundingClientRect()), font: font(e) });
    }
    return { documentUrl: location.href, viewport: { width: innerWidth, height: innerHeight }, scroll: { x: scrollX, y: scrollY }, scrollWidth: document.documentElement.scrollWidth, horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 2, inventory, bodyCopy };
  });
}

async function interactionState(page, locator) {
  return locator.evaluate(e => {
    const visible = n => !!n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden' && getComputedStyle(n).display !== 'none';
    const scope = e.parentElement;
    return { url: location.href, expanded: e.getAttribute('aria-expanded'), pressed: e.getAttribute('aria-pressed'), checked: e.getAttribute('aria-checked'), open: e.closest('details')?.open ?? null, label: (e.innerText || '').trim(), controlledVisible: (e.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean).map(id => ({ id, visible: !!document.getElementById(id) && visible(document.getElementById(id)) })), visibleText: [...document.querySelectorAll('body *')].filter(n => visible(n) && n.childElementCount === 0 && !n.closest('script, style, svg')).map(n => n.innerText?.trim()).filter(Boolean).join('\n'), nearbyHtml: scope?.outerHTML || '' };
  });
}

export async function inspectPage(page, { code, origin, routes, output, stem, captureAttempts }) {
  const surfaces = [{ state: 'initial', ...(await measureSurface(page)) }], interactions = [], findings = [];
  const findingKeys = new Set();
  const add = f => {
    const key = [f.kind, f.selector, f.text || '', f.before?.font?.contrastRatio ?? '', f.before?.target24?.status || ''].join('|');
    if (!findingKeys.has(key)) { findingKeys.add(key); findings.push(f); }
  };
  const analyze = surface => {
    if (surface.horizontalOverflow) add({ severity: 'failure', kind: 'disclosure_horizontal_overflow', state: surface.state, before: { viewport: surface.viewport, scrollWidth: surface.scrollWidth }, suggestion: 'Constrain only the revealed menu/disclosure width to the viewport; preserve ordinary hit-target checks and the original initial-route overflow rule.' });
    for (const c of surface.inventory.filter(x => x.visible && x.enabled)) {
      if (!c.label) add({ severity: 'failure', kind: 'missing_control_name', selector: c.selector, state: surface.state, before: c, suggestion: 'Add an accurate accessible name to this control.' });
      if (c.target24.status === 'fail_spacing') add({ severity: 'failure', kind: 'target24_spacing_failure', selector: c.selector, state: surface.state, label: c.label, before: c, suggestion: 'Increase this target to at least 24 CSS px in both dimensions, or separate its 24 px center circle from the recorded neighboring targets. A 44 px min-height is preferable for primary controls, not required for all AA links.' });
      if (c.target44?.status === 'below_enhanced_size') add({ severity: 'advisory', kind: 'target_below_44_enhanced', selector: c.selector, state: surface.state, label: c.label, bounds: c.bounds, target24: c.target24, note: 'Not an AA failure; inline and spacing exceptions are kept separate.' });
    }
    for (const t of surface.bodyCopy) {
      if (t.font.sizePx < 16) add({ severity: 'advisory', kind: 'body_copy_below_16px', selector: t.selector, text: t.text, state: surface.state, before: t, note: '16 px is a readability recommendation, not a WCAG minimum font-size rule.' });
      if (t.font.lineHeightPx !== null && t.font.lineHeightPx / t.font.sizePx < 1.4) add({ severity: 'advisory', kind: 'body_copy_tight_line_height', selector: t.selector, text: t.text, state: surface.state, before: t, note: 'Computed line-height alone is not a WCAG 1.4.12 text-spacing failure; no user-spacing override was tested.' });
      if (t.font.contrastStatus === 'fail') add({ severity: 'failure', kind: 'body_copy_contrast_failure', selector: t.selector, text: t.text, state: surface.state, before: t, suggestion: 'Change only this text color or its solid background to meet the recorded 4.5:1 (normal) or 3:1 (large) threshold; do not infer a fix from indeterminate samples.' });
      if (t.font.contrastStatus === 'indeterminate') add({ severity: 'indeterminate', kind: 'body_copy_contrast_indeterminate', selector: t.selector, text: t.text, state: surface.state, before: t, note: 'No contrast pass/fail is claimed for images/gradients, opacity, filters, blends or unresolved text paint.' });
    }
  };
  analyze(surfaces[0]);
  let failureCapture = 0;
  const captureFailure = async (item, kind) => {
    if (failureCapture++ < 12) await captureWithRetries(page, output, stem + '-control-failure-' + failureCapture, captureAttempts, { kind, selector: item.selector, label: item.label });
  };
  const probeNavigation = async surface => {
    for (const item of surface.inventory.filter(x => x.visible && x.enabled && (x.tag === 'a' || x.role === 'link'))) {
      const result = { kind: 'navigation', state: surface.state, selector: item.selector, label: item.label, href: item.href, before: item };
      interactions.push(result);
      if (item.inlineTextException) { result.status = 'inline_text_exception_geometry_recorded'; continue; }
      const locator = page.locator(item.selector);
      try {
        await locator.scrollIntoViewIfNeeded({ timeout: 3000 });
        result.beforeTrial = await locator.boundingBox();
        // Trial clicks perform Playwright's real visibility/stability/hit-target checks,
        // but never activate a link, create a popup or contact the merchant.
        await locator.click({ trial: true, timeout: 3000 });
        result.actionability = 'ordinary_click_trial_passed';
        let destination;
        try { destination = new URL(item.href, page.url()); } catch { result.status = 'invalid_destination'; throw Error('invalid_navigation_destination'); }
        const normalPath = destination.pathname.endsWith('/') ? destination.pathname : destination.pathname + '/';
        result.destinationPolicy = destination.origin !== origin ? 'external_destination_not_activated' : routes.includes(normalPath) ? 'four_route_destination_trial_only' : 'same_origin_outside_four_route_scope_not_activated';
        if (!['http:', 'https:'].includes(destination.protocol)) result.destinationPolicy = 'non_http_destination_not_activated';
        result.status = 'target_actionable_destination_not_activated';
      } catch (error) {
        result.status = 'actionability_failed'; result.message = error.message;
        add({ severity: 'failure', kind: 'navigation_actionability_failure', selector: item.selector, state: surface.state, label: item.label, before: item, beforeTrial: result.beforeTrial, message: error.message, suggestion: 'Remove only the recorded clipping/overlap or incorrect pointer interception so an ordinary click can reach this target.' });
        await captureFailure(item, 'navigation_actionability_failure');
      }
    }
  };
  // Trial navigation first: opening a menu must not hide the original inventory.
  await probeNavigation(surfaces[0]);
  const queue = surfaces[0].inventory.filter(x => x.visible && x.enabled && x.tag !== 'a' && x.role !== 'link' && !x.inlineTextException);
  const seen = new Set();
  for (let index = 0; index < queue.length && index < 150; index++) {
    const item = queue[index], key = item.selector;
    if (seen.has(key)) continue;
    seen.add(key);
    const result = { kind: 'control', selector: item.selector, label: item.label, before: item };
    interactions.push(result);
    const locator = page.locator(item.selector);
    try {
      if (!await locator.isVisible()) { result.status = 'no_longer_visible_after_prior_disclosure'; continue; }
      await locator.scrollIntoViewIfNeeded({ timeout: 3000 });
      result.beforeTrial = await locator.boundingBox();
      await locator.click({ trial: true, timeout: 3000 });
      result.actionability = 'ordinary_click_trial_passed';
      const safeButton = item.tag === 'button' || item.tag === 'summary' || ['button', 'tab', 'switch', 'checkbox'].includes(item.role);
      const unsafeForm = item.hasForm && (item.type === 'submit' || (item.tag === 'button' && !item.type));
      if (!safeButton || unsafeForm || ['file', 'submit', 'reset', 'image'].includes(item.type)) {
        result.status = 'actionable_activation_not_performed_no_data_or_submission';
        add({ severity: 'indeterminate', kind: 'control_activation_safety_excluded', selector: item.selector, before: item, note: 'Ordinary click trial only. No form submission, data entry, file chooser or reset is allowed.' });
        continue;
      }
      const before = await interactionState(page, locator);
      result.beforeState = before;
      if (/copy|copied/i.test(item.label)) await page.evaluate(() => navigator.clipboard.writeText('__isolated_browser_copy_probe__'));
      await locator.click({ timeout: 3000 });
      await page.waitForTimeout(180);
      const after = await interactionState(page, locator);
      result.afterState = after;
      if (/copy|copied/i.test(item.label)) {
        result.copiedCode = await page.evaluate(() => navigator.clipboard.readText());
        if (result.copiedCode !== code) throw Error('control_copy_code_mismatch:' + result.copiedCode);
        result.status = 'copy_code_passed';
      } else {
        const meaningfulChange = before.expanded !== after.expanded || before.pressed !== after.pressed || before.checked !== after.checked || before.open !== after.open || JSON.stringify(before.controlledVisible) !== JSON.stringify(after.controlledVisible) || before.visibleText !== after.visibleText;
        if (!meaningfulChange) throw Error('control_activation_no_observable_semantic_or_visible_change');
        result.status = 'observable_activation_passed';
        const revealed = { state: 'after:' + item.label, ...(await measureSurface(page)) };
        surfaces.push(revealed); analyze(revealed);
        // Only newly-revealed links need trials; previously-tested links stay recorded.
        const initialVisible = new Set(surfaces[0].inventory.filter(x => x.visible).map(x => x.selector + '|' + x.label));
        await probeNavigation({ ...revealed, inventory: revealed.inventory.filter(x => !initialVisible.has(x.selector + '|' + x.label)) });
        for (const extra of revealed.inventory.filter(x => x.visible && x.enabled && x.tag !== 'a' && x.role !== 'link')) {
          if (!seen.has(extra.selector) && !queue.some(x => x.selector === extra.selector)) queue.push(extra);
        }
        // Restore disclosures so each subsequent control is tested in a known state.
        await locator.scrollIntoViewIfNeeded({ timeout: 3000 });
        await locator.click({ timeout: 3000 });
        await page.waitForTimeout(100);
        result.restoreState = await interactionState(page, locator);
        result.restored = before.expanded === result.restoreState.expanded && before.open === result.restoreState.open;
      }
    } catch (error) {
      result.status = 'control_failed'; result.message = error.message;
      add({ severity: 'failure', kind: 'control_interaction_failure', selector: item.selector, label: item.label, before: item, beforeTrial: result.beforeTrial, beforeState: result.beforeState, afterState: result.afterState, message: error.message, suggestion: error.message.includes('no_observable') ? 'Wire only this control to the intended disclosure/state update and expose its expanded state; preserve the recorded before geometry.' : 'Fix only this target’s clipping/overlap or handler; do not use forced clicks or hide the control to pass.' });
      await captureFailure(item, 'control_interaction_failure');
    }
  }
  await page.evaluate(() => window.scrollTo(0, 0));
  const counts = { visibleEnabledControls: surfaces[0].inventory.filter(x => x.visible && x.enabled && x.tag !== 'a' && x.role !== 'link').length, visibleEnabledLinks: surfaces[0].inventory.filter(x => x.visible && x.enabled && (x.tag === 'a' || x.role === 'link')).length, nonInlineControlsProbed: interactions.filter(x => x.kind === 'control').length, navigationTargetsProbed: interactions.filter(x => x.kind === 'navigation' && x.actionability).length, inlineExceptions: surfaces[0].inventory.filter(x => x.visible && x.target24?.status === 'inline_text_exception').length, spacingExceptions: surfaces[0].inventory.filter(x => x.visible && x.target24?.status === 'spacing_exception').length, failures: findings.filter(x => x.severity === 'failure').length, advisories: findings.filter(x => x.severity === 'advisory').length, indeterminate: findings.filter(x => x.severity === 'indeterminate').length };
  return { scope: 'four_existing_routes_only_not_full_site_or_full_accessibility_audit', targetRules: { minimum: '24px size OR valid center-circle spacing; running-text inline exception', enhanced44: 'advisory; existing 44px evidence-link requirement is unchanged', bodyFont16: 'readability advisory, not WCAG minimum', contrast: 'computed solid-color samples only; uncertain paint is indeterminate' }, surfaces, interactions, findings, counts, status: counts.failures ? 'extended_checks_failed' : 'extended_checks_passed_with_advisories_or_indeterminate' };
}

async function selfTest() {
  const { chromium } = await import('../tools/independent-runner/node_modules/playwright/index.mjs');
  const version = JSON.parse(fs.readFileSync(new URL('../tools/independent-runner/node_modules/playwright/package.json', import.meta.url))).version;
  assert.equal(version, '1.56.1');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const blocked = [];
  await context.route('**/*', route => { blocked.push(route.request().url()); return route.abort('blockedbyclient'); });
  await context.routeWebSocket('**/*', socket => socket.close());
  try {
    const page = await context.newPage();
    await page.setContent(`<style>body{background:white;color:black;font:16px/1.5 Arial}button{display:block;margin:32px 0}.tiny{width:10px;height:10px;padding:0}.dense{display:inline-block;width:10px;height:10px;padding:0;margin:0}.gradient{background:linear-gradient(white,gray)}</style><main>
      <label for="explicit">Explicit subtotal <small>CAD</small></label><input id="explicit" type="number">
      <label>Implicit subtotal <input id="implicit" type="number"></label>
      <label for="priority">Native overridden</label><input id="priority" aria-label="Priority name">
      <button id="image-name"><img alt="Image accessible name"></button>
      <p>Running text with <a id="inline" href="/">inline link</a> in a sentence.</p>
      <button id="spaced" class="tiny" aria-label="Spaced tiny"></button>
      <button id="dense1" class="dense" aria-label="Dense one"></button><button id="dense2" class="dense" aria-label="Dense two"></button>
      <p id="solid">Solid readable sample</p><p id="gradient" class="gradient">Gradient uncertain sample</p><p id="low" style="color:rgb(180,180,180)">Low contrast sample</p>
      <section style="position:relative;isolation:isolate"><div style="position:absolute;inset:0;z-index:-1;background:linear-gradient(black,gray)"></div><p id="layered" style="color:white">Positioned gradient sample</p></section>
    </main>`);
    const surface = await measureSurface(page);
    const control = id => surface.inventory.find(x => x.id === id);
    assert.equal(control('explicit').label, 'Explicit subtotal CAD');
    assert.equal(control('implicit').label, 'Implicit subtotal');
    assert.equal(control('priority').label, 'Priority name');
    assert.equal(control('image-name').label, 'Image accessible name');
    assert.equal(control('inline').target24.status, 'inline_text_exception');
    assert.equal(control('spaced').target24.status, 'spacing_exception');
    assert.equal(control('dense1').target24.status, 'fail_spacing');
    assert.equal(surface.bodyCopy.find(x => x.text === 'Solid readable sample').font.contrastStatus, 'pass');
    assert.equal(surface.bodyCopy.find(x => x.text === 'Gradient uncertain sample').font.contrastStatus, 'indeterminate');
    assert.equal(surface.bodyCopy.find(x => x.text === 'Low contrast sample').font.contrastStatus, 'fail');
    assert.equal(surface.bodyCopy.find(x => x.text === 'Positioned gradient sample').font.contrastStatus, 'indeterminate');
    await page.setContent('<a id="under" href="/" style="position:static;display:inline-block;width:10px;height:10px">Under</a><nav style="position:absolute;left:8px;top:8px"><a href="/" style="display:block;width:44px;height:44px">Overlay</a></nav>');
    assert.equal((await measureSurface(page)).inventory.find(x => x.id === 'under').target24.status, 'spacing_exception');
    await page.setContent('<div><div>Temporary hydration wrapper</div><div><header><a href="/">Stable header navigation</a></header><main><button>Stable main control</button></main></div></div>');
    const beforeHydration = await measureSurface(page);
    await page.evaluate(() => document.body.firstElementChild.firstElementChild.remove());
    for (const item of beforeHydration.inventory) assert.equal(await page.locator(item.selector).count(), 1);
    console.log(JSON.stringify({ status: 'isolated_detector_fixtures_passed', playwrightVersion: version, browser: browser.version(), assertions: 14, requestsBlocked: blocked, sourceRead: false, dataEntered: false, merchantContacted: false }));
  } finally { await context.close(); await browser.close(); }
}

async function isolatedMain() {
  if (process.argv[2] === '--self-test') return selfTest();
  const root = path.resolve(process.argv[2] || '.pages-deploy');
  const code = process.env.SITE_CODE;
  if (!['VIP10', 'GROWTH10'].includes(code)) throw Error('SITE_CODE_must_be_VIP10_or_GROWTH10');
  if (!fs.existsSync(path.join(root, 'api/current-record.json'))) throw Error('prepared_Pages_tree_required');
  const output = path.resolve(process.env.ISOLATED_BROWSER_OUTPUT || 'private-results/isolated-browser');
  const server = http.createServer((req, res) => {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { res.writeHead(400).end(); return; }
    let file = path.resolve(root, '.' + pathname);
    if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
    if (!fs.realpathSync(file).startsWith(fs.realpathSync(root) + path.sep)) { res.writeHead(403).end(); return; }
    const types = { '.html': 'text/html; charset=utf-8', '.json': 'application/json', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    if (req.method === 'HEAD') res.end(); else fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const { verifyProductionBrowser } = await import('./verify-production-browser.mjs');
    await verifyProductionBrowser({ code, origin: 'http://127.0.0.1:' + server.address().port, canonicalOrigin: code === 'VIP10' ? 'https://growthguysvip10.ca' : 'https://growthguysgrowth10.ca', preparedRoot: root, output, isolated: true });
  } finally { await new Promise(resolve => server.close(resolve)); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  isolatedMain().catch(error => { console.error(error.stack); process.exitCode = 1; });
}
