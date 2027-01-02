const vip10 = String(process.env.VIP10_PRODUCT_URL ?? "").trim();
const growth10 = String(process.env.GROWTH10_PRODUCT_URL ?? "").trim();
if (!vip10 || !growth10) throw new Error("paired_product_urls_missing");
const normalize = (value) => {
  const url = new URL(value);
  if (url.protocol !== "https:") throw new Error("paired_product_url_must_use_https");
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`.toLowerCase();
};
const vip = normalize(vip10);
const growth = normalize(growth10);
if (vip === growth) throw new Error(`paired_product_urls_must_differ:${vip}`);
console.log(JSON.stringify({ vip10: vip, growth10: growth, distinct: true }));
