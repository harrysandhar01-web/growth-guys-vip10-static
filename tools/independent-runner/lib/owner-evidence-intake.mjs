const SHA256 = /^[a-f0-9]{64}$/i;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function issue(code, detail) {
  return { code, detail };
}

/**
 * Builds a private owner-accepted evidence package from genuine retained evidence.
 * One original item is sufficient. Unknown fields and timestamp precision are preserved.
 * No mutation, upload, browser execution, owner-route call, record creation, or publication occurs.
 */
export function intakeOwnerSuppliedEvidence(input) {
  const errors = [];
  const warnings = [];

  if (!input || typeof input !== "object") {
    return { acceptedForReview: false, status: "rejected", errors: [issue("package_required")], warnings: [], package: null };
  }
  if (!input.profileId || !["vip10", "growth10"].includes(input.profileId)) errors.push(issue("profile_required"));
  if (input.source !== "owner-supplied") errors.push(issue("owner_supplied_source_required"));
  if (input.ownerAttestation !== true) errors.push(issue("owner_attestation_required"));
  const expectedCode = input.profileId === "vip10" ? "VIP10" : input.profileId === "growth10" ? "GROWTH10" : null;
  if (expectedCode && input.code !== expectedCode) errors.push(issue("site_code_mismatch"));
  if (!input.observation?.date || !DATE_ONLY.test(input.observation.date)) errors.push(issue("observation_date_required"));
  if (input.observation?.timezone != null && typeof input.observation.timezone !== "string") errors.push(issue("observation_timezone_invalid"));
  if (input.observation?.context != null && typeof input.observation.context !== "string") errors.push(issue("observation_context_invalid"));

  if (!Array.isArray(input.originals) || input.originals.length === 0) {
    errors.push(issue("original_attachment_required"));
  } else {
    for (const original of input.originals) {
      if (original?.kind !== "original-screenshot") errors.push(issue("original_kind_required"));
      if (!SHA256.test(original?.sha256 ?? "")) errors.push(issue("original_hash_invalid"));
      if (!/^https:\/\//.test(original?.url ?? "")) errors.push(issue("original_https_url_required"));
      if (original?.capturedAt != null && !SOURCE_TIMESTAMP.test(original.capturedAt)) errors.push(issue("capture_timestamp_invalid"));
      if (original?.altered === true) errors.push(issue("altered_attachment_not_eligible"));
    }
  }

  if (input.observation?.observedAt != null && !SOURCE_TIMESTAMP.test(input.observation.observedAt)) {
    errors.push(issue("observed_at_invalid"));
  }
  if (!input.observation?.observedAt) {
    warnings.push(issue("observation_time_unknown", "No exact observation time was supplied; retain the date without inventing a time."));
  }
  if (!input.visibleFacts || typeof input.visibleFacts !== "object" || Object.keys(input.visibleFacts).length === 0) {
    warnings.push(issue("visible_facts_not_supplied", "Publish only fields established by the retained original; leave all others unknown."));
  }

  if (errors.length) {
    return { acceptedForReview: false, status: "rejected", errors, warnings, package: null };
  }

  const evidencePackage = {
    schemaVersion: 2,
    kind: "owner_supplied_evidence_package",
    profileId: input.profileId,
    code: input.code ?? null,
    source: "owner-supplied",
    ownerAttestation: true,
    observation: {
      date: input.observation.date,
      timezone: input.observation.timezone ?? null,
      observedAt: input.observation.observedAt ?? null,
      context: input.observation.context ?? null,
    },
    originals: input.originals.map((original) => ({
      kind: original.kind,
      sha256: original.sha256,
      url: original.url,
      ...(original.capturedAt != null ? { capturedAt: original.capturedAt } : {}),
      altered: false,
    })),
    visibleFacts: clone(input.visibleFacts ?? {}),
    intakeStatus: "owner_accepted_pending_publication",
    publication: { state: "not_published", reason: "awaiting_existing_publisher" },
  };

  return {
    acceptedForReview: true,
    status: "owner_accepted_pending_publication",
    errors: [],
    warnings,
    package: evidencePackage,
  };
}
