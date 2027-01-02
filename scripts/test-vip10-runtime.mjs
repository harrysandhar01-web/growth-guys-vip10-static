import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const runtime = fs.readFileSync(new URL('./static-root-runtime.js', import.meta.url), 'utf8');
function fixture(clipboardWorks = true) {
  const events = {};
  const menu = { attributes: { 'aria-expanded': 'false' }, getAttribute(k) { return this.attributes[k]; }, setAttribute(k, v) { this.attributes[k] = v; }, addEventListener(k, fn) { events['menu:' + k] = fn; } };
  const classes = new Set();
  const nav = { style: {}, classList: { toggle(k, on) { if (on) classes.add(k); else classes.delete(k); }, remove(k) { classes.delete(k); }, contains(k) { return classes.has(k); } }, addEventListener(k, fn) { events['nav:' + k] = fn; } };
  const button = { textContent: 'Copy code', style: {}, addEventListener(k, fn) { events['copy:' + k] = fn; } };
  const subtotal = { value: '150', addEventListener(k, fn) { events['subtotal:' + k] = fn; } };
  const results = [{}, {}];
  const clipboard = []; const timers = []; let fallbackCopied = false;
  const document = { querySelector: q => q === '.mobile-menu-toggle' ? menu : null,
    getElementById: id => id === 'primary-navigation' ? nav : id === 'vip10-cart-subtotal' ? subtotal : null,
    querySelectorAll: q => q.startsWith('button') ? [button] : q === '.savings-calculator-results strong' ? results : [],
    createElement: () => ({ style: {}, setAttribute() {}, select() {}, remove() {} }), body: { append() {} },
    execCommand: command => { fallbackCopied = command === 'copy'; return fallbackCopied; } };
  vm.runInNewContext(runtime, { document, navigator: { clipboard: { async writeText(text) { if (!clipboardWorks) throw Error('denied'); clipboard.push(text); } } }, window: { setTimeout: fn => timers.push(fn) } });
  return { events, menu, nav, button, subtotal, results, clipboard, timers, fallback: () => fallbackCopied };
}
test('menu toggle closes after internal navigation', () => {
  const f = fixture(); f.events['menu:click'](); assert.equal(f.menu.attributes['aria-expanded'], 'true'); assert.equal(f.nav.classList.contains('is-open'), true);
  assert.equal(f.nav.style.display, undefined);
  f.events['menu:click'](); assert.equal(f.menu.attributes['aria-expanded'], 'false'); assert.equal(f.nav.classList.contains('is-open'), false);
  f.events['menu:click']();
  f.events['nav:click']({ target: { closest: () => ({}) } }); assert.equal(f.menu.attributes['aria-expanded'], 'false'); assert.equal(f.nav.classList.contains('is-open'), false);
});
test('copy writes exact VIP10 code and resets feedback', async () => {
  const f = fixture(); await f.events['copy:click'](); assert.deepEqual(f.clipboard, ['VIP10']); assert.equal(f.button.textContent, 'Copied VIP10');
  f.timers[0](); assert.equal(f.button.textContent, 'Copy code');
});
test('copy has a browser clipboard-denial fallback', async () => {
  const f = fixture(false); await f.events['copy:click'](); assert.equal(f.fallback(), true); assert.equal(f.button.textContent, 'Copied VIP10');
});
test('CAD calculator updates arithmetic only and rejects invalid subtotals', () => {
  const f = fixture(); assert.deepEqual(f.results.map(r => r.textContent), ['$15.00', '$135.00']);
  f.subtotal.value = '360'; f.events['subtotal:input'](); assert.deepEqual(f.results.map(r => r.textContent), ['$36.00', '$324.00']);
  for (const invalid of ['', '-1', 'NaN', 'Infinity', '9999999999999999999']) { f.subtotal.value = invalid; f.events['subtotal:input'](); assert.equal(f.results[0].textContent, 'Enter a valid CAD subtotal'); }
});
test('runtime has no network, checkout or personal-data requests', () => {
  assert.doesNotMatch(runtime, /fetch\(|XMLHttpRequest|sendBeacon|checkout|payment|localStorage/);
});

test('redirected API readbacks preserve the cache probe only on cache-busted requests', async () => {
  const source = fs.readFileSync(new URL('./confirm-live-publication.mjs', import.meta.url), 'utf8');
  const request = source.slice(source.indexOf('async function request('), source.indexOf('function walkFiles('));
  const origin = 'https://growthguysvip10.ca';
  for (const bust of [false, true]) {
    const calls = [];
    const fetch = async (url, options) => {
      calls.push(new URL(url));
      assert.equal(options.redirect, 'manual');
      if (calls.length === 1) return new Response(null, {status: 301, headers: {Location: '/api/variants/?slash=1'}});
      return {ok: true, url: url.href, arrayBuffer: async () => new ArrayBuffer(0)};
    };
    const read = vm.runInNewContext(request + '\nrequest', {origin, URL, fetch, AbortSignal, Buffer, process: {env: {}}});
    await read('/api/variants', bust, 'alias_check');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].searchParams.get('slash'), '1');
    assert.equal(calls[0].searchParams.has('alias_check'), bust);
    assert.equal(calls[1].searchParams.get('alias_check'), calls[0].searchParams.get('alias_check'));
  }
});

for (const probe of ['asset_check','alias_check']) {
  for (const statuses of [[503,200],[502,504,200],[503,503,503],[403],[404],[429]]) {
    test(probe+' GET recovery '+statuses.join('/'), async () => {
      const source = fs.readFileSync(new URL('./confirm-live-publication.mjs', import.meta.url),'utf8');
      const request = source.slice(source.indexOf('async function request('),source.indexOf('function walkFiles('));
      const origin='https://growthguysvip10.ca';
      const calls=[], delays=[];
      const fetch=async (url,options)=>{
        assert.equal(options.method ?? 'GET','GET');
        assert.equal(options.redirect,'manual');
        calls.push(url.href);
        const status=statuses[calls.length-1];
        return {status,ok:status===200,url:url.href,arrayBuffer:async()=>new ArrayBuffer(0)};
      };
      const read=vm.runInNewContext(request+'\nrequest',{origin,URL,fetch,AbortSignal,Buffer,process:{env:{}},sleep:ms=>delays.push(ms)});
      const pending=read('/verification-archive/vip10-observed-20261023-040550/record.json',probe==='alias_check',probe);
      if (statuses.at(-1)===200) assert.equal((await pending).attempt,statuses.length);
      else await assert.rejects(pending,/HTTP\/origin mismatch/);
      assert.equal(calls.length,statuses.length);
      assert.equal(new Set(calls).size,1);
      assert.deepEqual(delays,[1000,2000].slice(0,statuses.length-1));
    });
  }
}
