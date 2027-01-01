// Shared page state for app.js, site-actions.js and site.js (same module
// instance in the page). The binding is the Phase 5 gate: a check result, the
// exact peer it checked, the visitor's check consent and their separate
// proceed consent are tied together by result id. Checking a new peer
// replaces the binding wholesale, so a stale ALLOW for peer A can never
// supply peer A after peer B was checked, and proceed consent never carries
// across results.

export const state = {
  pickedSample: "good-peer",
  typedUrl: "",
  lastResult: null,
  // origin -> "allowed" | "declined" for the check fetch itself.
  checkConsent: {},
  // Current binding: {resultId, peerUrl, sample, origin, verdict,
  // checkConsent: "allowed"|"sample"|"declined"|"not-asked",
  // proceedConsent: boolean}
  binding: null,
  // Visitor share/withhold toggles for the current result: field -> boolean
  // (share the counter-offer / coarse field). Reset on every new result.
  shareChoices: {},
  // Runtime engine handle, set by site.js after boot (not serialised).
  engine: null,
};

/**
 * Clear the runtime's persisted peer link and remembered "always allow"
 * consent, so every peer exchange re-enters through the gated supplyPeer
 * and the current binding. Lives here (not site.js) to avoid a module cycle:
 * the runtime loads site-actions.js during boot, before site.js finishes.
 */
const ignoreErrors = (fn) => { try { fn(); } catch { /* best-effort cleanup; supplyPeer still gates */ } };

export function clearStoredPeerLink(engine = state.engine) {
  ignoreErrors(() => {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith("nsdeploy-link-v1::") && key.endsWith("::peercheck::peer_under_test")) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  });
  ignoreErrors(() => engine?.top?.network?.setLink("peer_under_test", null));
  ignoreErrors(() => engine?.consent?.clear?.());
}

export function recordCheckConsent(origin, allowed) {
  if (!origin) return;
  state.checkConsent[origin] = allowed ? "allowed" : "declined";
}

export function consentFor(origin) {
  return state.checkConsent[origin] || "not-asked";
}

/**
 * Bind a fresh check result as the current one. Any previous proceed consent
 * is discarded: proceeding is consented per result, never inherited.
 * @param {object} result checker result
 * @param {object} meta {peerUrl, sample, origin, checkConsent}
 */
export function recordResult(result, meta = {}) {
  state.lastResult = result;
  state.binding = {
    resultId: result?.id || null,
    peerUrl: meta.peerUrl || result?.peerUrl || null,
    sample: meta.sample || result?.sample || null,
    origin: meta.origin || result?.origin || null,
    verdict: result?.verdict || null,
    checkConsent: meta.checkConsent || (meta.sample || result?.sample ? "sample" : "not-asked"),
    proceedConsent: false,
  };
  state.shareChoices = {};
  for (const field of result?.share || []) state.shareChoices[field] = true;
  return state.binding;
}

/** Record the visitor's explicit proceed consent for the current result. */
export function recordProceedConsent(resultId, allowed) {
  if (!state.binding || state.binding.resultId !== resultId) return false;
  state.binding.proceedConsent = allowed === true;
  return true;
}

/** Drop proceed consent (new check attempt, decline, verdict change). */
export function clearProceedConsent() {
  if (state.binding) state.binding.proceedConsent = false;
}

/**
 * The visitor's current share/withhold lists for the bound result: the
 * checker's offer filtered by the live toggles in state.shareChoices.
 * Deselected fields move to withheld (byVisitor) instead of vanishing, so
 * every surface — receipt, snapshot, site actions, outbound peer call —
 * shows one consistent list. Pure: pass state explicitly for tests.
 */
export function currentShareLists(currentState = state) {
  const result = currentState.lastResult;
  if (!result) return { share: [], withheld: [] };
  const share = [], withheld = [];
  for (const field of result.share || []) {
    if (currentState.shareChoices?.[field] === false) withheld.push({ field, counter: null, byVisitor: true });
    else share.push(field);
  }
  for (const entry of result.withheld || []) withheld.push(entry);
  return { share, withheld };
}

/** Record one visitor toggle. Revokes proceed consent: the released share
 *  list changed, so the old approval no longer covers it. */
export function setShareChoice(field, shareIt) {
  state.shareChoices[field] = shareIt === true;
  clearProceedConsent();
  clearStoredPeerLink();
  return currentShareLists(state);
}

/**
 * The link-slot gate, as a pure decision so tests can drive it directly.
 * Returns the peer URL to supply to the runtime, or null. BLOCK, declined,
 * unknown, stale and unconsented states all return null: the model cannot
 * talk past deterministic code plus explicit visitor consent.
 */
export function supplyDecision(currentState = state, reference = "peer_under_test") {
  if (reference !== "peer_under_test") return null;
  const binding = currentState.binding;
  const result = currentState.lastResult;
  if (!binding || !result) return null;
  if (binding.resultId !== result.id) return null; // stale binding
  if (result.verdict !== "ALLOW" && result.verdict !== "ALLOW-LESS") return null;
  if (!binding.peerUrl) return null;
  if (binding.checkConsent !== "allowed" && binding.checkConsent !== "sample") return null;
  if (binding.proceedConsent !== true) return null;
  return binding.peerUrl;
}

export function snapshot() {
  const result = state.lastResult;
  const lists = currentShareLists(state);
  return {
    site: "PeerCheck",
    purpose: "Consent rehearsal and least-privilege negotiation before calling another agent site. Deterministic code decides ALLOW, ALLOW-LESS or BLOCK; the model only explains.",
    verdicts: ["ALLOW", "ALLOW-LESS", "BLOCK"],
    samples: ["good-peer", "broken-peer", "hostile-peer"],
    pickedSample: state.pickedSample,
    lastVerdict: result?.verdict ?? null,
    lastPeer: result?.sample || result?.peerUrl || null,
    asks: result?.asks ?? [],
    share: lists.share,
    withheld: lists.withheld,
    blocked: result?.blocked ?? [],
    fingerprint: result?.fingerprint ?? null,
    checkConsent: state.binding?.checkConsent ?? "not-asked",
    proceedConsent: state.binding?.proceedConsent ?? false,
    peerSuppliable: supplyDecision() !== null,
    releasedPeerUrl: supplyDecision(),
    resultId: state.binding?.resultId ?? null,
    keyHandling: "No key is needed for the demo. A visitor key, if added in AI model settings, goes only to the visitor's chosen router. PeerCheck has no server and no key-handling code.",
    limits: "Checks read only the peer's published manifest and network file. The instruction scan is a heuristic, not proof of behaviour, and files could change after the check (the receipt fingerprint shows what was checked).",
  };
}
