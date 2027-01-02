// crossing.js — chat-release-trace crossing capture (single source).
//
// Approved=true ONLY after Proceed + a FRESH runtime contact-consent event
// (or real peer reply) bound to the current result id + checked origin.
// Nodes already in the DOM when Proceed was allowed are baselined, so a
// stale .ns-consent-done/.ns-peer-reply from a prior turn can never cross
// the packet. Pre-approval packet stops at PeerCheck by construction in
// design-motion.js. Actual peer/partner reply trace entries are recorded
// stamped with the armed resultId, so Done counts exactly this run's
// replies (chained partner included) even if the chat bubble is deduped,
// removed or reattached before Done.

import { state, crossingAllowed } from "./state.js";

let capture = null; // {resultId, origin, baseline:Set<Node>, crossed, peerEvents}
let traceHooked = false;

export const crossingCapture = () => capture;

export function freshCrossingNode(selector, textIncludes) {
  if (!capture) return null;
  return [...document.querySelectorAll(selector)].find((n) =>
    !capture.baseline.has(n) && (!textIncludes || n.textContent.includes(textIncludes))) || null;
}

export const motionApproved = () => !!capture?.crossed && crossingAllowed({
  capture, binding: state.binding, result: state.lastResult, freshEvent: true,
});

function hookCrossingTrace() {
  if (traceHooked || !state.engine?.trace?.addEventListener) return;
  traceHooked = true;
  state.engine.trace.addEventListener("event", (e) => {
    const d = e.detail;
    if (!capture || !d) return;
    if (d.kind !== "peer_reply" && d.kind !== "partner_reply") return;
    if (capture.resultId !== state.binding?.resultId) return;
    capture.peerEvents.push({ ...d, resultId: capture.resultId });
  });
}

/** Baseline existing consent/reply nodes and bind crossing to this result. */
export function armCrossing() {
  hookCrossingTrace();
  capture = {
    resultId: state.binding?.resultId ?? null,
    origin: state.binding?.origin || state.lastResult?.origin || null,
    baseline: new Set(document.querySelectorAll(".ns-consent-done, .ns-peer-reply, .ns-turn-error")),
    crossed: false,
    peerEvents: [],
  };
}

export const disarmCrossing = () => { capture = null; };

/**
 * Contact-consent approval / real peer reply are the only crossing gates,
 * and only as FRESH nodes bound to the proceed result id + checked origin.
 * The verbatim-relay marker is a class/dataset change on an existing
 * bubble, so attributes are observed too. onCrossing(replied) is the
 * caller's motion hook; the packet-crossing event is dispatched here.
 */
export function startCrossingObserver(root, onCrossing) {
  new MutationObserver(() => {
    if (!capture) return;
    const allowed = freshCrossingNode(".ns-consent-done", "Allowed");
    const replied = freshCrossingNode('.ns-peer-reply[data-peer-reply-kind="reply"]');
    if (!allowed && !replied) return;
    if (!crossingAllowed({ capture, binding: state.binding, result: state.lastResult, freshEvent: true })) return;
    const kind = replied ? "peer-reply" : "contact-consent";
    if (!capture.crossed || replied) {
      document.dispatchEvent(new CustomEvent("peercheck:packet-crossing", {
        detail: { resultId: capture.resultId, origin: capture.origin, kind },
      }));
    }
    capture.crossed = true;
    if (replied) capture.peerReply = true;
    onCrossing?.(replied);
  }).observe(root, { childList: true, subtree: true,
    attributes: true, attributeFilter: ["class", "data-peer-reply-kind"] });
}
