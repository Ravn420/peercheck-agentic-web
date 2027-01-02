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

// Trace reply entries come in variants: the released peer call notes
// kind "peer_reply" / status "reply"; a chained partner call inside the
// peer notes status "partner-reply" (chained: true, label = partner tool).
// Older/other shapes may use kind "partner_reply" or status "received".
// All of them are an actual reply ONLY when the text is a real peer reply
// (declined/skipped/error text never counts) and, when the entry carries a
// resultId, it matches the result being reported on.
const REPLY_KINDS = new Set(["peer_reply", "peer-reply", "partner_reply", "partner-reply", "reply"]);
const REPLY_STATUSES = new Set(["reply", "partner-reply", "partner_reply", "received", "ok"]);

export function hasPeerReplyEvent(event, { resultId = null } = {}) {
  if (!event || typeof event !== "object") return false;
  if (resultId != null && event.resultId != null && event.resultId !== resultId) return false;
  const kindOk = event.kind == null || REPLY_KINDS.has(String(event.kind));
  const statusOk = REPLY_STATUSES.has(String(event.status || ""));
  return kindOk && statusOk && isPeerReply(event.text);
}

/** The reply entry to display/count from a turn's trace: prefer the last
 *  non-chained (outer peer) reply; a chained partner reply still counts
 *  when the outer call produced none (error/timeout after partner replied)
 *  or when a later entry is a budget-skip/decline "none". */
export function peerReplyEvent(events, { resultId = null } = {}) {
  if (!Array.isArray(events)) return null;
  const replies = events.filter((e) => hasPeerReplyEvent(e, { resultId }));
  if (!replies.length) return null;
  const outer = replies.filter((e) => !e.chained && e.status !== "partner-reply");
  return (outer.length ? outer : replies)[(outer.length ? outer : replies).length - 1];
}

// --- Meta-prompt -> direct peer question (deterministic, code-owned) -------
// Visitors naturally type instructions to PeerCheck: "Ask the peer what it
// offers and relay its reply". Sending that verbatim to the peer is wrong:
// the contact card and the peer must get the direct question instead
// ("What do you offer?"). Only a leading ask/call/contact-the-peer frame
// (optionally via PeerCheck) plus an optional trailing relay/report clause
// is transformed. Ordinary questions are preserved verbatim, including
// non-meta questions that merely contain the word "relay".
const META_FRAME = /^(?:please\s+)?(?:ask|call|contact|message)\s+(?:peercheck\s+)?(?:to\s+)?(?:(?:call|contact|ask|message)\s+)?(?:the\s+)?(?:released\s+)?(?:peer(?:\s*site)?|partner(?:\s*site)?|peercheck)\b/i;
const RELAY_FRAME = /^(?:please\s+)?(?:relay|send|pass)\s+(?:this\s+)?(?:question\s+|message\s+)?to\s+(?:the\s+)?(?:released\s+)?(?:peer|partner)\b\s*[:,-]?\s*/i;
const RELAY_TAIL = /(?:[.;?]\s*|,\s*|\s+(?:and|then)\s+)(?:please\s+)?(?:relay\s+(?:the\s+|its\s+|their\s+)?(?:reply|answer|response|it|that|back)\b|report\s+back\b|show\s+me\s+the\s+(?:reply|answer|response)\b|tell\s+me\s+what\s+(?:it|they)\s+(?:says|said|replies|replied)\b).*$/i;
const VERB_BASE = { offers: "offer", needs: "need", does: "do", has: "have", is: "are",
  wants: "want", requires: "require", asks: "ask", provides: "provide",
  supports: "support", handles: "handle", coordinates: "coordinate",
  charges: "charge", costs: "cost", includes: "include", covers: "cover" };

function directPronouns(s) {
  return s
    .replace(/\bitself\b/gi, "yourself")
    .replace(/\bits\b/gi, "your")
    .replace(/\btheir\b/gi, "your")
    .replace(/\bthem\b/gi, "you")
    .replace(/\bthey\b/gi, "you")
    .replace(/\bit\b/gi, "you")
    .replace(/\byou\s+(offers|needs|does|has|is|wants|requires|asks|provides|supports|handles|coordinates|charges|costs|includes|covers)\b/gi,
      (m, v) => "you " + VERB_BASE[v.toLowerCase()]);
}
const capitalise = (s) => s ? s[0].toUpperCase() + s.slice(1) : s;
const finish = (s, mark) => {
  const t = capitalise(s.trim().replace(/[\s,;:]+$/, ""));
  return /[?.!]$/.test(t) ? t : t + mark;
};

export function directPeerQuestion(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return text;
  const relayFrame = text.match(RELAY_FRAME);
  const frame = relayFrame || text.match(META_FRAME);
  if (!frame) return raw; // ordinary question: verbatim, relay word or not
  let rest = text.slice(frame[0].length).trim();
  if (!relayFrame) rest = rest.replace(RELAY_TAIL, "").trim();
  rest = rest.replace(/^(?:once\s+)?(?:and\s+)?(?:ask\s+(?:it|them|the\s+peer|the\s+partner)?\s*)?[:,-]?\s*/i, "").trim();
  const quoted = rest.match(/^["“](.+?)["”][?.!]?\s*$/s);
  if (quoted) rest = quoted[1].trim();
  if (!rest) return raw; // meta frame with no question inside: invent nothing
  const toVerb = rest.match(/^to\s+(\w[\s\S]*)$/i);
  if (toVerb) return finish(directPronouns(toVerb[1]), ".");
  const about = rest.match(/^about\s+([\s\S]+)$/i);
  if (about) return finish("Tell me about " + directPronouns(about[1]), ".");
  const whether = rest.match(/^(?:whether|if)\s+([\s\S]+)$/i);
  if (whether) {
    const clause = whether[1].trim();
    const pron = clause.match(/^(?:it|they)\s+(\w+)\s*([\s\S]*)$/i);
    if (pron) {
      const base = VERB_BASE[pron[1].toLowerCase()]
        || pron[1].toLowerCase().replace(/ies$/, "y").replace(/s$/, "");
      return finish("Do you " + base + (pron[2] ? " " + directPronouns(pron[2]) : ""), "?");
    }
    return finish(directPronouns(clause), "?");
  }
  if (/^(?:what|how|why|when|where|who|which|can|could|do|does|is|are|will|would)\b/i.test(rest)) {
    let q = directPronouns(rest)
      .replace(/^(does|is|has)\s+you\b/i, (m, v) => ({ does: "Do", is: "Are", has: "Have" }[v.toLowerCase()]) + " you")
      .replace(/^(what|how|where|when|why|which)\s+you\s+(?!are\b|were\b|can\b|could\b|will\b|would\b|do\b|did\b|have\b)(\w+)\b/i, "$1 do you $2")
      .replace(/^how\s+(.+?)\s+(work|operate|function)$/i, "How do $1 $2");
    return finish(q, "?");
  }
  if (/^(?:describe|list|tell|explain|show|give|name|summarise|summarize|outline|state)\b/i.test(rest)) {
    return finish(directPronouns(rest), ".");
  }
  if (/^(?:its|their|your|the|a|an)\b/i.test(rest)) {
    return finish("Tell me about " + directPronouns(rest), ".");
  }
  return finish(directPronouns(rest), "?");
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
  // Any actual peer/partner reply entry in the turn counts (chained partner
  // replies included), not just the last entry: a later budget-skip/decline
  // "none" must not erase a reply that already arrived.
  const replies = (Array.isArray(events) ? events : [])
    .filter((e) => hasPeerReplyEvent(e));
  const actual = replies.length ? peerReplyText(peerReplyEvent(events).text) : "";
  if (actual && replies.some((e) => modelAlreadyRelayed(text, peerReplyText(e.text)))) return text;
  const label = actual
    ? "Assistant reply: "
    : "Assistant reply (no peer reply was received): ";
  return text.replace(heading, label);
}

export function decidePeerRelay({ events = [], modelText = "", turnFailed = false } = {}) {
  if (!Array.isArray(events) || !events.length) return null; // peer never called
  const reply = peerReplyEvent(events);
  if (reply) {
    // A real reply arrived (outer peer or chained partner). It counts even
    // if a later entry is "none" or the turn then failed: the error is
    // disclosed separately (error bubble + Done partial line), never by
    // pretending no reply was received.
    const text = peerReplyText(reply.text);
    const relayed = events.some((e) => hasPeerReplyEvent(e)
      && modelAlreadyRelayed(modelText, peerReplyText(e.text)));
    // Dedupe the display, not the evidence: deduped:true lets the UI mark
    // the model's verbatim-relay bubble as the verified peer reply, so the
    // crossing/Done trace binding still counts it.
    return { kind: "reply", origin: reply.peerOrigin || null,
      text: capPeerText(text), deduped: relayed, chained: !!reply.chained };
  }
  const last = events[events.length - 1];
  if (normalize(modelText).includes(normalize(NO_PEER_REPLY))) return null;
  return { kind: "none", origin: last.peerOrigin || null, text: NO_PEER_REPLY };
}
