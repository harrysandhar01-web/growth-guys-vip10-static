import { SITE_PROFILES } from "./control-core.mjs";

export function assessVisibleCart({ profileId, productName, cartText, subtotalMinor, discountMinor, totalMinor, successNotice, observedAt }) {
  const profile = SITE_PROFILES[profileId];
  if (!profile) throw new Error("unknown_profile");
  const validTime = typeof observedAt === "string" && !Number.isNaN(Date.parse(observedAt));
  const text = typeof cartText === "string" ? cartText : "";
  const codeVisible = new RegExp("\\b" + profile.requiredCode + "\\b", "i").test(text);
  const productVisible = typeof productName === "string" && productName.trim().length > 0 && text.includes(productName.trim());
  const numbers = [subtotalMinor, discountMinor, totalMinor].every(Number.isSafeInteger);
  const arithmetic = numbers && subtotalMinor > 0 && discountMinor > 0 &&
    Math.abs((subtotalMinor - discountMinor) - totalMinor) <= 1;
  const tenPercent = arithmetic && Math.abs(discountMinor - Math.round(subtotalMinor * 0.1)) <= 1;
  const accepted = Boolean(validTime && codeVisible && productVisible && successNotice && tenPercent);
  return { accepted, observationType: "cart", checkoutVerified: false, checkoutPublicationEligible: false, profileId, code: profile.requiredCode, codeVisible, productVisible,
    arithmetic: Boolean(arithmetic), tenPercent: Boolean(tenPercent), successNotice: Boolean(successNotice),
    observedAt, subtotalMinor, discountMinor, totalMinor };
}

export function parseVisibleMoney(text, label) {
  const lines = String(text ?? "").split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const idx = lines.findIndex(line => new RegExp("^" + label + "(?:\\s|:|$)", "i").test(line));
  if (idx < 0) return null;
  const candidate = lines[idx].replace(new RegExp("^" + label + "(?:\\s*:?\\s*)", "i"), "") || lines[idx + 1] || "";
  const match = candidate.match(/(?:CAD\s*)?(-?\s*\$?\s*[0-9][0-9,]*(?:\.[0-9]{2})?)/i);
  if (!match) return null;
  const value = Number(match[1].replaceAll(",", "").replaceAll("$", "").replaceAll(" ", ""));
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}
