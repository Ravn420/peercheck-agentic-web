// Shared page state for app.js, site-actions.js and site.js (same module
// instance in the page). The binding is the Phase 5 gate: a check result, the
// exact peer it checked, the visitor's check consent and their separate
// proceed consent are tied together by result id. Checking a new peer
// replaces the binding wholesale, so a stale ALLOW for peer A can never
// supply peer A after peer B was checked, and proceed consent never carries
// across results.

import { FIELD_RULES } from "./peercheck-negotiate.js";
import { hasPeerReplyEvent } from "./runtime/peer-relay.js";
export { verdictLabel } from "./peercheck-negotiate.js";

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
  // Guided-run demo screen (app.js, hash route #demo): presentation state only. It never grants
  // consent: check/proceed/contact gates stay in binding + runtime cards.
  // step: 1 Choose, 2 Consent, 3 Verdict, 4 Approve, 5 Ask, 6 Done.
  // resultId binds a terminal/Done state to the result it belongs to.
  // pendingCheck is the not-yet-consented check shown on step 2
  // ({kind:"sample",sample} | {kind:"url",typed,origin,redirectFrom?});
  // awaitingResult is true only between the visitor confirming step 2 and
  // that check landing, so an unrelated result can never jump the demo screen
  // past the visible consent step. Neither field grants consent by itself:
  // app.js records check consent only on the explicit step-2 confirm.
  guided: {
    open: false, step: 1, mode: null, terminal: false, resultId: null,
    pendingCheck: null, awaitingResult: false, consentError: null,
  },
  // Monotonic check sequence: only the latest started check may bind a
  // result. A stale (superseded) check finishing late is discarded.
  checkSeq: 0,
  // Proceed-dialog capture: {resultId, shareHash, origin} taken when the
  // dialog opens. Allow must match it exactly, so consent given for one
  // result/share list can never be silently rebound to another (e.g. by a
  // chat check_peer completing while the dialog is open).
  proceedCapture: null,
};

export const GUIDED_STEPS = ["Choose peer", "Consent", "Verdict", "Approve", "Ask peer", "Done"];

/**
 * Pure guided-step gate: returns the step that may be shown, or null.
 * Forward moves require the real gate behind them (a result for Verdict,
 * ALLOW/ALLOW-LESS for Approve, recorded proceed consent for Ask), so the
 * demo screen can never skip consent by navigation alone. Back/restart/exit
 * (step <= current, or step 1) are always allowed.
 */
export function guidedStepAllowed(step, currentState = state) {
  const result = currentState.lastResult;
  const binding = currentState.binding;
  if (!Number.isInteger(step) || step < 1 || step > 6) return null;
  if (step <= 2) return step;
  // Verdict/Approve need a result that is still the bound one: a previous
  // verdict must never be shown for a check that has not landed yet.
  const bound = !!result && binding?.resultId === result.id;
  if (step === 3) return bound ? step : null;
  if (step === 4) {
    return bound && (result.verdict === "ALLOW" || result.verdict === "ALLOW-LESS")
      && result.displayState !== "UNREADABLE" ? step : null;
  }
  if (step === 5) {
    return bound && binding.proceedConsent === true ? step : null;
  }
  // 6 Done: terminal (BLOCK/UNREADABLE/declined) or proceed-consented, and
  // in both cases bound to the current result id — a Done state recorded
  // for an earlier result cannot be replayed for a later one.
  const terminalBound = currentState.guided?.terminal === true
    && !!result && currentState.guided.resultId === result.id;
  const proceedBound = bound && binding.proceedConsent === true;
  return terminalBound || proceedBound ? step : null;
}

export function setGuided(patch = {}) {
  Object.assign(state.guided, patch);
  return state.guided;
}

/**
 * THE shared counts function (hero, guided summary, receipt, Done and the
 * negotiation card all use this — do not recount inline elsewhere).
 * Pure: pass the visitor's current share list (defaults to result.share).
 *   asked    fields the peer asked for
 *   reduced  counter-offers actually in the share list
 *   withheld asked fields with NO counter-offer in the share list
 *            (no-counter withheld + blocked + toggled-off counters/coarse)
 *   exact    exact/never-level fields in the share list as asked.
 *            Coarse fields shared as asked are NOT exact (ALLOW = 0).
 * Maya fixture: 7 asked / 5 reduced / 2 withheld / 0 exact, and
 * withheldFields is exactly [phone_number, exact_location].
 */
export function resultCounts(result, share = result?.share ?? []) {
  if (!result) return { asked: 0, reduced: 0, withheld: 0, exact: 0, withheldFields: [] };
  const shareSet = new Set(share || []);
  const counterFields = new Set();
  const withheldFields = [];
  const addWithheld = (field) => { if (field && !withheldFields.includes(field)) withheldFields.push(field); };
  let reduced = 0;
  for (const entry of result.withheld || []) {
    if (entry.counter) {
      counterFields.add(entry.counter);
      if (shareSet.has(entry.counter)) { reduced++; continue; }
    }
    addWithheld(entry.field); // no counter, or counter toggled off
  }
  for (const field of result.blocked || []) addWithheld(field);
  // Coarse fields the visitor toggled off are withheld too (counters are
  // already accounted above via their exact field).
  for (const field of result.share || []) {
    if (!shareSet.has(field) && !counterFields.has(field)) addWithheld(field);
  }
  const exact = [...shareSet].filter((field) => {
    const level = FIELD_RULES[field]?.level;
    return level !== "coarse"; // exact/never/unknown in share = as-asked exact
  }).length;
  return {
    asked: (result.asks || []).length,
    reduced,
    withheld: withheldFields.length,
    exact: result.verdict === "BLOCK" ? 0 : exact,
    withheldFields,
  };
}

/** Pre-approval counts line: ready/not sent, never sent-tense. */
export function resultCountsLine(result, share) {
  const c = resultCounts(result, share);
  return `${c.asked} asked · ${c.reduced} reduced answer${c.reduced === 1 ? "" : "s"} ready — not sent · ` +
    `${c.withheld} withheld · ${c.exact} exact value${c.exact === 1 ? "" : "s"} as asked`;
}

/** Deterministic hash of a share list (order-insensitive), for binding. */
export function shareListHash(share = []) {
  const text = [...new Set(share || [])].sort().join(",");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Start a check: bump the sequence (any earlier in-flight check becomes
 * stale), drop any proceed-dialog capture and proceed consent. Returns the
 * sequence token the caller must present when binding its result.
 */
export function beginCheck() {
  state.checkSeq += 1;
  state.proceedCapture = null;
  if (state.binding) state.binding.proceedConsent = false;
  return state.checkSeq;
}
export function isCurrentCheck(seq) {
  return Number.isInteger(seq) && seq === state.checkSeq;
}

/**
 * Capture the proceed dialog's binding when it opens. Returns the capture,
 * or null if the dialog is not for the currently bound result.
 */
export function captureProceedBinding(result, share) {
  if (!result || state.binding?.resultId !== result.id) {
    state.proceedCapture = null;
    return null;
  }
  state.proceedCapture = {
    resultId: result.id,
    shareHash: shareListHash(share),
    origin: state.binding.origin || result.origin || null,
  };
  return state.proceedCapture;
}
export function clearProceedBinding() {
  state.proceedCapture = null;
}
/** Pure capture check, exported for table tests. */
export function verifyProceedCapture(capture, { resultId, share } = {}) {
  if (!capture) return { ok: false, reason: "no-capture" };
  if (capture.resultId !== resultId) return { ok: false, reason: "result-changed" };
  if (capture.shareHash !== shareListHash(share)) return { ok: false, reason: "share-changed" };
  return { ok: true, reason: null };
}
/** Verify the live capture against the current result + share list. */
export function verifyProceedBinding(result, share) {
  const check = verifyProceedCapture(state.proceedCapture, { resultId: result?.id, share });
  if (!check.ok) return check;
  if (state.binding?.resultId !== result.id) return { ok: false, reason: "result-changed" };
  return check;
}

/**
 * Packet-crossing gate (pure): motion may cross only for a FRESH contact
 * event (not a stale node from a prior turn) bound to the current result
 * id + checked origin, with proceed consent still recorded for it.
 * capture: {resultId, origin} taken at proceed-allow time.
 */
export function crossingAllowed({ capture, binding, result, freshEvent } = {}) {
  if (!capture || !binding || !result || freshEvent !== true) return false;
  if (binding.proceedConsent !== true) return false;
  if (capture.resultId !== result.id || binding.resultId !== result.id) return false;
  const checkedOrigin = binding.origin || result.origin || null;
  return !!checkedOrigin && capture.origin === checkedOrigin;
}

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
  // Sequence guard: a superseded check finishing late must not rebind.
  if (meta.checkSeq !== undefined && !isCurrentCheck(meta.checkSeq)) return null;
  // A result bound outside beginCheck (e.g. chat check_peer) invalidates
  // any in-flight page check and any open proceed dialog's capture, so
  // proceed consent can never be silently rebound to the new result.
  if (meta.checkSeq === undefined) state.checkSeq += 1;
  state.proceedCapture = null;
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
  state.proceedCapture = null;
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
  // Origin assert: the supplied URL must be on the origin that was actually
  // checked (binding + result). Missing/unparseable/mismatched = refuse.
  let peerOrigin = null;
  try { peerOrigin = new URL(binding.peerUrl).origin; } catch { return null; }
  const checkedOrigins = [binding.origin, result.origin].filter(Boolean);
  if (!checkedOrigins.length || checkedOrigins.some((origin) => origin !== peerOrigin)) return null;
  if (result.peerUrl) {
    try { if (new URL(result.peerUrl).origin !== peerOrigin) return null; } catch { return null; }
  }
  if (binding.checkConsent !== "allowed" && binding.checkConsent !== "sample") return null;
  if (binding.proceedConsent !== true) return null;
  return binding.peerUrl;
}

/**
 * Result predicates (single source; app.js renders, state.js decides).
 * Terminal = BLOCK or UNREADABLE: stopped, nothing sent, no approval.
 * nothingRequested = peer asked for no personal details at all (e.g.
 * PlateletFlow 0/0/0/0): approval copy must not claim a counter-offer.
 */
export function isTerminalResult(result) {
  return !!result && (result.verdict === "BLOCK" || result.displayState === "UNREADABLE");
}
export function nothingRequested(result) {
  return !!result && result.verdict === "ALLOW"
    && !(result.asks || []).length && !(result.share || []).length
    && !(result.withheld || []).length && !(result.blocked || []).length;
}

/**
 * Done-step reply line (pure): a received reply never hides a fresh error
 * from the same ask. Partial runs say so, with the error disclosed.
 */
export function doneReplyLine({ peerReply = false, events = null, resultId = null, errorText = "" } = {}) {
  const err = String(errorText || "").replace(/^⚠️\s*/, "").replace(/\s+/g, " ").trim().slice(0, 220);
  // Count actual peer/partner reply trace entries bound to this result
  // (chained partner replies included; kind/status variants normalised in
  // peer-relay.js). Model self-description, declined/skipped/error entries
  // and replies bound to another result never count.
  const traced = Array.isArray(events)
    && events.some((e) => hasPeerReplyEvent(e, { resultId }));
  const replied = peerReply === true || traced;
  if (replied && err) return `Peer reply received — see the Ask step chat. An error also occurred during the ask, so treat this run as partial: ${err}`;
  if (replied) return "Peer reply received — see the Ask step chat.";
  if (err) return `No peer reply was received. Error during the ask: ${err}`;
  return "No peer reply was received.";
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
    counts: resultCounts(result, lists.share),
    share: lists.share,
    withheld: lists.withheld,
    blocked: result?.blocked ?? [],
    fingerprint: result?.fingerprint ?? null,
    checkConsent: state.binding?.checkConsent ?? "not-asked",
    proceedConsent: state.binding?.proceedConsent ?? false,
    guided: {
      open: state.guided.open, step: state.guided.step, mode: state.guided.mode,
      consentPending: !!state.guided.pendingCheck,
      awaitingResult: state.guided.awaitingResult === true,
    },
    peerSuppliable: supplyDecision() !== null,
    released: supplyDecision() !== null,
    exactShare: lists.share,
    exactWithheld: lists.withheld,
    instruction: supplyDecision() !== null
      ? "Peer is released. Pilot must call peer_under_test once; do not re-check or invent withheld fields."
      : "No peer released yet.",
    releasedPeerUrl: supplyDecision(),
    resultId: state.binding?.resultId ?? null,
    keyHandling: "No key is needed for the demo. A visitor key, if added in AI model settings, goes only to the visitor's chosen router. PeerCheck has no server and no key-handling code.",
    limits: "Checks read only the peer's published manifest and network file. The instruction scan is a heuristic, not proof of behaviour, and files could change after the check (the receipt fingerprint shows what was checked).",
  };
}
