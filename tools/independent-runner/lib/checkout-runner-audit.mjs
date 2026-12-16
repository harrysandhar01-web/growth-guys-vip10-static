export async function auditCheckout(page) {
  return page.evaluate(() => {
    const sensitive = /(?:billing|shipping)_(?:email|phone|first_name|last_name|company|address_1|address_2|city|postcode)|password|(?:^|_)(?:card|cc|iban|cvc|cvv)(?:_|$)/i;
    const fields = [...document.querySelectorAll('input,select,textarea')]
      .filter(el => sensitive.test(el.name || el.id) && !['hidden','submit','button'].includes(el.type))
      .map(el => ({ name: el.name || el.id, type: el.type || el.tagName.toLowerCase(), value: el.value || '', blank: !String(el.value || '').trim() }));
    const selected = [...document.querySelectorAll('input[name="payment_method"]')].find(el => el.checked);
    const label = selected ? document.querySelector(`label[for="${CSS.escape(selected.id)}"]`)?.innerText.trim() || null : null;
    return { form_value_audit: Object.fromEntries(fields.map(f => [f.name, f.value])), form_field_observations: fields,
      allSensitiveBlank: fields.every(f => f.blank), payment_method_selected: Boolean(selected), payment_method: label,
      gateway: selected?.value || null };
  });
}
export async function cleanCartAudit(page) {
  return page.evaluate(() => ({
    itemCount: [...document.querySelectorAll('.woocommerce-cart-form .cart_item')].filter(el => el.getClientRects().length).length,
    emptyVisible: [...document.querySelectorAll('.cart-empty, .wc-block-cart__empty-cart__title')].some(el => el.getClientRects().length),
    couponCount: [...document.querySelectorAll('.cart-discount')].filter(el => el.getClientRects().length).length,
  }));
}
