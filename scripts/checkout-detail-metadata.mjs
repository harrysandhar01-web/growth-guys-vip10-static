// Render only public observation facts. Keep the exact UTC instant separate from the Toronto day.
export function withCheckoutMetadata(html, record, domain) {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone:'America/Toronto' }).format(new Date(record.observed_at));
  for (const declared of [record.verification_date, record.public_verification_date, record.checkout_confirmation?.verification_date]) {
    if (declared !== undefined && declared !== day) throw Error('checkout_detail_date_mismatch');
  }
  const page = {
    '@context':'https://schema.org', '@type':'WebPage',
    url: 'https://' + domain + record.record_url,
    name: record.code + ' checkout verification on ' + day,
    temporalCoverage: day,
    datePublished: record.published_at,
    description: record.product_name + ' — CAD ' + record.discount_cad + ' code discount. Displayed total CAD ' + record.total_cad + '.',
    image: { '@type':'ImageObject', contentUrl: 'https://' + domain + record.evidence_url, dateCreated: record.observed_at }
  };
  const data = JSON.stringify(page).replaceAll('<', '\\u003c');
  const tag = '<script type="application/ld+json" id="checkout-observation">' + data + '</script>';
  if (!html.includes('</head>')) throw Error('checkout_record_head_missing');
  return html.replace(/<script type="application\/ld\+json" id="checkout-observation">.*?<\/script>/g, '').replace('</head>', () => tag + '</head>');
}
