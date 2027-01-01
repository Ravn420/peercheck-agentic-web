// PeerCheck design motion (lane 3) — state-driven, consent-honest.
// Integration: <link rel="stylesheet" href="./design-motion.css">
//              <script type="module" src="./design-motion.js"></script>
// Hooks: root [data-pc-motion] containing [data-pc-beam]>[data-pc-beam-fill],
// [data-pc-packet], [data-pc-node="you|peercheck|peer"],
// [data-pc-verdict-card], [data-pc-receipt].
// API: window.PeerCheckDesignMotion.setStage(stage, { approved, root })
//   stages: idle|choose|consent|checking|verdict|approve|ask|done|blocked
//   approved MUST be true only after Proceed + contact consent. Until then
//   packet stops at PeerCheck (50%) — crossing is impossible via this API.
//   .enterVerdict(root?) .stampReceipt(root?) .renderReceiptStrip(el)
//   .receiptStripText() .packetFor(stage, approved) .beamFor(stage, approved)

export const RECEIPT_STRIP_TEXT = "Nothing personal sent / 0 exact";
export const PACKET_MS = 600;
export const VERDICT_MS = 240;

const STAGE_ALIASES = { start: "choose", review: "verdict", approval: "approve",
  contact: "ask", complete: "done", stopped: "blocked", unreadable: "blocked" };
export function normalizeStage(stage) {
  const s = String(stage || "idle").trim().toLowerCase();
  return STAGE_ALIASES[s] || s;
}
// Packet x (% across You->PeerCheck->Peer). Pre-approval hard cap: 50.
export function packetFor(stage, approved = false) {
  const s = normalizeStage(stage);
  if (!approved) {
    if (s === "idle" || s === "choose") return 0;
    return 50; // consent/checking/verdict/approve/blocked: stops at PeerCheck
  }
  if (s === "ask" || s === "done") return 100;
  if (s === "idle" || s === "choose") return 0;
  return 50;
}
export function canCross(stage, approved = false) {
  return approved === true && packetFor(stage, true) > 50;
}
export function beamFor(stage, approved = false) {
  const s = normalizeStage(stage);
  const pre = { idle: 0, choose: 8, consent: 25, checking: 50, verdict: 50, approve: 50, blocked: 50, ask: 50, done: 50 };
  if (!approved) return pre[s] ?? 0;
  if (s === "ask") return 82;
  if (s === "done") return 100;
  return pre[s] ?? 0;
}
export function activeNodeFor(stage, approved = false) {
  const s = normalizeStage(stage);
  if (s === "idle" || s === "choose") return "you";
  if ((s === "ask" || s === "done") && approved) return "peer";
  return "peercheck";
}
export function receiptStripText() { return RECEIPT_STRIP_TEXT; }
export function reducedMotion(win) {
  try { return !!(win || globalThis).matchMedia?.("(prefers-reduced-motion: reduce)").matches; }
  catch { return false; }
}

function roots(root) {
  if (root) return [root];
  return typeof document === "undefined" ? [] : [...document.querySelectorAll("[data-pc-motion]")];
}
export function setStage(stage, { approved = false, root = null } = {}) {
  const s = normalizeStage(stage);
  const state = { stage: s, approved: approved === true,
    packet: packetFor(s, approved), beam: beamFor(s, approved),
    activeNode: activeNodeFor(s, approved), canCross: canCross(s, approved) };
  for (const el of roots(root)) {
    el.dataset.pcStage = s;
    el.dataset.pcApproved = String(state.approved);
    el.style.setProperty("--pc-packet-x", `${state.packet}%`);
    el.style.setProperty("--pc-beam", `${state.beam}%`);
    el.classList.toggle("pc-reduced-motion", reducedMotion());
    el.querySelectorAll("[data-pc-node]").forEach((n) =>
      n.classList.toggle("pc-node-active", n.dataset.pcNode === state.activeNode));
  }
  return state;
}
function retrigger(root, selector, cls) {
  for (const el of roots(root)) {
    const t = el.matches?.(selector) ? el : el.querySelector(selector);
    if (!t) continue;
    t.classList.remove(cls); void t.offsetWidth; t.classList.add(cls);
  }
}
export function enterVerdict(root = null) { retrigger(root, "[data-pc-verdict-card]", "pc-verdict-enter"); }
export function stampReceipt(root = null) { retrigger(root, "[data-pc-receipt]", "pc-receipt-stamp-in"); }
export function renderReceiptStrip(el) {
  if (!el || typeof document === "undefined") return RECEIPT_STRIP_TEXT;
  el.classList.add("pc-receipt-strip");
  el.textContent = "";
  const a = document.createElement("span"); a.textContent = "Nothing personal sent";
  const b = document.createElement("span"); b.className = "pc-receipt-strip-exact";
  b.textContent = "/ 0 exact";
  el.append(a, b);
  return RECEIPT_STRIP_TEXT;
}

const api = { setStage, enterVerdict, stampReceipt, renderReceiptStrip,
  receiptStripText, packetFor, beamFor, canCross, activeNodeFor,
  normalizeStage, reducedMotion, RECEIPT_STRIP_TEXT, PACKET_MS, VERDICT_MS };
if (typeof window !== "undefined") window.PeerCheckDesignMotion = api;
export default api;
