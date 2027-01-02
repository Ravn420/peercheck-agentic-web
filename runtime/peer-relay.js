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
  const s = peerReplyText(text);
  return s.length > cap ? `${s.slice(0, cap)}… [truncated]` : s;
}

const TEXT_KEYS = ["text", "content", "summary", "response", "Response", "message",
  "result", "output", "answer", "description", "title", "value"];
const LIST_KEYS = ["parts", "children", "items", "content", "results", "messages"];
const SKIP_KEYS = new Set(["presentation", "presentationIssues", "source", "slyData",
  "sly_data", "usage", "id", "type", "role", "name", "Mode", "Name"]);

/** Recursively extract readable text from any peer reply shape. Never
 *  returns "[object Object]": unknown objects become readable key lines. */
export function extractPeerText(raw, depth = 0) {
  if (raw == null || depth > 8) return "";
  if (typeof raw === "string") {
    const t = raw.replace(/<\/?tool_(?:response|call)>/gi, "").trim();
    if ((t.startsWith("{") || t.startsWith("[")) && t.length > 1) {
      try { const inner = extractPeerText(JSON.parse(t), depth + 1); if (inner) return inner; }
      catch { /* plain text that merely starts with a brace */ }
    }
    return t === "[object Object]" ? "" : t;
  }
  if (typeof raw === "number" || typeof raw === "boolean") return String(raw);
  if (Array.isArray(raw)) {
    return raw.map((v) => extractPeerText(v, depth + 1)).filter(Boolean).join("\n");
  }
  if (typeof raw === "object") {
    if (raw.Mode !== undefined) {
      const r = extractPeerText(raw.Response, depth + 1);
      if (r) return r;
      if (Array.isArray(raw.Requirements) && raw.Requirements.length) {
        return raw.Requirements.map((x) => extractPeerText(x, depth + 1)).filter(Boolean).join("\n");
      }
      return "";
    }
    for (const k of TEXT_KEYS) {
      if (raw[k] !== undefined && raw[k] !== raw) {
        const v = extractPeerText(raw[k], depth + 1);
        if (v) return v;
      }
    }
    for (const k of LIST_KEYS) {
      if (Array.isArray(raw[k])) {
        const v = extractPeerText(raw[k], depth + 1);
        if (v) return v;
      }
    }
    const lines = [];
    for (const [k, v] of Object.entries(raw)) {
      if (SKIP_KEYS.has(k) || v == null) continue;
      const text = extractPeerText(v, depth + 1);
      if (text) lines.push(typeof v === "object" ? text : `${k}: ${text}`);
    }
    return lines.join("\n");
  }
  return "";
}

/** Extract the human-facing text from a peer result (AAOSA envelope aware).
 *  Accepts strings, JSON strings, objects and arrays at any nesting. */
export function peerReplyText(raw) {
  if (typeof raw === "string" && /"Mode"\s*:/.test(raw) && raw.includes("{")) {
    try {
      const obj = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
      if (obj && obj.Mode !== undefined) return extractPeerText(obj);
    } catch { /* not JSON: fall through */ }
  }
  return extractPeerText(raw).trim();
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
/** Code, not the model, owns the "Peer reply:" label. A model heading is
 * kept only when the text under it is the actual peer reply from this
 * turn's trace (verbatim relay, deduped against the code block). Otherwise
 * — no peer call, declined/skipped, or model self-description under a
 * peer label — the heading is rewritten as an assistant reply, stating
 * plainly when no peer reply was received. */
export function sanitizeModelPeerLabel(modelText, events = []) {
  const text = String(modelText ?? "");
  const heading = /^[ \t]*(?:\*\*)?Peer reply(?:\s*\([^)\n]*\))?\s*:(?:\*\*)?[ \t]*/gim;
  if (!heading.test(text)) return text;
  const last = Array.isArray(events) && events.length ? events[events.length - 1] : null;
  const actual = last && last.status !== "none" && isPeerReply(last.text)
    ? peerReplyText(last.text) : "";
  if (actual && modelAlreadyRelayed(text, actual)) return text;
  const label = actual
    ? "Assistant reply: "
    : "Assistant reply (no peer reply was received): ";
  return text.replace(heading, label);
}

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
