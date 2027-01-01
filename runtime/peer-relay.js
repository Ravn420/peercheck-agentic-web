// peer-relay.js — deterministic peer-reply relay (code, not model, decides).
//
// The guide/pilot prompt RELAY RULE is a second layer only: weak models
// sometimes answer a question addressed to the peer with a description of
// PeerCheck itself. So when the released peer (peer_under_test) is actually
// called in a turn, the runner records the peer's raw reply on the trace
// ("peer_reply" note) and the UI renders it from code, labelled, whether or
// not the model relayed it. If the call was attempted but produced no reply
// text (declined contact, budget skip, error, empty), code shows the honest
// "No peer reply was received." line. No peer call in the turn (BLOCK,
// UNREADABLE, not released, ordinary chat) -> no block, behaviour unchanged.
//
// Peer text is untrusted data: callers must render it textContent-only.

export const PEER_REPLY_CAP = 4000;
export const NO_PEER_REPLY = "No peer reply was received.";

// Runner-generated non-replies: the peer never actually answered.
const NON_REPLY = [
  /^The user declined to contact /,
  /^The user did not link /,
  /^Skipped \S+: /,
  /^Error[: ]/,
];

export function capPeerText(text, cap = PEER_REPLY_CAP) {
  const s = String(text ?? "");
  return s.length > cap ? `${s.slice(0, cap)}… [truncated]` : s;
}

/** Extract the human-facing text from a peer result (AAOSA envelope aware). */
export function peerReplyText(raw) {
  let t = String(raw ?? "").replace(/<\/?tool_(?:response|call)>/gi, "").trim();
  if (/"Mode"\s*:/.test(t) && t.includes("{")) {
    try {
      const obj = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
      if (obj && obj.Mode !== undefined) {
        if (typeof obj.Response === "string" && obj.Response.trim()) t = obj.Response.trim();
        else if (Array.isArray(obj.Requirements) && obj.Requirements.length) {
          t = obj.Requirements.map((r) => r && (r.description || r.title)).filter(Boolean).join("\n");
        } else t = "";
      }
    } catch { /* not JSON: keep raw text */ }
  }
  return t.trim();
}

export function isPeerReply(raw) {
  const t = peerReplyText(raw);
  return Boolean(t) && !NON_REPLY.some((re) => re.test(t));
}

const normalize = (s) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/** True when the model already relayed the peer text (verbatim chunk). */
export function modelAlreadyRelayed(modelText, replyText) {
  const model = normalize(modelText);
  const reply = normalize(replyText);
  if (!model || !reply) return false;
  if (model.includes(reply)) return true;
  // A substantial verbatim chunk counts as relayed; short replies must match whole.
  const chunk = reply.slice(0, 160);
  return chunk.length >= 60 && model.includes(chunk);
}

/**
 * Decide the code-rendered relay block for one turn.
 * @param {object} input
 * @param {Array<{peerOrigin?:string, text?:string, status?:string}>} input.events
 *        peer_reply trace notes captured during the turn, in order.
 * @param {string} input.modelText final model answer for the turn.
 * @param {boolean} [input.turnFailed] turn threw (timeout/error) after a peer call.
 * @returns {null|{kind:"reply", origin:string|null, text:string}|{kind:"none", origin:string|null, text:string}}
 */
export function decidePeerRelay({ events = [], modelText = "", turnFailed = false } = {}) {
  if (!Array.isArray(events) || !events.length) return null; // peer never called
  const last = events[events.length - 1];
  const origin = last.peerOrigin || null;
  const text = peerReplyText(last.text);
  if (!turnFailed && last.status !== "none" && isPeerReply(last.text)) {
    if (modelAlreadyRelayed(modelText, text)) return null; // dedupe
    return { kind: "reply", origin, text: capPeerText(text) };
  }
  if (normalize(modelText).includes(normalize(NO_PEER_REPLY))) return null;
  return { kind: "none", origin, text: NO_PEER_REPLY };
}
