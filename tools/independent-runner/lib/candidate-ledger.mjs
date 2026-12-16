import { verifyPublicationReceipt } from "./control-core.mjs";

const clone = (value) => JSON.parse(JSON.stringify(value));

function keyOf(candidate) {
  if (!candidate?.profileId || !candidate?.eventKey) {
    throw new Error("candidate_profile_and_event_key_required");
  }
  return `${candidate.profileId}:${candidate.eventKey}`;
}

function nowIso(clock) {
  return clock().toISOString();
}

/**
 * In-memory-only candidate lifecycle for local behavior testing.
 * No file, network, database, scheduler, or publication side effect exists here.
 */
export class CandidateLedger {
  #entries = new Map();
  #clock;

  constructor({ clock = () => new Date() } = {}) {
    this.#clock = clock;
  }

  stage(candidate) {
    const key = keyOf(candidate);
    const existing = this.#entries.get(key);

    if (existing) {
      if (existing.candidate.evidenceHash !== candidate.evidenceHash) {
        return { ok: false, reason: "event_key_conflicts_with_different_evidence", entry: clone(existing) };
      }
      return { ok: true, idempotent: true, entry: clone(existing) };
    }

    const entry = {
      key,
      profileId: candidate.profileId,
      eventKey: candidate.eventKey,
      candidate: clone(candidate),
      state: "staged",
      receipt: null,
      publication: null,
      audit: [{ at: nowIso(this.#clock), action: "staged", detail: candidate.reviewStatus }],
    };
    this.#entries.set(key, entry);
    return { ok: true, idempotent: false, entry: clone(entry) };
  }

  reject(candidate, reason) {
    const key = keyOf(candidate);
    const entry = this.#entries.get(key);
    if (!entry) return { ok: false, reason: "candidate_not_staged" };
    if (entry.state !== "staged") return { ok: false, reason: "candidate_not_reviewable", entry: clone(entry) };

    entry.state = "rejected";
    entry.audit.push({ at: nowIso(this.#clock), action: "rejected", detail: reason });
    return { ok: true, entry: clone(entry) };
  }

  accept(candidate, receipt) {
    const key = keyOf(candidate);
    const entry = this.#entries.get(key);
    if (!entry) return { ok: false, reason: "candidate_not_staged" };
    if (entry.state !== "staged") return { ok: false, reason: "candidate_not_reviewable", entry: clone(entry) };

    const check = verifyPublicationReceipt(entry.candidate, receipt);
    if (!check.valid) return { ok: false, reason: check.reason, entry: clone(entry) };

    entry.state = "accepted";
    entry.receipt = clone(receipt);
    entry.audit.push({ at: nowIso(this.#clock), action: "accepted", detail: receipt.publishedAt });
    return { ok: true, entry: clone(entry) };
  }

  markPublished(candidate, publication) {
    const key = keyOf(candidate);
    const entry = this.#entries.get(key);
    if (!entry) return { ok: false, reason: "candidate_not_staged" };
    if (entry.state !== "accepted") return { ok: false, reason: "acceptance_required_before_publication", entry: clone(entry) };
    if (!publication?.url || !/^https:\/\//.test(publication.url) || !publication?.publishedAt) {
      return { ok: false, reason: "publication_url_and_time_required", entry: clone(entry) };
    }

    entry.state = "published_pending_readback";
    entry.publication = clone(publication);
    entry.audit.push({ at: nowIso(this.#clock), action: "published", detail: publication.url });
    return { ok: true, entry: clone(entry) };
  }

  markReadbackConfirmed(candidate, readback) {
    const key = keyOf(candidate);
    const entry = this.#entries.get(key);
    if (!entry) return { ok: false, reason: "candidate_not_staged" };
    if (entry.state !== "published_pending_readback") {
      return { ok: false, reason: "publication_required_before_readback", entry: clone(entry) };
    }
    if (readback?.profileId !== entry.profileId || readback?.eventKey !== entry.eventKey || readback?.passed !== true) {
      return { ok: false, reason: "readback_identity_or_success_invalid", entry: clone(entry) };
    }

    entry.state = "readback_confirmed";
    entry.audit.push({ at: nowIso(this.#clock), action: "readback_confirmed", detail: readback.checkedAt ?? null });
    return { ok: true, entry: clone(entry) };
  }

  get(profileId, eventKey) {
    const entry = this.#entries.get(`${profileId}:${eventKey}`);
    return entry ? clone(entry) : null;
  }

  list(profileId) {
    return [...this.#entries.values()]
      .filter((entry) => entry.profileId === profileId)
      .map(clone);
  }
}
