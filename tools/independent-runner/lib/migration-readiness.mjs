function normalizedPath(value) {
  const url = new URL(value, "https://placeholder.invalid");
  const path = url.pathname || "/";
  return path === "/" ? "/" : `${path.replace(/\/+$/, "")}/`;
}

function unique(values) {
  return [...new Set(values)];
}

const DYNAMIC_CONTROL_PLANE_CAPABILITIES = Object.freeze([
  "ownerAuthentication",
  "originalEvidenceRetention",
  "validatorGatedAcceptance",
  "verificationPublication",
  "scheduledVerification",
  "databaseCurrentRecord",
]);

/**
 * Compares public route inventory to a static build map. It is a local planning function only:
 * it cannot modify DNS, GitHub Pages, a CDN, a deployment, or a public site.
 */
export function assessStaticMigration({ site, canonicalOrigin, liveUrls, stagedRouteMap, aliasHosts = [], dynamicControlPlane = {} }) {
  if (typeof site !== "string" || site.trim() === "") throw new Error("site_required");
  if (!/^https:\/\//.test(canonicalOrigin ?? "")) throw new Error("https_canonical_origin_required");
  if (!Array.isArray(liveUrls) || liveUrls.length === 0) throw new Error("live_route_inventory_required");
  if (!stagedRouteMap || typeof stagedRouteMap !== "object") throw new Error("staged_route_map_required");

  const livePaths = unique(liveUrls.map(normalizedPath)).sort();
  const stagedPaths = unique(Object.keys(stagedRouteMap).map(normalizedPath)).sort();
  const missingRoutes = livePaths.filter((path) => !stagedPaths.includes(path));
  const unexpectedStagedRoutes = stagedPaths.filter((path) => !livePaths.includes(path));
  const aliases = unique(aliasHosts.filter((host) => typeof host === "string" && host.trim() !== ""));
  const missingDynamicCapabilities = DYNAMIC_CONTROL_PLANE_CAPABILITIES
    .filter((capability) => dynamicControlPlane[capability] !== true);

  const blockers = [];
  if (missingRoutes.length > 0) blockers.push("route_parity_incomplete");
  if (aliases.length === 0) blockers.push("alias_inventory_incomplete");
  if (missingDynamicCapabilities.length > 0) blockers.push("dynamic_control_plane_incomplete");

  return Object.freeze({
    site,
    canonicalOrigin,
    liveRouteCount: livePaths.length,
    stagedRouteCount: stagedPaths.length,
    missingRoutes,
    unexpectedStagedRoutes,
    aliasHosts: aliases,
    missingDynamicCapabilities,
    eligibleForDomainCutover: blockers.length === 0,
    blockers,
    requiredChecks: [
      "route_content_parity",
      "metadata_and_jsonld_parity",
      "sitemap_and_feed_parity",
      "canonical_and_trailing_slash_parity",
      "alias_redirect_parity",
      "dynamic_control_plane_parity",
      "crawler_html_readback",
      "rollback_origin_confirmed",
    ],
  });
}
