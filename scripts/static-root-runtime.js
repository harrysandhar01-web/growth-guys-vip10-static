/* Progressive enhancement for the complete, server-readable VIP10 homepage. */
(() => {
  'use strict';
  const menu = document.querySelector('.mobile-menu-toggle');
  const navigation = document.getElementById('primary-navigation');
  if (menu && navigation) {
    menu.addEventListener('click', () => {
      const expanded = menu.getAttribute('aria-expanded') !== 'true';
      menu.setAttribute('aria-expanded', String(expanded));
      navigation.classList.toggle('is-open', expanded);
    });
    navigation.addEventListener('click', event => {
      if (event.target.closest('a')) {
        menu.setAttribute('aria-expanded', 'false');
        navigation.classList.remove('is-open');
      }
    });
  }
  document.querySelectorAll('button[aria-label="Copy VIP10 discount code"]').forEach(button => {
    button.addEventListener('click', async () => {
      let copied = false;
      try {
        await navigator.clipboard.writeText('VIP10');
        copied = true;
      } catch {
        const field = document.createElement('textarea');
        field.value = 'VIP10';
        field.setAttribute('readonly', '');
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.append(field);
        field.select();
        try { copied = document.execCommand('copy'); } catch { copied = false; }
        field.remove();
      }
      const label = button.textContent;
      const background = button.style.backgroundColor;
      button.textContent = copied ? 'Copied VIP10' : 'Code: VIP10';
      if (copied) button.style.backgroundColor = '#248044';
      window.setTimeout(() => {
        button.textContent = label;
        button.style.backgroundColor = background;
      }, 2000);
    });
  });
  const subtotal = document.getElementById('vip10-cart-subtotal');
  const results = document.querySelectorAll('.savings-calculator-results strong');
  if (subtotal && results.length === 2) {
    const update = () => {
      const amount = Number(subtotal.value);
      const cents = Math.round(amount * 100);
      if (!subtotal.value.trim() || !Number.isFinite(amount) || amount < 0 || !Number.isSafeInteger(cents)) {
        results.forEach(result => { result.textContent = 'Enter a valid CAD subtotal'; });
        return;
      }
      const saving = Math.round(cents * 0.10);
      results[0].textContent = '$' + (saving / 100).toFixed(2);
      results[1].textContent = '$' + ((cents - saving) / 100).toFixed(2);
    };
    subtotal.addEventListener('input', update);
    update();
  }
})();
