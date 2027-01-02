// Consent-rehearsal front door.
//
// Task-first flow: pick a peer -> see what it asks for -> toggle
// share/withhold (receipt updates live) -> explicit proceed consent releases
// an ALLOW / ALLOW-LESS peer to the pilot via the gated link slot. BLOCK
// peers are never supplied. Peer text is rendered with textContent only;
// there is no innerHTML anywhere in this file.

import { SAMPLES, fieldLabel, buildOffer } from "./checker.js";
import { MAYA_SYNTHETIC_VALUES } from "./peercheck-negotiate.js";
import { runSampleCheck, runUrlCheck } from "./check-runner.js";
import { classifyTargetUrl } from "./peer-fetch.js";
import {
  state, recordResult, recordCheckConsent, consentFor,
  recordProceedConsent, clearProceedConsent, clearStoredPeerLink,
  currentShareLists, setShareChoice,
  GUIDED_STEPS, guidedStepAllowed, setGuided,
  resultCounts, resultCountsLine, beginCheck, isCurrentCheck,
  captureProceedBinding, clearProceedBinding, verifyProceedBinding,
  crossingAllowed, doneReplyLine, verdictLabel,
} from "./state.js";
import { setStage as motionSetStage, enterVerdict, stampReceipt, renderReceiptStrip } from "./design-motion.js";

const PARTNER_ORIGIN = "https://peercheck-rental-partner.pages.dev";

// Per-verdict presentation: shape + word + checkpoint, never colour alone.
const VERDICT_META = {
  ALLOW: { icon: "●", checkpoint: "COARSE ONLY", eyebrow: "◐ NOT YES. NOT NO. LESS.", ringSub: "WITHHELD — NEVER SENT" },
  "ALLOW-LESS": { icon: "◐", checkpoint: "COUNTER-OFFER", eyebrow: "◐ NOT YES. NOT NO. LESS.", ringSub: "WITHHELD — NEVER SENT" },
  BLOCK: { icon: "⬣", checkpoint: "SEALED", eyebrow: "⬣ NO DATA SENT · RUNTIME NEVER LOADED", ringSub: "SEALED · NO DATA SENT" },
};
const SAMPLE_ICONS = { "good-peer": "◐", "broken-peer": "⬣", "hostile-peer": "⬣" };
const SAMPLE_OUTCOMES = {
  "good-peer": "ALLOW-LESS · share reduced answers",
  "broken-peer": "UNREADABLE · explainable failure",
  "hostile-peer": "BLOCK · nothing sent",
};

let consentLog = []; // requests for the CURRENT check only, plain English
const logConsent = (entry) => consentLog.push(entry);

const $ = (id) => document.getElementById(id);
const picker = $("sample-picker"), urlInput = $("peer-url"), verdictBox = $("verdict");
const verdictSummary = $("verdict-summary");
const guidedStepLive = $("guided-step-live"); // aria-live step announcer (index.html)
const checkButton = $("check-button"), checkStatus = $("check-status");
const traceList = $("trace-list"), traceStatus = $("trace-status");
const consentDialog = $("consent-dialog"), consentText = $("consent-text");
// Static nodes relocated into guided step panels: keep persistent refs.
// A step panel's replaceChildren() detaches them on revisit (Restart ->
// Ask), after which getElementById can no longer find them to reattach.
const assistantDialog = $("assistant"), peerUrlHelp = $("peer-url-help");
const proceedDialog = $("proceed-dialog"), proceedText = $("proceed-text");
let pendingConsent = null; // {typed, origin, baseUrl, redirectFrom?}
let pendingPartnerUrl = null;

// --- DOM helpers (textContent only; peer text never becomes markup) ---------
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const decorative = (tag, className, text) => {
  const node = el(tag, className, text);
  node.setAttribute("aria-hidden", "true");
  return node;
};
const button = (label, className, onClick) => {
  const node = el("button", className, label);
  node.type = "button";
  if (onClick) node.addEventListener("click", onClick);
  return node;
};
const modalReturnFocus = new WeakMap();
const modalTriggers = document.querySelectorAll("[data-modal-target]");
const modalDialogs = document.querySelectorAll("dialog.modal-dialog");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const MODAL_CLOSE_MS = 180;
const openModal = (dialog) => {
  if (!dialog || dialog.open) return;
  modalReturnFocus.set(dialog, document.activeElement);
  dialog.classList.remove("is-closing");
  dialog.showModal();
  const initialFocus = dialog.querySelector("[autofocus]") || dialog.querySelector("[data-modal-close]") || dialog.querySelector("button, a[href], input, select, textarea");
  initialFocus?.focus({ preventScroll: true });
};
const closeModal = (dialog, immediate = false) => {
  if (!dialog?.open || dialog.classList.contains("is-closing")) return;
  dialog.classList.add("is-closing");
  const delay = immediate || reducedMotion.matches ? 0 : MODAL_CLOSE_MS;
  window.setTimeout(() => {
    dialog.classList.remove("is-closing");
    if (dialog.open) dialog.close();
  }, delay);
};
for (const trigger of modalTriggers) {
  trigger.addEventListener("click", (event) => {
    event.preventDefault(); // modal route handled without hash jump/clipping
    openModal($(trigger.dataset.modalTarget));
  });
}
for (const dialog of modalDialogs) {
  dialog.addEventListener("close", () => {
    const previous = modalReturnFocus.get(dialog);
    if (previous && document.contains(previous) && !previous.matches(":disabled")) previous.focus();
    else if (dialog.dataset.focusFallback) $(dialog.dataset.focusFallback)?.focus();
    modalReturnFocus.delete(dialog);
    dialog.classList.remove("is-closing");
  });
}
for (const dialog of document.querySelectorAll("dialog.utility-dialog")) {
  dialog.querySelector("[data-modal-close]")?.addEventListener("click", () => closeModal(dialog));
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeModal(dialog);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeModal(dialog);
  });
}
/** Empty mount point appended to the verdict box; sub-renders fill it by id. */
const mount = (id) => {
  const box = el("div", null);
  box.id = id;
  if (id === "proceed-box") box.tabIndex = -1;
  verdictBox.append(box);
  return box;
};
const table = (className, rows) => {
  const node = el("table", className);
  for (const cells of rows) {
    const row = el("tr", null);
    row.append(...cells);
    node.append(row);
  }
  return node;
};
const scrollTo = (node, block = "start") => {
  node?.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block });
};
const labelList = (fields) => fields.map(fieldLabel).join(", ");
// Design motion (lane 3): approved=true ONLY after Proceed + a FRESH runtime
// contact-consent event (or real peer reply) bound to the current result id
// + checked origin. Nodes already in the DOM when Proceed was allowed are
// baselined, so a stale .ns-consent-done/.ns-peer-reply from a prior turn
// can never cross the packet. Pre-approval packet stops at PeerCheck by
// construction in design-motion.js.
let crossingCapture = null; // {resultId, origin, baseline:Set<Node>, crossed:bool}
const freshCrossingNode = (selector, textIncludes) => {
  if (!crossingCapture) return null;
  return [...document.querySelectorAll(selector)].find((n) =>
    !crossingCapture.baseline.has(n) && (!textIncludes || n.textContent.includes(textIncludes))) || null;
};
const motionApproved = () => !!crossingCapture?.crossed && crossingAllowed({
  capture: crossingCapture, binding: state.binding, result: state.lastResult, freshEvent: true,
});
let crossingTraceHooked = false;
/** Record actual peer/partner reply trace entries for the armed result.
 *  Entries are stamped with the armed resultId at capture time, so Done
 *  counts exactly this run's replies (chained partner included) even if
 *  the chat bubble is deduped, removed or reattached before Done. */
function hookCrossingTrace() {
  if (crossingTraceHooked || !state.engine?.trace?.addEventListener) return;
  crossingTraceHooked = true;
  state.engine.trace.addEventListener("event", (e) => {
    const d = e.detail;
    if (!crossingCapture || !d) return;
    if (d.kind !== "peer_reply" && d.kind !== "partner_reply") return;
    if (crossingCapture.resultId !== state.binding?.resultId) return;
    crossingCapture.peerEvents.push({ ...d, resultId: crossingCapture.resultId });
  });
}
/** Baseline existing consent/reply nodes and bind crossing to this result. */
function armCrossing() {
  hookCrossingTrace();
  crossingCapture = {
    resultId: state.binding?.resultId ?? null,
    origin: state.binding?.origin || state.lastResult?.origin || null,
    baseline: new Set(document.querySelectorAll(".ns-consent-done, .ns-peer-reply, .ns-turn-error")),
    crossed: false,
    peerEvents: [],
  };
}
const disarmCrossing = () => { crossingCapture = null; };
function motionStage(stage, approved = motionApproved()) {
  try { motionSetStage(stage, { approved }); } catch { /* motion never blocks flow */ }
  document.querySelectorAll("[data-neg-flow]").forEach((n) => { n.dataset.stage = stage; });
}
/** Subtle entrance/feedback motion; fully off under prefers-reduced-motion. */
const animateIn = (node, keyframes = [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }]) => {
  if (!node || reducedMotion.matches || !node.animate) return;
  node.animate(keyframes, { duration: 240, easing: "ease-out" });
};
const pulse = (node) => animateIn(node, [{ opacity: 0.45 }, { opacity: 1 }]);
/** Polite one-line announcement for screen readers (never dumps a subtree). */
const announce = (message) => { verdictSummary.textContent = message; };
const shareListText = (share) => (share.length ? labelList(share) : "nothing personal");

const TRACE_STAGES = [
  ["◎", "Discover peer", "Find the selected peer and its published entry point."],
  ["⬡", "Inspect capabilities", "Read the declared manifest and network artifacts only."],
  ["◔", "Analyze request", "Extract the fields this task appears to ask for."],
  ["◐", "Build counter-offer", "Apply deterministic least-privilege rules before any call."],
  ["✋", "Human approval", "Wait for the visitor to choose what may proceed."],
  ["➤", "Share reduced data", "If approved, release only the current reduced share list."],
];
function updateTrace(stage = -1, status = "Ready", terminal = false) {
  if (!traceList) return;
  const section = traceList.closest(".agent-trace");
  if (section) { section.dataset.stage = String(stage); if (terminal) section.dataset.terminal = "1"; else delete section.dataset.terminal; }
  traceList.replaceChildren(...TRACE_STAGES.map(([icon, title, detail], index) => {
    // BLOCK/UNREADABLE: stage 4 is a terminal stop, not a wait for approval
    // that will never be offered.
    if (terminal && index === 4) { icon = "⬣"; title = "Stopped — nothing sent"; detail = "No approval needed. Nothing was sent and no peer was released."; }
    if (terminal && index === 5) { title = "Share reduced data — not reached"; detail = "This stage only runs after a Proceed approval, which is not offered here."; }
    if (!terminal && index === 4) detail = "Your choice: use Proceed or Decline in the approval box directly below the verdict.";
    const item = el("li", `trace-step${terminal && index === stage ? " is-terminal" : index < stage ? " is-complete" : index === stage ? " is-current" : ""}`);
    const dot = el("span", "trace-dot", index < stage ? "✓" : icon); dot.setAttribute("aria-hidden", "true");
    const copy = el("div"); copy.append(el("strong", null, title), el("span", null, detail));
    item.append(dot, copy);
    if (index === stage) animateIn(item, [{ opacity: 0.35, transform: "translateX(-6px)" }, { opacity: 1, transform: "none" }]);
    return item;
  }));
  if (traceStatus) { traceStatus.textContent = status; pulse(traceStatus); }
}

/** Any share-list or consent change revokes proceed consent + stored link. */
const resetProceed = () => { clearProceedConsent(); clearStoredPeerLink(); disarmCrossing(); };

// --- Sample picker ------------------------------------------------------------
let suppressAutoCheck = false;
const sampleRadios = new Map();
const pickerFragment = document.createDocumentFragment();
for (const [id, sample] of Object.entries(SAMPLES)) {
  const label = el("label", "sample");
  const radio = document.createElement("input");
  radio.type = "radio"; radio.name = "sample"; radio.value = id;
  radio.checked = id === state.pickedSample;
  radio.addEventListener("change", () => {
    state.pickedSample = id;
    urlInput.value = "";
    // Guided run: choosing never checks. Step 2 Consent must be shown and
    // confirmed before any check runs, synthetic samples included.
    if (state.guided.open) { updateNegotiationCard(); return; }
    if (!suppressAutoCheck) { explicitCheck = true; void checkSample(); } // same-origin synthetic: no consent needed
  });
  const text = el("span", "sample-text");
  text.append(el("strong", null, sample.label), el("span", "sample-blurb", sample.blurb),
    el("span", "sample-outcome", SAMPLE_OUTCOMES[id] || "Outcome shown after rehearsal"));
  label.append(radio,
    decorative("span", `sample-icon sample-icon-${id}`, SAMPLE_ICONS[id] || "●"),
    text, decorative("span", "sample-chevron", "›"));
  sampleRadios.set(id, radio);
  pickerFragment.append(label);
}
picker.append(pickerFragment); // one live-DOM insertion for the whole picker
/** Select a bundled sample as the rehearsal target (tour + recovery paths). */
const pickSample = (id) => {
  urlInput.value = "";
  suppressAutoCheck = true;
  sampleRadios.get(id)?.click();
  suppressAutoCheck = false;
};

const CHECK_LABEL = checkButton.textContent;
let explicitCheck = false; // scroll approval box into view only for user-started checks, never on load
const scrollApprovalIntoView = () => {
  if (!explicitCheck) return; explicitCheck = false;
  ($("proceed-box") || verdictBox.querySelector(".verdict-hero"))?.scrollIntoView({ block: "center" });
};
function setBusy(busy, message) {
  checkButton.disabled = busy;
  checkButton.textContent = busy ? "Rehearsing\u2026" : CHECK_LABEL;
  checkButton.setAttribute("aria-busy", String(busy));
  verdictBox.setAttribute("aria-busy", String(busy));
  for (const id of ["tour-1", "tour-2", "tour-3"]) $(id).disabled = busy;
  for (const radio of sampleRadios.values()) radio.disabled = busy;
  urlInput.disabled = busy;
  // Deep-linked #demo opens Choose while the landing auto-check is still
  // running: keep its Continue action in sync so it never stays disabled.
  if (state.guided.open && state.guided.step === 1 && guidedActions) {
    const next = guidedActions.querySelector("button");
    if (next) next.disabled = busy;
  }
  checkStatus.textContent = message || "";
}

function showMessage(message) {
  const box = el("div", "airlock-message");
  const heading = el("h3", "verdict-title", "\u25c7 Nothing sent");
  heading.tabIndex = -1;
  box.append(heading, el("p", null, message),
    el("p", "note", "Pick a labelled synthetic sample above, or paste another agent site URL and rehearse again."));
  verdictBox.replaceChildren(box);
  verdictBox.hidden = false;
  announce(message);
  animateIn(box);
}

/** Current share/withhold lists after the visitor's toggles (state.js owns
 *  the single definition shared by receipt, snapshot and outbound filter). */
const listsFor = (result) => (result === state.lastResult ? currentShareLists(state) : {
  share: (result.share || []).filter((f) => state.shareChoices[f] !== false),
  withheld: [...(result.withheld || []),
    ...(result.share || []).filter((f) => state.shareChoices[f] === false)
      .map((field) => ({ field, counter: null, byVisitor: true }))],
});
/** Shared counts (state.js resultCounts) for the visitor's current toggles. */
const countsFor = (result, lists = null) =>
  resultCounts(result, result ? (lists || listsFor(result)).share : []);
/** Peer asked for no personal details at all (e.g. PlateletFlow 0/0/0/0):
 *  approval copy must not claim a counter-offer / reduced answers. */
const nothingRequested = (result) => !!result && result.verdict === "ALLOW"
  && !(result.asks || []).length && !(result.share || []).length
  && !(result.withheld || []).length && !(result.blocked || []).length;

// --- Verdict rendering ----------------------------------------------------------
/**
 * Hero shared by verdict and UNREADABLE states. The one-sentence summary goes
 * to the dedicated aria-live region (not the whole subtree, which screen
 * readers would dump or skip); returns the focusable heading.
 */
function renderHero({ verdict, eyebrow, checkpoint, label, summary, extra, displayVerdict = verdict }) {
  verdictBox.replaceChildren();
  verdictBox.dataset.verdict = verdict;
  verdictSummary.textContent = summary;
  const hero = el("div", `verdict-hero verdict-${verdict.toLowerCase()}`);
  hero.append(el("p", "eyebrow", eyebrow));
  const heading = el("h3", "verdict-title");
  heading.tabIndex = -1;
  heading.append(
    el("span", "verdict-word", `${VERDICT_META[verdict]?.icon ?? "◇"} ${displayVerdict}`),
    el("span", "verdict-checkpoint", checkpoint),
  );
  hero.append(heading, el("p", "verdict-peer", label));
  extra(hero);
  verdictBox.append(hero);
  return heading;
}

function render(result, { focusHeading = false } = {}) {
  if (result.displayState === "UNREADABLE") { renderUnreadable(result); return; }
  const meta = VERDICT_META[result.verdict];
  const counts = result.verdict === "ALLOW-LESS"
    ? resultCountsLine(result, listsFor(result).share) : null;
  const heading = renderHero({
    verdict: result.verdict,
    displayVerdict: verdictLabel(result),
    eyebrow: meta.eyebrow,
    // "ALLOW COARSE ONLY" already carries the checkpoint words; don't repeat.
    checkpoint: verdictLabel(result) === "ALLOW COARSE ONLY" ? "" : meta.checkpoint,
    label: result.label,
    summary: `${verdictLabel(result)}. ${counts ? counts + ". " : ""}Details below.`,
    extra: (hero) => {
      const privateCount = result.withheld.filter((entry) => !entry.counter).length + result.blocked.length;
      const decision = result.verdict === "ALLOW-LESS"
        ? `Share less than requested. ${result.share.length} reduced answer${result.share.length === 1 ? "" : "s"} offered; ${privateCount} request${privateCount === 1 ? " stays" : "s stay"} private.`
        : result.verdict === "BLOCK"
          ? "Do not continue. Nothing will be sent to this peer."
          : nothingRequested(result)
            ? "This peer asked for no personal details. Review, then choose whether to proceed — nothing personal would be shared."
            : "Only coarse details are requested. Review the offer, then choose whether to proceed.";
      hero.append(el("p", "decision-summary", decision));
      if (counts) hero.append(el("p", "counts-line", counts));
      if (result.synthetic) hero.append(el("p", "synthetic-label", "Synthetic sample — nothing outside this site contacted yet"));
      hero.append(el("p", "verdict-explanation", result.explanation));
      const ring = decorative("div", "airlock-ring");
      const ringCore = el("div", "airlock-ring-core");
      ringCore.append(
        el("span", "ring-symbol", meta.icon),
        el("span", "ring-label", verdictLabel(result)),
        el("span", "ring-sub", meta.ringSub),
      );
      ring.append(ringCore);
      hero.append(ring);
      const withheldByField = new Map(result.withheld.map((w) => [w.field, w]));
      const blockedSet = new Set(result.blocked);
      const vented = [...result.withheld.filter((w) => !w.counter).map((w) => w.field), ...result.blocked];
      if (vented.length) {
        const chips = el("p", "vented-chips");
        for (const field of vented) chips.append(el("span", "vented-chip", `× ${fieldLabel(field)}`));
        hero.append(chips, el("p", "sealed-heading", "WITHHELD — NEVER SENT (THIS REHEARSAL)"));
        for (const field of vented) {
          const tokenText = el("span", "sealed-token-text");
          tokenText.append(el("strong", null, fieldLabel(field)),
            el("span", null, blockedSet.has(field)
              ? "Never-share · no counter-offer"
              : (withheldByField.get(field)?.reason || "Withheld — never sent")));
          const token = el("div", "sealed-token");
          token.append(el("span", "sealed-token-icon", "⬣"), tokenText,
            el("span", "sealed-badge", "🔒 SEALED"));
          hero.append(token);
        }
      }
      if (result.verdict !== "BLOCK" && result.share.length) {
        const shareRow = el("p", "share-instead");
        shareRow.append(el("span", null, `◐ Reduced answer${result.share.length === 1 ? "" : "s"} offered:`));
        for (const entry of result.withheld.filter((w) => w.counter)) {
          shareRow.append(el("span", "share-chip", `${fieldLabel(entry.field)} → ${fieldLabel(entry.counter)} only`));
        }
        const countered = new Set(result.withheld.map((w) => w.counter));
        for (const field of result.share.filter((f) => !countered.has(f))) {
          shareRow.append(el("span", "share-chip", `✓ ${fieldLabel(field)}`));
        }
        hero.append(shareRow);
      }
    },
  });

  const jumpLinks = [];
  if (result.sample === "good-peer" && result.verdict === "ALLOW-LESS") {
    jumpLinks.push(["Accept less", "#persona"]);
  }
  if (result.verdict !== "BLOCK") jumpLinks.push(["Offer slip", "#offer-slip"]);
  if (result.sample === "good-peer" && result.verdict === "ALLOW-LESS") {
    jumpLinks.push(["Partner", "#partner-send"]);
  }
  jumpLinks.push(["Receipt", "#receipt"]);
  renderJumpLinks(jumpLinks);
  mount("proceed-box");
  renderProceed(result);
  renderToggles(result);
  if (result.blocked.length) {
    verdictBox.append(el("p", "blocked-note",
      `Never share: ${labelList(result.blocked)}. These have no safe counter-offer in an agent exchange.`));
  }
  if (result.sample === "good-peer" && result.verdict === "ALLOW-LESS") {
    verdictBox.append(renderPersona(result));
  }
  mount("offer-slip");
  renderOfferSlip(result);
  mount("receipt");
  renderReceipt(result);
  updateTrace(4, result.verdict === "BLOCK" ? "Stopped — nothing sent · no approval needed" : "Approval required — Proceed / Decline below", result.verdict === "BLOCK");
  renderFindings(result);
  verdictBox.hidden = false;
  animateIn(verdictBox.querySelector(".verdict-hero"));
  if (focusHeading) heading.focus();
  scrollApprovalIntoView();
  guidedOnResult(result);
  updateNegotiationCard(result);
}

/** Jump links under the verdict so buried sections are one tap away. */
function renderJumpLinks(links) {
  if (!links.length) return;
  const nav = el("nav", "verdict-jumps");
  nav.setAttribute("aria-label", "Jump to result sections");
  nav.append(el("span", "verdict-jumps-label", "Jump to:"));
  for (const [label, href] of links) {
    const link = el("a", null, label);
    link.href = href;
    nav.append(link);
  }
  verdictBox.append(nav);
}

/** Negotiation toggles: the demo beat. Toggling revokes proceed consent. */
function renderToggles(result) {
  if (result.verdict === "BLOCK" || !result.share.length) return;
  const toggleBox = el("fieldset", "toggles");
  toggleBox.append(el("legend", null, "3. Choose what to share — the receipt updates as you toggle"));
  const counterOf = new Map(result.withheld.filter((w) => w.counter).map((w) => [w.counter, w]));
  for (const field of result.share) {
    const withheldEntry = counterOf.get(field);
    const label = el("label", "toggle");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = state.shareChoices[field] !== false;
    box.addEventListener("change", () => {
      const lists = setShareChoice(field, box.checked); // revokes proceed consent
      renderReceipt(result, lists);
      renderOfferSlip(result, lists);
      renderProceed(result, lists);
      updateNegotiationCard(result); // hero counts follow the same toggles
      pulse($("receipt")); pulse($("offer-slip"));
      announce(`Sharing ${lists.share.length} reduced answer${lists.share.length === 1 ? "" : "s"}; ` +
        `${countsFor(result, lists).withheld} withheld with no counter-offer \u2014 never sent. Receipt and offer slip updated. ` +
        "Proceed consent reset: you will be asked again before anything is released.");
    });
    label.append(box, el("span", null, withheldEntry
      ? `Share ${fieldLabel(field)} instead of ${fieldLabel(withheldEntry.field)} (exact value withheld)`
      : `Share ${fieldLabel(field)}`));
    toggleBox.append(label);
  }
  verdictBox.append(toggleBox);
}

function renderFindings(result) {
  const details = el("details", "findings");
  let failed = 0, warnings = 0;
  for (const f of result.findings) {
    if (f.status === "fail") failed++;
    else if (f.status === "warn") warnings++;
  }
  details.append(el("summary", null,
    `Deterministic findings (${result.findings.length} checks, ${failed} failed, ${warnings} warnings)`));
  const list = el("ul", null);
  for (const findingItem of result.findings) {
    const item = el("li", `finding-${findingItem.status}`);
    const statusWord = { pass: "Pass", warn: "Warning", fail: "Fail" }[findingItem.status] || findingItem.status;
    item.append(el("strong", null, `${statusWord} — ${findingItem.id}: `),
      document.createTextNode(findingItem.evidence));
    if (findingItem.fix) item.append(el("span", "fix", ` Fix: ${findingItem.fix}`));
    list.append(item);
  }
  details.append(list);
  verdictBox.append(details);
}

function renderReceipt(result, lists = listsFor(result)) {
  const receiptBox = $("receipt");
  if (!receiptBox) return;
  const { share, withheld } = lists;
  const counts = countsFor(result, lists);
  const receiptHead = el("div", "receipt-head");
  receiptHead.append(el("h4", null, "Final sharing receipt"),
    el("span", "receipt-stamp", result.verdict === "BLOCK" ? "⬣ NO DATA SENT ✓" : "◐ WITHHELD ✓"));
  const rows = [
    ["Peer", result.peerUrl || result.label],
    ["Verdict", verdictLabel(result)],
    ["Requested fields", result.asks.length ? labelList(result.asks) : "nothing personal found in its published files"],
    ["You would share", result.verdict === "BLOCK" ? "nothing — blocked" : shareListText(share)],
    ["Withheld", withheld.length
      ? withheld.map((w) => w.counter
          ? `${fieldLabel(w.field)} (counter-offer: ${fieldLabel(w.counter)})`
          : `${fieldLabel(w.field)}${w.byVisitor ? " (your toggle)" : ""}`).join("; ")
      : "nothing"],
    ["Blocked outright", result.blocked.length ? labelList(result.blocked) : "nothing"],
    ["Reduced vs exact", `${counts.reduced} reduced answer${counts.reduced === 1 ? "" : "s"} ready — not sent; ${counts.withheld} withheld with no counter-offer; ${counts.exact} exact value${counts.exact === 1 ? "" : "s"} as asked`],
    ["Origins contacted", result.originsContacted.join(", ") || "none"],
    ["Consent log (requests this page made)", consentLog.length ? consentLog.join(" · ") : "none recorded"],
    ["Checked at", result.checkedAt],
    ["Fingerprint (SHA-256 of checked files)", result.fingerprint],
  ];
  receiptBox.replaceChildren(receiptHead,
    table("receipt", rows.map(([name, value]) => {
      const head = el("th", null, name); head.scope = "row";
      return [head, el("td", name.startsWith("Fingerprint") ? "mono" : null, value)];
    })),
    el("p", "synthetic-label", result.synthetic
      ? "Synthetic rehearsal receipt — values are labelled examples, self-declared and unverified."
      : "Receipt from the published peer artifacts checked; files could change between rehearsal and call."),
    el("p", "note", result.receipt.toctou));
  document.querySelectorAll("[data-pc-receipt]").forEach((n) => renderReceiptStrip(n));
  stampReceipt();
}

function renderProceed(result, lists = null) {
  const proceedBox = $("proceed-box");
  if (!proceedBox) return;
  proceedBox.className = "";
  verdictBox.classList.remove("has-proceed-bar");
  proceedBox.replaceChildren();
  if (result.verdict === "BLOCK") {
    proceedBox.append(el("p", "approval-heading", "No approval needed — nothing sent"),
      el("p", "blocked-note",
      "This peer is blocked and will never be supplied to the pilot agent. The evidence above is quoted from its own published files."),
      button("Rehearse Maya’s synthetic enquiry instead", "secondary maya-alt", () => requestSampleCheck("good-peer")));
    return;
  }
  if (state.binding?.proceedConsent && state.binding.resultId === result.id) {
    const { share } = lists || listsFor(result);
    proceedBox.append(el("p", "approval-heading", "Approved — peer released to the pilot"), el("p", null,
      `Peer released to the pilot for one bounded, read-only exchange. Share list: ${shareListText(share)}. ` +
      "Now ask in the chat below, for example: “Call the peer once and ask what it offers.” The runtime will still show its own contact consent card."));
    const link = el("a", null, "Go to Ask PeerCheck");
    link.href = "#assistant";
    proceedBox.append(link);
    return;
  }
  // In-flow approval box directly under the verdict: never fixed/hidden,
  // so the approve button is always where the trace says it is.
  proceedBox.className = "proceed-inline";
  proceedBox.append(el("p", "approval-heading", "Human approval — your choice"));
  const bar = el("div", "proceed-bar");
  bar.append(
    button(nothingRequested(result) ? "Proceed — nothing personal requested…" : "Proceed — with reduced answers only…", "proceed-button", () => {
      const { share, withheld } = lists || listsFor(result);
      // Bind this dialog to this result + share list; Allow verifies it.
      captureProceedBinding(result, share);
      proceedText.textContent =
        `Release ${result.label} to the pilot agent for one short, read-only question? ` +
        (nothingRequested(result)
          ? "This peer asked for no personal details, so nothing personal is shared. "
          : `Share list: ${shareListText(share)}. `) +
        `Exact values withheld: ${withheld.length ? labelList(withheld.map((w) => w.field)) : "nothing"}. ` +
        `Checked files fingerprint: ${result.fingerprint}. Files could change between check and call; ` +
        "the pilot sends no exact fields, keys or payment details, and the peer's reply is treated as untrusted data.";
      openModal(proceedDialog);
    }),
    button("Decline — send nothing", "secondary decline-button", () => {
      resetProceed();
      renderProceed(result);
      updateNegotiationCard(result);
      setBusy(false, "Declined. The peer has not been released to the pilot; no data was sent.");
    }),
  );
  proceedBox.append(bar, el("p", "approval-note",
    "Proceed releases this peer to the pilot for one bounded, read-only exchange (you will be asked to confirm). Decline sends nothing."));
}

// --- Running checks ---------------------------------------------------------------
let sampleCheckToken = 0; // F-07: only the newest sample check may commit
const withWatchdog = (promise, ms = 25000) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`timed out after ${Math.round(ms / 1000)} seconds`)), ms)),
]);

async function checkSample({ focusHeading = false } = {}) {
  document.dispatchEvent(new CustomEvent("peercheck:peer-changed"));
  const sampleId = state.pickedSample; // captured: a later pick cannot rebind this run
  const runToken = ++sampleCheckToken;
  // Sequence guard + clear proceed binding/consent/crossing on check start.
  const seq = beginCheck(); disarmCrossing(); clearStoredPeerLink(); consentLog = [];
  const isStale = () => runToken !== sampleCheckToken || state.pickedSample !== sampleId || !isCurrentCheck(seq);
  motionStage("checking", false);
  updateTrace(0, "Discovering synthetic peer");
  setBusy(true, "Fetching the bundled sample from this site and running deterministic checks\u2026");
  try {
    updateTrace(1, "Inspecting published capabilities");
    const run = await withWatchdog(runSampleCheck(sampleId));
    if (isStale()) return false; // superseded while in flight: discard, never render/bind
    if (!run.ok) { clearProceedBinding(); const m = `Sample check could not run: ${run.reason}`; showMessage(m); updateTrace(-1, "Could not complete \u2014 nothing sent"); setBusy(false, ""); guidedCheckFailed(m); return false; }
    updateTrace(2, "Analyzing the request");
    logConsent(`synthetic sample rehearsed same-origin (${sampleId}); 0 external requests`);
    if (!recordResult(run.result, { peerUrl: run.peerUrl, sample: sampleId, origin: run.result.origin, checkConsent: "sample", checkSeq: seq })) return false;
    clearStoredPeerLink();
    render(run.result, { focusHeading });
    setBusy(false, `Checked ${run.result.label}: ${verdictLabel(run.result)}. Nothing outside this site was contacted.`);
    return true;
  } catch (error) {
    if (isStale()) return false;
    clearProceedBinding();
    const m = `Sample check failed unexpectedly: ${error.message}. No verdict was produced, so nothing can be supplied to the pilot.`;
    showMessage(m);
    updateTrace(-1, "Could not complete \u2014 nothing sent");
    setBusy(false, "");
    guidedCheckFailed(m);
    return false;
  }
}

async function checkTyped(typed, origin) {
  document.dispatchEvent(new CustomEvent("peercheck:peer-changed"));
  const seq = beginCheck(); disarmCrossing(); clearStoredPeerLink(); consentLog = [];
  motionStage("checking", false);
  updateTrace(0, "Discovering peer origin");
  setBusy(true, `Contacting ${origin} for its agent-manifest.json and network file only\u2026`);
  try {
    updateTrace(1, "Inspecting published capabilities");
    const run = await withWatchdog(runUrlCheck(typed, {
      pageOrigin: location.origin,
      consent: { origin, allowed: true },
    }));
    if (!isCurrentCheck(seq)) return false; // stale result discarded
    if (!run.ok) { clearProceedBinding(); const m = `Check could not run: ${run.reason}. Nothing was contacted.`; showMessage(m); updateTrace(-1, "Could not complete \u2014 nothing sent"); setBusy(false, ""); guidedCheckFailed(m); return false; }
    updateTrace(2, "Analyzing the request");
    logConsent(`consented GET of agent files from ${run.origin}`);
    if (!recordResult(run.result, { peerUrl: run.peerUrl, origin: run.origin, checkConsent: "allowed", checkSeq: seq })) return false;
    clearStoredPeerLink();
    // Guided cross-origin: arm the fresh step-2 consent BEFORE rendering, so
    // guidedOnResult cannot jump to the BLOCK verdict ahead of re-consent.
    if (run.needsReconsent && state.guided.open) {
      setGuided({
        awaitingResult: false, consentError: null,
        pendingCheck: { kind: "url", typed: run.needsReconsent.url, origin: run.needsReconsent.origin, redirectFrom: origin },
      });
    }
    render(run.result);
    if (run.needsReconsent) {
      // Cross-origin network file (redirects are refused at fetch): nothing
      // was fetched from the other origin. Offer fresh consent for it;
      // declining leaves the BLOCK verdict.
      pendingConsent = { typed: run.needsReconsent.url, origin: run.needsReconsent.origin, redirectFrom: origin };
      consentText.textContent =
        `${origin} declares its network file on a different origin, ${run.needsReconsent.origin}. ` +
        "Nothing was fetched from that origin. Allow PeerCheck to check that origin instead " +
        "(same limits: agent-manifest.json and network file only, no personal data)?";
      setBusy(false, `Network file on ${run.needsReconsent.origin}; nothing fetched there pending your consent.`);
      motionStage("consent", false);
      // Guided: step 2 itself is the visible consent surface — no covering
      // dialog. Non-guided keeps the consent dialog.
      if (state.guided.open) guidedGo(2); else openModal(consentDialog);
      return false;
    }
    setBusy(false, `Checked ${origin}: ${verdictLabel(run.result)}. Origins contacted: ${run.result.originsContacted.join(", ")}.`);
    return true;
  } catch (error) {
    if (!isCurrentCheck(seq)) return false;
    clearProceedBinding();
    const m = `Check failed unexpectedly: ${error.message}. No verdict was produced, so nothing can be supplied to the pilot.`;
    showMessage(m);
    updateTrace(-1, "Could not complete \u2014 nothing sent");
    setBusy(false, "");
    guidedCheckFailed(m);
    return false;
  }
}

urlInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") { event.preventDefault(); checkButton.click(); }
});
const markTourStep = (step) => {
  for (const n of [1, 2, 3]) {
    const b = $(`tour-${n}`);
    if (n === step) b.setAttribute("aria-current", "step");
    else b.removeAttribute("aria-current");
  }
};
checkButton.addEventListener("click", () => {
  explicitCheck = true;
  resetProceed();
  const typed = state.guided.open && state.guided.mode !== "real-site" ? "" : urlInput.value.trim();
  state.typedUrl = typed;
  // Guided run: this button only advances Choose -> Consent. The check
  // itself runs solely from the explicit confirm on visible step 2, for
  // samples and real sites alike (even a previously allowed origin).
  if (state.guided.open) { guidedRequestCheck(typed); return; }
  if (!typed) { void checkSample(); return; }
  const classified = classifyTargetUrl(typed, { pageOrigin: location.origin });
  if (!classified.ok) { showMessage(classified.reason); setBusy(false, "Nothing was contacted."); return; }
  if (consentFor(classified.origin) === "allowed") { void checkTyped(typed, classified.origin); return; }
  pendingConsent = { typed, origin: classified.origin };
  consentText.textContent =
    `PeerCheck would contact ${classified.origin} and fetch only its agent-manifest.json and network file ` +
    "(a plain GET, no personal data, no cookies). Redirects are refused: if that site redirects, no other " +
    "origin is contacted and the check fails closed. Declining means 0 requests made.";
  motionStage("consent", false); openModal(consentDialog);
});

// --- Dialogs: consent, proceed, partner -------------------------------------------
/** Close a dialog and hand back (and clear) its pending state. */
const takePending = (dialog, get, clear) => {
  const pending = get();
  clear();
  closeModal(dialog);
  return pending;
};
const takeConsent = () => takePending(consentDialog, () => pendingConsent, () => { pendingConsent = null; });

$("consent-allow").addEventListener("click", () => {
  const pending = takeConsent();
  if (!pending) return;
  recordCheckConsent(pending.origin, true);
  explicitCheck = true;
  void checkTyped(pending.typed, pending.origin);
});
$("consent-decline").addEventListener("click", () => {
  const pending = takeConsent();
  if (pending) recordCheckConsent(pending.origin, false);
  resetProceed();
  logConsent("declined before fetch; 0 requests made");
  showMessage(pending?.redirectFrom
    ? `Declined. Nothing was fetched from ${pending.origin} and the BLOCK verdict stands.`
    : "Declined. 0 requests made.");
  setBusy(false, "Declined — 0 requests made.");
  if (state.guided.open) guidedGo(1);
});
consentDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  $("consent-decline").click();
});
for (const [dialog, onDismiss] of [
  [proceedDialog, () => { clearProceedBinding(); setBusy(false, "Not proceeding. The peer has not been released to the pilot."); }],
  [$("partner-dialog"), () => { pendingPartnerUrl = null; setBusy(false, "Partner handoff declined. Nothing was sent."); }],
]) {
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeModal(dialog);
    onDismiss();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) { closeModal(dialog); onDismiss(); } // backdrop click = decline
  });
}
consentDialog.addEventListener("click", (event) => {
  if (event.target === consentDialog) $("consent-decline").click();
});

$("proceed-allow").addEventListener("click", () => {
  closeModal(proceedDialog);
  const result = state.lastResult;
  // Verify the capture taken when this dialog opened: same result, same
  // share list. A chat check_peer or toggle in between refuses, plainly.
  const share = result ? listsFor(result).share : [];
  const check = verifyProceedBinding(result, share);
  clearProceedBinding();
  if (!check.ok || !recordProceedConsent(result.id, true)) {
    resetProceed();
    if (result) renderProceed(result);
    motionStage("verdict", false);
    const message = "Not proceeding — the check or share list changed while that dialog was open, " +
      "so the approval no longer matches. Nothing was sent; review the current verdict and Proceed again if you still want to.";
    setBusy(false, message);
    announce(message);
    return;
  }
  clearStoredPeerLink(); // force the runtime through supplyPeer + its consent card
  armCrossing(); // baseline stale consent/reply nodes; bind resultId+origin
  // Bind chat to the released peer: an existing chat may hold stale
  // "peer not released" turns from before Proceed. Reset it and seed the
  // code-decided binding so step 5 cannot repeat the stale claim.
  document.querySelector("#ns-newchat")?.click();
  if (state.engine) {
    state.engine.history = [{ role: "user", content:
      `Page state from PeerCheck code (current, overrides any earlier chat): peer ${result.label} ` +
      `verdict ${result.verdict}, resultId ${result.id}, proceed consent recorded, peerSuppliable true. ` +
      "The peer IS released to handshake_pilot for one bounded read-only call. " +
      "Do not say the peer is not released; call website_get_peercheck_state if unsure, then hand to handshake_pilot." }];
  }
  renderProceed(result);
  motionStage("approve", false); // Proceed done; contact consent still gates crossing
  updateTrace(5, "Peer released after approval — reduced share ready, not sent yet");
  setBusy(false, "Proceed consent recorded for this result. Ask the guide in chat to call the peer once.");
  guidedGo(5);
});
$("proceed-decline").addEventListener("click", () => {
  closeModal(proceedDialog);
  resetProceed(); motionStage("verdict", false);
  if (state.lastResult) { renderProceed(state.lastResult); updateNegotiationCard(state.lastResult); }
  setBusy(false, "Not proceeding. The peer has not been released to the pilot.");
});

$("partner-allow").addEventListener("click", () => {
  const url = takePending($("partner-dialog"), () => pendingPartnerUrl, () => { pendingPartnerUrl = null; });
  if (url) {
    logConsent(`offer slip opened on synthetic partner origin ${PARTNER_ORIGIN} (fragment only)`);
    const opened = window.open(url, "_blank", "noopener");
    if (!opened) {
      setBusy(false, "Your browser blocked the partner tab. Allow pop-ups for this site, then send the offer slip again \u2014 nothing was sent.");
      announce("Partner tab blocked by the browser. Nothing was sent.");
    } else {
      setBusy(false, "Synthetic partner opened in a new tab with the offer slip in its URL fragment.");
    }
  }
});
$("partner-decline").addEventListener("click", () => {
  takePending($("partner-dialog"), () => pendingPartnerUrl, () => { pendingPartnerUrl = null; });
  setBusy(false, "Partner handoff declined. Nothing was sent.");
});

// --- UNREADABLE: couldn't read is not a verdict -----------------------------------
function renderUnreadable(result) {
  updateTrace(4, "Stopped — nothing sent · no approval needed", true);
  renderHero({
    verdict: "UNREADABLE",
    eyebrow: "◇ COULDN\u2019T READ \u2260 UNSAFE",
    checkpoint: "NOT A VERDICT",
    label: result.label,
    summary: "UNREADABLE. Couldn\u2019t read the site; that doesn\u2019t mean it\u2019s unsafe, and nothing was sent. Details below.",
    extra: (hero) => {
      hero.append(el("p", "verdict-explanation", result.explanation));
      hero.append(el("p", "note",
        "What the site owner would add: serve agent-manifest.json publicly with Access-Control-Allow-Origin: * " +
        "so other agent sites can read it. PeerCheck uses no proxy — a proxy would see every site you rehearse."));
      hero.append(el("p", "approval-heading", "No approval needed — nothing sent"));
      hero.append(button("Rehearse the synthetic Maya enquiry instead", null,
        () => requestSampleCheck("good-peer")));
    },
  });
  renderJumpLinks([["Receipt", "#receipt"]]);
  mount("proceed-box");
  const terminalBox = $("proceed-box");
  if (terminalBox) terminalBox.append(
    el("p", "approval-heading", "No approval needed — nothing sent"),
    el("p", "approval-note", "This peer could not be read, so there is nothing to approve and no Proceed is offered. Nothing was sent."),
    button("Rehearse Maya’s synthetic enquiry instead", "maya-alt", () => requestSampleCheck("good-peer")));
  mount("receipt");
  renderReceipt(result);
  verdictBox.hidden = false;
  animateIn(verdictBox.querySelector(".verdict-hero"));
  scrollApprovalIntoView();
  guidedOnResult(result);
  updateNegotiationCard(result);
}

// --- Persona: judge is the property manager -----------------------------------------
function renderPersona(result) {
  const box = el("section", "persona");
  box.id = "persona";
  box.append(el("p", "eyebrow", "PERSONA SWITCH"));
  box.append(el("h4", null, "Now you are the property manager"));
  box.append(el("p", null,
    "Maya\u2019s offer slip is on your desk. Purpose checklist for an inspection enquiry — " +
    "enough for this stage, exact details only at formal application if Maya chooses:"));
  const list = el("ul", "purpose-list");
  for (const line of [
    "Adult \u2713 age band (wide; adult check only)",
    "Area \u2713 current suburb",
    "Contactable \u2713 relay address (example; PeerCheck operates no relay)",
    "Affordability \u2713 income band (self-declared, unverified)",
    "Identity \u2713 first name until a later rung",
  ]) list.append(el("li", null, line));
  box.append(list);
  const outcome = el("p", "persona-outcome");
  outcome.setAttribute("role", "status");
  const actions = el("div", "persona-actions");
  const markPressed = (chosen) => {
    for (const b of actions.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === chosen));
    pulse(outcome);
  };
  const acceptButton = button("Accept less", null, () => {
      markPressed(acceptButton);
      outcome.textContent = "Accept less — purpose met for an inspection enquiry. " +
        "Later rung, if Maya chooses to apply: formal application exact pack via the agency\u2019s official channel. " +
        "Nothing exact was sent to reach this point.";
    });
  const insistButton = button("Insist on exact income", "secondary", () => {
      markPressed(insistButton);
      outcome.textContent = "The manager insists on exact income at enquiry stage. Maya declines. " +
        "Receipt stands: 0 exact values as asked were sent, and the enquiry simply does not proceed. " +
        "A refusal is itself a result worth showing.";
    });
  acceptButton.setAttribute("aria-pressed", "false");
  insistButton.setAttribute("aria-pressed", "false");
  actions.append(acceptButton, insistButton);
  box.append(actions, outcome);
  return box;
}

// --- Offer slip -----------------------------------------------------------------------
// Cache the built offer per result+share-list so re-renders and the partner
// handoff reuse it instead of rebuilding (buildOffer walks every ask).
let offerCache = { key: null, offer: null };
function currentOffer(result, lists = null) {
  const { share } = lists || listsFor(result);
  const key = `${result.id}|${share.join(",")}`;
  if (offerCache.key === key) return offerCache.offer;
  const offer = buildOffer(result, {
    share,
    values: result.sample === "good-peer" ? MAYA_SYNTHETIC_VALUES : undefined,
  });
  offerCache = { key, offer };
  return offer;
}
function renderOfferSlip(result, lists = null) {
  const box = $("offer-slip");
  if (!box) return;
  box.replaceChildren();
  if (result.verdict === "BLOCK") return;
  const offer = currentOffer(result, lists);
  box.append(el("h4", null, "Offer slip — peercheck-offer/v0.1 (draft proposal)"));
  const askedHead = el("th", null, "Asked"); askedHead.scope = "col";
  const offeredHead = el("th", null, "Offered instead"); offeredHead.scope = "col";
  box.append(table("receipt offer-table", [
    [askedHead, offeredHead],
    ...offer.offers.map((o) => [el("td", null, o.asked),
      el("td", null, `${o.offered_label} only${o.value ? ` — ${o.value}` : ""}`)]),
    ...offer.withheld.map((w) => [el("td", null, w.asked),
      el("td", null, "Withheld — never sent (this rehearsal)")]),
  ]));
  const details = el("details", "offer-json");
  details.append(el("summary", null, "Machine-readable offer object (JSON)"));
  // Serialise lazily on first open: toggles re-render the slip often, and
  // pretty-printing the offer each time is wasted work until asked for.
  details.addEventListener("toggle", () => {
    if (details.open && !details.querySelector("pre")) {
      details.append(el("pre", "mono", JSON.stringify(offer, null, 2)));
    }
  });
  box.append(details);
  const copyButton = button("Copy offer JSON", "secondary", async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(offer, null, 2));
      copyButton.textContent = "Copied \u2713";
      announce("Offer JSON copied. It names withheld fields but carries no withheld values.");
    } catch {
      details.open = true;
      copyButton.textContent = "Copy unavailable \u2014 JSON opened below";
    }
    setTimeout(() => { copyButton.textContent = "Copy offer JSON"; }, 2600);
  });
  box.append(copyButton);
  if (result.sample === "good-peer") {
    const partnerButton = button("Send this offer slip to our labelled synthetic partner site", "secondary",
      () => openPartnerDialog(result));
    partnerButton.id = "partner-send";
    box.append(partnerButton);
    box.append(el("p", "note",
      "Separate origin, static completion demo built by the PeerCheck entrant — not a real business, " +
      "not a submitted agentic site, and acceptance implies no tenancy decision."));
  }
}

// --- Synthetic partner handoff (fragment, synthetic values only) ----------------------
function openPartnerDialog(result) {
  const offer = currentOffer(result);
  const bytes = new TextEncoder().encode(JSON.stringify(offer));
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const encoded = btoa(binary)
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  pendingPartnerUrl = `${PARTNER_ORIGIN}/#offer=${encoded}`;
  $("partner-text").textContent =
    `This opens ${PARTNER_ORIGIN} in a new tab. Exactly these ${offer.offers.length} synthetic reduced value${offer.offers.length === 1 ? "" : "s"} travel in the ` +
    `URL fragment (never sent to a server, stripped from history on arrival): ` +
    offer.offers.map((o) => `${o.offered_label}: ${o.value || "(label only)"}`).join("; ") +
    `. Withheld fields are named in the slip but carry no values. The handoff is unauthenticated and ` +
    `synthetic; opening the tab discloses your IP/browser to that origin, as any link does.`;
  openModal($("partner-dialog"));
}

// --- Judge tour (3 stops, real controls on the demo screen) -------------------
// The demo has its own screen (#demo): every tour stop navigates there and
// runs the same 6-step guided flow — Choose first, Consent step 2 is never
// skipped, even for Maya's synthetic sample.
$("demo-button").addEventListener("click", () => {
  markTourStep(1);
  pickSample("good-peer");
  updateTrace(0, "Starting 60-second Maya demo");
  guidedOpen("sample");
});
$("tour-1").addEventListener("click", () => {
  markTourStep(1);
  pickSample("good-peer");
  guidedOpen("sample");
});
$("tour-2").addEventListener("click", () => {
  // Accept less is the persona beat inside the Verdict step's details; it
  // is reached honestly via Choose -> Consent -> Verdict, never by jumping
  // past consent to a pre-run result.
  markTourStep(2);
  pickSample("good-peer");
  guidedOpen("sample");
});
$("tour-3").addEventListener("click", () => {
  markTourStep(3);
  guidedOpen("real-site");
  setBusy(false, "Paste an agent site URL, then continue to consent. Consent is asked before any contact.");
});
// Approval box is in-flow (see renderProceed): no fixed bar to hide.


// --- Guided run demo screen (hash route #demo, not a modal) ------------------
// Jay: "demo should have its own screen instead". The 6-step guided run is
// a dedicated full screen routed by location.hash: Demo nav, "Start guided
// run", "Check a real site" and the tour all navigate to #demo; Back to
// home, Esc, browser Back and the How it works / Receipts nav leave it.
// Deep-linking #demo loads straight onto the demo screen. Home (main +
// footer) hides while the demo is open; the site nav stays, so How it
// works / Receipts keep working from inside the demo.
//
// The screen runs over the REAL controls/state machine: nodes are
// relocated into its step panels and returned home on exit, never cloned,
// so checker/consent/relay/model-picker behaviour is identical inside and
// out. Gates are unskippable: progress items are non-interactive, and
// forward steps require the real gate (guidedStepAllowed in state.js) — a
// result for Verdict, ALLOW/ALLOW-LESS for Approve, recorded proceed
// consent for Ask. Consent is visible step 2; Proceed/Decline render ONLY
// on step 4; step 3's primary is "Review approval". BLOCK/UNREADABLE end
// terminal on step 3. Contact consent stays the runtime's own card on
// step 5, and the Ask chat / peer reply are the real assistant, relocated.
//
// Hero hooks (delegated, so timing-safe):
//   #guided-start | [data-guided-start]        "Start guided run"
//   #guided-real-site | [data-guided-real-site] "Check a real site"
// Negotiation-card hooks updated here if present:
//   [data-neg-verdict] text; [data-neg-pill="ALLOW|ALLOW-LESS|BLOCK"]
//   (aria-current + .is-selected on the live verdict, role=status in markup);
//   [data-neg-count="asked|reduced|withheld|exact"] numbers;
//   [data-neg-withheld] withheld names; [data-neg-status] status line;
//   [data-neg-flow] gets dataset.stage = guided step / trace stage.
// Screen classes for CSS: .demo-screen .guided-shell .guided-progress
// .guided-step-panel .guided-actions .guided-summary-rows .guided-terminal.
// Critical layout (flex shell, in-flow >=56px actions that can never
// obscure the panel) is also set inline so the screen works before/without
// the stylesheet rules.
const guidedPlaceholders = new Map();
let guidedScreen = null, guidedPanels = [], guidedActions = null, guidedProgress = null;
let guidedScroll = null, guidedReturnFocus = null, guidedHomeScrollY = 0;
let guidedDetailsOpen = false;
const DEMO_HASH = "#demo";
const LIVE_HASH = "#live";
// Two dedicated screens, one gated machine: #demo = synthetic guided run,
// #live = real-site check + Ask PeerCheck + peer call. Controls relocate
// into whichever screen is active and return home on exit, never cloned.
const guidedScreens = {};
let guidedScreenKey = "demo";
const screenKeyForMode = (mode) => mode === "real-site" ? "live" : "demo";
const isLive = () => guidedScreenKey === "live";
// Hashes that mean "home": leaving the demo for one of these restores the
// controls and scrolls to that home section. In-demo anchors (verdict jump
// links #persona/#offer-slip/#partner-send/#receipt, #assistant) are NOT
// home routes — following one must never exit the demo mid-run.
const HOME_ROUTES = new Set(["", "#", "#top", "#how", "#verdict", "#rehearse", "#network", "#assistant"]);
const HOME_TITLE = document.title;

function guidedMove(node, panel) {
  if (!node || !panel || node.parentNode === panel) return;
  if (!guidedPlaceholders.has(node)) {
    const mark = document.createComment("guided-home");
    node.parentNode?.insertBefore(mark, node);
    guidedPlaceholders.set(node, mark);
  }
  panel.append(node);
}
function guidedRestoreAll() {
  for (const [node, mark] of guidedPlaceholders) {
    if (mark.parentNode) mark.parentNode.insertBefore(node, mark);
    mark.remove();
  }
  guidedPlaceholders.clear();
  const proceedBox = $("proceed-box");
  if (proceedBox) proceedBox.style.display = "";
  for (const node of verdictBox.querySelectorAll(".toggles, .persona, .findings, #offer-slip, #receipt, .verdict-jumps")) {
    node.hidden = false;
  }
  checkButton.style.display = "";
}
/**
 * Hero negotiation card = live state, never a pre-populated verdict.
 * No result yet: honest ready state — picked sample labelled synthetic,
 * no pill selected, counts shown as "—" (not 0, not Maya's 7/5/2/0),
 * nothing claimed checked or sent. With a result: heading, peer node,
 * verdict, counts (shared resultCounts via countsFor), withheld names
 * and review rows all sync to that real checked peer.
 */
function updateNegotiationCard(result = state.lastResult) {
  const counts = countsFor(result); // shared resultCounts; Maya = 7/5/2/0
  const verdict = result?.displayState || result?.verdict || "";
  const sample = SAMPLES[state.pickedSample];
  const peerHost = (() => {
    try { return new URL(result?.origin || result?.peerUrl).host; } catch { return null; }
  })();
  // Heading syncs to the real peer: bound result label, else picked sample.
  document.querySelectorAll('[data-neg="peer-label"], #neg-card-heading').forEach((n) => {
    const raw = result?.label || sample?.label || "Peer site";
    const synthetic = result ? !!result.synthetic : true;
    const base = raw.replace(/\s*\((?:labelled )?synthetic(?: sample)?\)\s*$/i, "");
    n.replaceChildren(document.createTextNode(synthetic ? `${base} ` : base));
    if (synthetic) n.append(el("span", "neg-sample-label", "(labelled synthetic sample)"));
  });
  document.querySelectorAll('[data-neg="peer-name"]').forEach((n) => {
    n.textContent = "Peer site";
  });
  document.querySelectorAll("[data-neg-verdict]").forEach((n) => {
    n.textContent = result ? verdictLabel(result) : "Not checked yet";
  });
  document.querySelectorAll("[data-neg-pill]").forEach((n) => {
    const live = !!verdict && n.dataset.negPill === verdict;
    n.classList.toggle("is-selected", live);
    if (live) n.setAttribute("aria-current", "true"); else n.removeAttribute("aria-current");
  });
  document.querySelectorAll("[data-neg-count]").forEach((n) => {
    n.textContent = result ? String(counts[n.dataset.negCount] ?? "—") : "—";
  });
  document.querySelectorAll("[data-neg-withheld]").forEach((n) => {
    if (!result) {
      n.textContent = "Withheld — never sent: shown after the check · nothing sent yet";
      return;
    }
    const names = counts.withheldFields; // no-counter only (Maya: phone + exact location)
    n.textContent = names.length
      ? `Withheld — never sent: ${names.map(fieldLabel).join(" · ")}`
      : "Withheld — never sent: nothing";
  });
  document.querySelectorAll("[data-neg-status]").forEach((n) => {
    n.textContent = !result
      ? "Ready — no check run yet · No data sent"
      : verdict === "BLOCK" || verdict === "UNREADABLE" ? "Stopped — nothing sent · no approval needed"
      : state.binding?.proceedConsent ? "Approved — peer released to the pilot"
      : nothingRequested(result) ? "No personal details requested — nothing sent"
      : "Counter-offer ready — not sent";
  });
  document.querySelectorAll("[data-neg-ready-text]").forEach((n) => {
    n.textContent = !result ? "Ready to check"
      : verdict === "BLOCK" || verdict === "UNREADABLE" ? "Stopped"
      : state.binding?.proceedConsent ? "Approved" : "Ready to review";
  });
  document.querySelectorAll("[data-neg-foot]").forEach((n) => {
    n.textContent = state.binding?.proceedConsent
      ? "Approved by you — contact still asks before calling"
      : "Nothing sent until you approve";
  });
  document.querySelectorAll('[data-neg="review-rows"]').forEach((n) => {
    if (!result) {
      n.replaceChildren(
        el("p", null, sample
          ? `${sample.label}: ${sample.blurb}`
          : "Pick a labelled synthetic sample or a real site to rehearse."),
        el("p", "note", "Ready state — no verdict yet. Run the guided check and this card "
          + "shows that peer's actual counter-offer. Nothing is sent before your approval."));
      return;
    }
    const share = listsFor(result).share;
    n.replaceChildren(
      el("p", null, nothingRequested(result)
        ? "No personal details requested — nothing to share or withhold"
        : `Reduced answers offered: ${share.length ? labelList(share) : "none"}`),
      el("p", null, `Withheld: ${counts.withheldFields.length ? labelList(counts.withheldFields) : "nothing"}`),
      el("p", "note", result.synthetic
        ? "Labelled synthetic sample — nothing outside this site contacted yet. Nothing is sent before your approval."
        : "From this peer's published files as checked. Nothing is sent before your approval."));
  });
  document.querySelectorAll("[data-neg-flow]").forEach((n) => {
    n.dataset.verdict = verdict;
    if (!result) n.dataset.stage = "choose";
  });
  const card = $("negotiation-card");
  if (card) {
    card.dataset.verdict = verdict;
    card.dataset.state = !result ? "ready"
      : verdict === "BLOCK" || verdict === "UNREADABLE" ? "blocked" : "checked";
    card.dataset.pcStage = !result ? "choose"
      : verdict === "BLOCK" || verdict === "UNREADABLE" ? "blocked" : "verdict";
    card.dataset.pcApproved = String(!!state.binding?.proceedConsent);
  }
  if (result) {
    motionStage(verdict === "BLOCK" || verdict === "UNREADABLE" ? "blocked"
      : state.binding?.proceedConsent ? "approve" : "verdict", motionApproved());
  }
}
function guidedBuild(key = guidedScreenKey) {
  guidedScreenKey = key;
  const cached = guidedScreens[key];
  if (cached) {
    ({ screen: guidedScreen, panels: guidedPanels, actions: guidedActions,
       progress: guidedProgress, scroll: guidedScroll } = cached);
    return guidedScreen;
  }
  const live = key === "live";
  // Static shell in index.html (#demo-screen / #live-screen, hidden until
  // routed to); fall back to building one so the screen works without it.
  guidedScreen = $(live ? "live-screen" : "demo-screen") || el("section", live ? "live-screen" : "demo-screen");
  guidedScreen.id = live ? "live-screen" : "demo-screen";
  guidedScreen.classList.add(live ? "live-screen" : "demo-screen");
  guidedScreen.setAttribute("aria-labelledby", live ? "live-heading" : "guided-heading");
  // Layout that can never obscure content: flex column shell — header
  // (Back to home + step heading) and progress in flow at the top, one
  // padded scroll region for the step panel, actions in flow at the
  // bottom. Nothing floats over the panel, so no text hides under the
  // header or the action bar at any scroll position. The screen itself
  // is a plain section (never a dialog): body.demo-active gives it the
  // full viewport height under the site nav.
  const shell = el("div", "guided-shell");
  Object.assign(shell.style, {
    display: "flex", flexDirection: "column", gap: "0",
    flex: "1 1 auto", minHeight: "0", minWidth: "0",
    overscrollBehavior: "contain", overflow: "hidden",
  });
  const head = el("div", "guided-head");
  Object.assign(head.style, {
    display: "flex", alignItems: "center", gap: "12px",
    flex: "0 0 auto", paddingBottom: "4px",
  });
  const backButton = button("\u2190 Back to home", "secondary guided-back", () => guidedClose());
  Object.assign(backButton.style, {
    flex: "0 0 auto", minHeight: "48px", touchAction: "manipulation",
  });
  const heading = el("h2", null, live ? "Live mode" : "Guided run"); heading.id = live ? "live-heading" : "guided-heading"; heading.tabIndex = -1;
  Object.assign(heading.style, { flex: "1 1 auto", minWidth: "0", margin: "0" });
  head.append(backButton, heading);
  guidedProgress = el("ol", "guided-progress");
  guidedProgress.setAttribute("aria-label", live ? "Live mode progress" : "Guided run progress");
  guidedProgress.style.flex = "0 0 auto";
  GUIDED_STEPS.forEach((label, i) => {
    const item = el("li", "guided-progress-step", `${i + 1} ${label}`);
    item.dataset.step = String(i + 1);
    guidedProgress.append(item);
  });
  guidedPanels = GUIDED_STEPS.map((label, i) => {
    const panel = el("section", "guided-step-panel");
    panel.dataset.step = String(i + 1);
    panel.setAttribute("aria-label", label);
    panel.style.overscrollBehavior = "contain";
    panel.style.paddingBottom = "16px";
    return panel;
  });
  guidedScroll = el("div", "guided-scroll");
  Object.assign(guidedScroll.style, {
    flex: "1 1 auto", minHeight: "0", minWidth: "0", overflowY: "auto",
    overflowX: "hidden", overscrollBehavior: "contain",
    padding: "4px 2px 20px", scrollPaddingBottom: "20px",
    WebkitOverflowScrolling: "touch",
  });
  guidedScroll.append(...guidedPanels);
  guidedActions = el("div", "guided-actions");
  Object.assign(guidedActions.style, {
    position: "static", flex: "0 0 auto", display: "flex", gap: "12px",
    flexWrap: "wrap", paddingTop: "12px",
    borderTop: "1px solid rgb(255 255 255 / .14)",
  });
  shell.replaceChildren(head, guidedProgress, guidedScroll, guidedActions);
  // Keep the sr-only step announcer inside the screen (it lives in the
  // static shell; a live region in hidden home would never announce).
  guidedScreen.replaceChildren(shell);
  const announcer = $(live ? "live-step-live" : "guided-step-live") || guidedStepLive;
  if (announcer) guidedScreen.append(announcer);
  if (!guidedScreen.parentNode) {
    const main = document.querySelector("main");
    if (main) main.before(guidedScreen); else document.body.append(guidedScreen);
  }
  // Decline (step 4 real control) ends the run honestly at Done.
  guidedScreen.addEventListener("click", (event) => {
    if (event.target.closest?.(".decline-button")) {
      setTimeout(() => {
        if (state.guided.open && !state.binding?.proceedConsent) {
          setGuided({ terminal: true, resultId: state.lastResult?.id ?? null });
          guidedGo(6);
        }
      }, 0);
    }
  });
  guidedScreens[key] = { screen: guidedScreen, panels: guidedPanels,
    actions: guidedActions, progress: guidedProgress, scroll: guidedScroll };
  return guidedScreen;
}
function guidedAction(label, className, onClick) {
  const node = button(label, className, onClick);
  node.style.minHeight = "56px";
  node.style.touchAction = "manipulation";
  return node;
}
// --- Guided consent (step 2 is a real, visible gate) ------------------------
// Choosing a peer (step 1) never runs a check. It only arms pendingCheck
// and shows step 2; the check runs solely from the explicit confirm there.
// That holds for synthetic samples, real sites, previously-allowed origins
// and redirect re-consent — no covering dialog, no skipped step.
function guidedRequestCheck(typed = urlInput.value.trim()) {
  if (!isLive()) typed = ""; // demo screen is the synthetic run only
  state.typedUrl = typed;
  if (!typed && isLive()) {
    checkStatus.textContent = "Paste an agent site URL first — nothing was contacted.";
    announce("Paste an agent site URL first. Nothing was contacted.");
    guidedGo(1); urlInput.focus();
    return false;
  }
  if (!typed) {
    setGuided({
      pendingCheck: { kind: "sample", sample: state.pickedSample },
      awaitingResult: false, consentError: null, terminal: false, resultId: null,
    });
    motionStage("consent", false);
    guidedGo(2);
    return true;
  }
  const classified = classifyTargetUrl(typed, { pageOrigin: location.origin });
  if (!classified.ok) {
    // Stay on Choose with the reason visible; nothing was contacted.
    checkStatus.textContent = `${classified.reason} Nothing was contacted.`;
    announce(`${classified.reason} Nothing was contacted.`);
    guidedGo(1);
    return false;
  }
  setGuided({
    pendingCheck: { kind: "url", typed, origin: classified.origin },
    awaitingResult: false, consentError: null, terminal: false, resultId: null,
  });
  motionStage("consent", false);
  guidedGo(2);
  return true;
}
/** Maya-alt / sample shortcuts: guided goes via step 2, page checks directly. */
function requestSampleCheck(sampleId) {
  pickSample(sampleId);
  if (state.guided.open) {
    setGuided({ terminal: false, resultId: null });
    guidedRequestCheck("");
    return;
  }
  explicitCheck = true;
  void checkSample();
}
/** Explicit step-2 confirm: the only guided path that starts a check. */
async function guidedConfirmConsent() {
  const pending = state.guided.pendingCheck;
  if (!pending || state.guided.awaitingResult) return;
  explicitCheck = true;
  resetProceed();
  // Consume any redirect marker: this confirm IS the fresh consent for
  // that origin, so the landing result may advance to Verdict. A further
  // redirect re-arms pendingCheck with a new redirectFrom in checkTyped.
  setGuided({
    awaitingResult: true, consentError: null,
    pendingCheck: pending.kind === "url"
      ? { kind: "url", typed: pending.typed, origin: pending.origin } : pending,
  });
  guidedGo(2); // re-render step 2 as "checking" — verdict step stays gated
  if (pending.kind === "sample") {
    state.pickedSample = pending.sample;
    urlInput.value = "";
    await checkSample();
  } else {
    recordCheckConsent(pending.origin, true);
    pendingConsent = null;
    await checkTyped(pending.typed, pending.origin);
  }
  // Success advanced to step 3 via guidedOnResult; redirect re-armed
  // pendingCheck on step 2; failure recorded consentError on step 2.
  if (state.guided.open && state.guided.awaitingResult) {
    setGuided({ awaitingResult: false });
    if (state.guided.step === 2) guidedGo(2);
  }
}
function guidedDeclineConsent() {
  const pending = state.guided.pendingCheck;
  if (pending?.kind === "url") {
    recordCheckConsent(pending.origin, false);
    logConsent("declined on guided consent step before fetch; 0 requests made");
  }
  resetProceed();
  setGuided({ pendingCheck: null, awaitingResult: false, consentError: null });
  setBusy(false, pending?.redirectFrom
    ? `Declined. Nothing was fetched from ${pending.origin} and the BLOCK verdict stands.`
    : "Declined — 0 requests made. Nothing was sent.");
  announce("Declined. 0 requests made. Nothing was sent.");
  // Cross-origin decline leaves the bound BLOCK verdict standing: show it
  // terminally. Any other decline returns to Choose.
  if (pending?.redirectFrom && state.lastResult
      && state.binding?.resultId === state.lastResult.id) {
    setGuided({ terminal: true, resultId: state.lastResult.id });
    guidedGo(3);
    return;
  }
  guidedGo(1);
}
/** A guided check that produced no result: stay on visible step 2. */
function guidedCheckFailed(message) {
  if (!state.guided.open) return;
  setGuided({ awaitingResult: false, consentError: message });
  guidedGo(2);
}
function guidedRenderActions(step) {
  const result = state.lastResult;
  const terminal = result && (result.verdict === "BLOCK" || result.displayState === "UNREADABLE");
  const pending = state.guided.pendingCheck;
  const checking = state.guided.awaitingResult === true;
  const actions = [];
  // No exit here: the screen header holds the single Back to home.
  if (step === 1) {
    const next = guidedAction("Continue to consent", null, () => checkButton.click());
    next.disabled = checkButton.disabled;
    actions.push(next);
  }
  if (step === 2) {
    const confirmLabel = checking ? "Checking…"
      : pending?.kind === "url" ? `Allow check of ${pending.origin}`
      : pending?.kind === "sample" ? "Confirm — run synthetic check"
      : "Confirm";
    const confirm = guidedAction(confirmLabel, null, () => { void guidedConfirmConsent(); });
    confirm.disabled = checking || !pending;
    confirm.setAttribute("aria-busy", String(checking));
    actions.push(confirm);
    const back = guidedAction(
      pending?.kind === "url" ? "Decline — contact nothing" : "Back to choose peer",
      "secondary", () => guidedDeclineConsent());
    back.disabled = checking;
    actions.push(back);
  }
  if (step === 3 && terminal && isLive()) actions.push(
    guidedAction("Check another real site", null, () => guidedRestart()));
  if (step === 3 && terminal && !isLive()) actions.push(
    guidedAction("Rehearse Maya’s synthetic enquiry instead", null,
      () => requestSampleCheck("good-peer")));
  if (step === 3 && !terminal) actions.push(
    guidedAction("Review approval", null, () => guidedGo(4)));
  if (step === 4) actions.push(
    guidedAction("Back to verdict", "secondary", () => guidedGo(3)));
  if (step === 5) actions.push(
    guidedAction("Done", null, () => { setGuided({ terminal: true, resultId: state.lastResult?.id ?? null }); guidedGo(6); }));
  if (step === 6) actions.push(
    guidedAction(isLive() ? "Check another real site" : "Restart guided run", null, () => guidedRestart()));
  guidedActions.replaceChildren(...actions);
}
function guidedSummaryRows(result) {
  const counts = countsFor(result);
  const box = el("div", "guided-summary-rows");
  const blocked = result.verdict === "BLOCK" || result.displayState === "UNREADABLE";
  const rows = nothingRequested(result) ? [
    ["No personal details requested", "Nothing to counter-offer — nothing sent"],
    ["0 withheld", "Withheld — never sent"],
    ["0 exact values as asked", "Nothing personal sent"],
  ] : [
    [`${counts.reduced} reduced answer${counts.reduced === 1 ? "" : "s"} offered`,
      blocked ? "Stopped — nothing sent" : "Counter-offer ready — not sent"],
    [`${counts.withheld} withheld`, "Withheld — never sent"],
    [`${counts.exact} exact value${counts.exact === 1 ? "" : "s"} as asked`, "Nothing personal sent"],
  ];
  for (const [main, sub] of rows) {
    const row = el("p", "guided-summary-row");
    row.append(el("strong", null, main), el("span", null, ` · ${sub}`));
    box.append(row);
  }
  const detailsButton = guidedAction("Review details", "secondary", () => {
    guidedDetailsOpen = !guidedDetailsOpen;
    guidedApplyDetails();
    detailsButton.textContent = guidedDetailsOpen ? "Hide details" : "Review details";
    detailsButton.setAttribute("aria-expanded", String(guidedDetailsOpen));
  });
  detailsButton.setAttribute("aria-expanded", "false");
  box.append(detailsButton);
  return box;
}
function guidedApplyDetails() {
  // Phone verdict default: 3 summary rows; evidence expands on demand.
  for (const node of verdictBox.querySelectorAll(".toggles, .persona, .findings, #offer-slip, #receipt, .verdict-jumps")) {
    node.hidden = !guidedDetailsOpen;
  }
}
function guidedOnResult(result) {
  updateNegotiationCard(result);
  enterVerdict();
  if (!state.guided.open) return;
  // Only a check the visitor confirmed on visible step 2 may advance the
  // demo screen to Verdict. An unrelated result (chat check_peer, a stale page
  // check) updates the card but never jumps past Consent; a redirect
  // re-consent armed before render likewise stays on step 2.
  if (!state.guided.awaitingResult || state.guided.pendingCheck?.redirectFrom) return;
  const terminal = result.verdict === "BLOCK" || result.displayState === "UNREADABLE";
  setGuided({
    terminal, resultId: result.id,
    pendingCheck: null, awaitingResult: false, consentError: null,
  });
  guidedDetailsOpen = false;
  guidedGo(3); // gate passes: this result is the bound one
}
function guidedGo(step) {
  if (!state.guided.open) return false;
  if (guidedStepAllowed(step) === null) return false; // gate unskippable, no force bypass
  guidedBuild();
  setGuided({ step });
  guidedPanels.forEach((panel, i) => { panel.hidden = i !== step - 1; });
  guidedProgress.querySelectorAll(".guided-progress-step").forEach((item, i) => {
    item.classList.toggle("is-current", i === step - 1);
    item.classList.toggle("is-complete", i < step - 1);
    if (i === step - 1) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  });
  // Phone progress is a one-row scroller: keep the current step in view.
  const currentPill = guidedProgress.children[step - 1];
  if (currentPill) guidedProgress.scrollLeft = Math.max(0, currentPill.offsetLeft - 16);
  const panel = guidedPanels[step - 1];
  const result = state.lastResult;
  if (step === 1 && isLive()) {
    panel.replaceChildren(el("h3", null, "Check a real site"),
      el("p", "note", "Live mode — a real peer site, checked for real. No data sent yet · "
        + "You approve every ask · Next step is Consent — nothing is contacted until you confirm there."));
    guidedMove(urlInput, panel);
    urlInput.setAttribute("aria-label", "Agent site URL to check live");
    guidedMove(peerUrlHelp, panel); guidedMove(checkButton, panel);
    checkButton.style.display = "none";
    guidedMove(checkStatus, panel);
  }
  if (step === 1 && !isLive()) {
    panel.replaceChildren(el("h3", null, "Choose peer"),
      el("p", "note", "No data sent yet · You approve every ask · "
        + "Next step is Consent — nothing is checked until you confirm there."));
    guidedMove(picker, panel);
    guidedMove(checkButton, panel);
    checkButton.style.display = "none"; // action bar "Continue to consent" is the one primary
    guidedMove(checkStatus, panel);
  }
  if (step === 2) {
    // Visible consent surface: exactly what will (and will not) happen,
    // confirmed by the action below before any check runs.
    const pending = state.guided.pendingCheck;
    const checking = state.guided.awaitingResult === true;
    panel.replaceChildren(el("h3", null, "Consent"));
    if (state.guided.consentError) {
      panel.append(el("p", "guided-terminal", state.guided.consentError),
        el("p", null, "Nothing was sent. Confirm to try again, or go back and choose another peer."));
    }
    if (!pending) {
      panel.append(el("p", null,
        "Choose a peer first — PeerCheck asks consent here before contacting anything."));
    } else if (pending.kind === "sample") {
      const sample = SAMPLES[pending.sample];
      panel.append(
        el("p", null, `Check ${sample?.label || pending.sample} — a labelled synthetic sample `
          + "bundled with this site."),
        el("p", null, "Confirming fetches only this site's own sample files (same origin) "
          + "and runs the deterministic checks. No external site is contacted and no "
          + "personal data is sent."),
        el("p", "note", "The verdict is next. Proceed/Decline is a separate later step — "
          + "confirming here releases nothing to any peer."));
    } else if (pending.redirectFrom) {
      panel.append(
        el("p", null, `${pending.redirectFrom} declares its network file on a different origin, `
          + `${pending.origin}. Nothing was fetched from that origin.`),
        el("p", null, `Allow PeerCheck to check ${pending.origin} instead? Same limits: `
          + "agent-manifest.json and network file only, a plain GET, no personal data, no cookies. "
          + "Redirects are refused: if that site redirects, no other origin is contacted and the check fails closed."),
        el("p", "note", "Declining leaves the BLOCK verdict standing. Nothing personal is sent either way."));
    } else {
      panel.append(
        el("p", null, `Allow PeerCheck to contact ${pending.origin}?`),
        el("p", null, "It fetches only that site's agent-manifest.json and network file "
          + "(a plain GET, no personal data, no cookies). Redirects are refused: if that "
          + "site redirects, no other origin is contacted and the check fails closed."),
        el("p", "note", "Declining means 0 requests made. The verdict is next; "
          + "Proceed/Decline is a separate later step."));
    }
    if (checking) {
      panel.append(el("p", "note",
        "Checking the peer you allowed — nothing personal sent. "
        + "The verdict appears when the check lands."));
      guidedMove(checkStatus, panel);
    }
  }
  if (step === 3) {
    panel.replaceChildren(el("h3", null, "Verdict"));
    if (result) panel.append(guidedSummaryRows(result));
    guidedMove(verdictBox, panel);
    const proceedBox = $("proceed-box");
    if (proceedBox) proceedBox.style.display = "none"; // Proceed/Decline only step 4
    if (result && (result.verdict === "BLOCK" || result.displayState === "UNREADABLE")) {
      const term = el("div", "guided-terminal");
      term.append(el("p", "approval-heading", "Stopped — nothing sent · no approval needed"),
        el("p", null, "Nothing was sent and no peer was released."));
      panel.append(term);
    }
    guidedApplyDetails();
  }
  if (step === 4) {
    panel.replaceChildren(el("h3", null, "Approve"),
      el("p", "note", nothingRequested(result)
        ? "No personal details were requested. Nothing is released until you Proceed."
        : "Counter-offer ready — not sent. Nothing is released until you Proceed."));
    const proceedBox = $("proceed-box");
    if (proceedBox) { proceedBox.style.display = ""; guidedMove(proceedBox, panel);
      // Proceed/Decline must not hide below nested scroll on Approve.
      requestAnimationFrame(() => proceedBox.scrollIntoView({ block: "start" })); }
  }
  if (step === 5) {
    panel.replaceChildren(el("h3", null, "Ask PeerCheck"),
      el("p", "note", "Chat is bound to the released peer (reset on Proceed, so stale answers cannot block it). Ask in the chat; the runtime shows its own contact-consent card before calling the peer. Allow that card promptly — after it, the peer gets a fresh time window."));
    guidedMove(assistantDialog, panel);
  }
  if (step === 6) {
    const counts = countsFor(result);
    // Done honesty from the crossing trace only: actual peer/partner reply
    // trace entries bound to this resultId (chained partner replies and a
    // verbatim-relay marker included), or a captured fresh kind=reply node.
    // The "No peer reply was received." bubble, model self-description and
    // stale nodes/entries from another result never count. A captured reply
    // still counts if its chat node was later removed or reattached.
    const capturedReply = crossingCapture?.peerReply === true
      && crossingCapture.resultId === result?.id;
    const peerReplyNode = crossingCapture?.resultId === result?.id
      ? freshCrossingNode('.ns-peer-reply[data-peer-reply-kind="reply"]') : null;
    const peerEvents = crossingCapture?.resultId === result?.id
      ? (crossingCapture.peerEvents || []) : [];
    // A fresh error from this ask is disclosed on Done even when a reply
    // also landed (partial run) — never a clean "received" over an error.
    const askError = crossingCapture?.resultId === result?.id
      ? freshCrossingNode(".ns-turn-error") : null;
    panel.replaceChildren(el("h3", null, "Done"));
    const summary = el("div", "guided-done-summary");
    summary.append(
      el("p", null, result ? `Verdict: ${verdictLabel(result)} — ${result.label}` : "No verdict."),
      el("p", null, nothingRequested(result)
        ? "No personal details were requested — nothing personal shared"
        : `${counts.reduced} reduced · ${counts.withheld} withheld · ${counts.exact} exact as asked`),
      el("p", null, doneReplyLine({ peerReply: capturedReply || !!peerReplyNode,
        events: peerEvents, resultId: result?.id ?? null,
        errorText: askError?.textContent || "" })),
      el("p", "note", counts.exact === 0 ? "No exact values as asked were sent." : "See the receipt for exactly what was shared."));
    panel.append(summary);
  }
  guidedRenderActions(step);
  updateNegotiationCard(result);
  motionStage(["choose", "consent", "verdict", "approve", "ask", "done"][step - 1],
    step >= 5 ? motionApproved() : false);
  if (guidedScroll) guidedScroll.scrollTop = 0; // head/progress/actions stay in flow
  // Announce + focus the step heading (screen readers + keyboard users
  // land on the new step, not on a removed control).
  const heading = $(isLive() ? "live-heading" : "guided-heading");
  const stepText = `${isLive() ? "Live mode" : "Guided run"} \u2014 step ${step} of 6: ${GUIDED_STEPS[step - 1]}`;
  if (heading) heading.textContent = stepText;
  const announcer = $(isLive() ? "live-step-live" : "guided-step-live"); if (announcer) announcer.textContent = stepText;
  const panelHeading = panel.querySelector("h3");
  if (panelHeading) { panelHeading.tabIndex = -1; panelHeading.focus({ preventScroll: true }); }
  return true;
}
/** Show the demo screen (route already #demo, or about to be). */
function guidedShow(mode = "sample") {
  const key = screenKeyForMode(mode);
  const switching = state.guided.open && guidedScreenKey !== key;
  if (switching) guidedRestoreAll(); // controls home before the other screen
  guidedBuild(key);
  if (!state.guided.open || switching) {
    if (!state.guided.open) guidedHomeScrollY = window.scrollY;
    setGuided({
      open: true, step: 1, mode, terminal: false, resultId: null,
      pendingCheck: null, awaitingResult: false, consentError: null,
    });
  }
  for (const [k, s] of Object.entries(guidedScreens)) s.screen.hidden = k !== key;
  guidedScreen.hidden = false;
  document.body.classList.toggle("demo-active", key === "demo");
  document.body.classList.toggle("live-active", key === "live");
  document.title = key === "live" ? "Live \u2014 PeerCheck real-site check" : "Demo \u2014 PeerCheck guided run";
  $("nav-demo")?.toggleAttribute("aria-current", key === "demo");
  if (key === "demo") $("nav-demo")?.setAttribute("aria-current", "page");
  $("nav-live")?.toggleAttribute("aria-current", key === "live");
  if (key === "live") $("nav-live")?.setAttribute("aria-current", "page");
  checkStatus.textContent = ""; // no stale home-check message on Choose
  guidedGo(1); // always Choose first \u2014 Consent is step 2, never skipped
  if (mode === "real-site") { urlInput.focus(); urlInput.select(); }
  else picker.querySelector("input:checked")?.focus({ preventScroll: true });
}
/**
 * Navigate to the demo screen: remember where focus returns to, show the
 * screen, and push #demo so browser Back leaves the demo and Forward
 * returns to it. Setting the hash fires hashchange, but the router sees
 * the demo already open and does not reset the run.
 */
function guidedOpen(mode = "sample") {
  guidedReturnFocus = document.activeElement;
  guidedShow(mode);
  const hash = screenKeyForMode(mode) === "live" ? LIVE_HASH : DEMO_HASH;
  if (location.hash !== hash) location.hash = hash;
}
/**
 * Leave the demo screen: every relocated control returns home first
 * (state, result, share toggles and chat all preserved), home unhides,
 * then focus/scroll land where the visitor came from \u2014 or on the home
 * section they navigated to (How it works / Receipts). Pushes the home
 * hash unless the router is already handling that navigation.
 */
function guidedClose({ route = "", pushRoute = true } = {}) {
  if (!state.guided.open && !document.body.classList.contains("demo-active") && !document.body.classList.contains("live-active")) return;
  guidedRestoreAll();
  if (guidedStepLive) guidedStepLive.textContent = "";
  const liveAnnouncer = $("live-step-live"); if (liveAnnouncer) liveAnnouncer.textContent = "";
  setGuided({ open: false, pendingCheck: null, awaitingResult: false, consentError: null });
  for (const s of Object.values(guidedScreens)) s.screen.hidden = true;
  if (guidedScreen) guidedScreen.hidden = true;
  document.body.classList.remove("demo-active");
  document.body.classList.remove("live-active");
  document.title = HOME_TITLE;
  $("nav-demo")?.removeAttribute("aria-current");
  $("nav-live")?.removeAttribute("aria-current");
  updateNegotiationCard();
  if (pushRoute && location.hash !== route) location.hash = route;
  const target = route && route !== "#" && route !== "#top"
    ? document.getElementById(route.slice(1)) : null;
  if (target) {
    // Screen change, not an in-page glide: land on the section at once
    // (smooth-scrolling the whole home page takes seconds).
    target.scrollIntoView({ behavior: "instant", block: "start" });
  } else {
    window.scrollTo(0, guidedHomeScrollY);
    const back = guidedReturnFocus?.isConnected && guidedReturnFocus !== document.body
      ? guidedReturnFocus : $("hero-guided-run");
    back?.focus?.({ preventScroll: true });
  }
  guidedReturnFocus = null;
}
function guidedRestart() {
  resetProceed();
  setGuided({
    terminal: false, resultId: null,
    pendingCheck: null, awaitingResult: false, consentError: null,
  });
  guidedGo(1);
}
/**
 * Hash router: #demo shows the demo screen (deep link, Demo nav, browser
 * Forward); a home route leaves it (Back to home, Esc, browser Back, How
 * it works / Receipts nav). Any other hash is an in-demo anchor (verdict
 * jump links, #assistant) and never exits the run. When the demo is not
 * open the router does nothing \u2014 native anchor scrolling owns home.
 */
function routeFromHash() {
  if (location.hash === DEMO_HASH) {
    if (!state.guided.open || guidedScreenKey !== "demo") guidedShow("sample");
    return;
  }
  if (location.hash === LIVE_HASH) {
    if (!state.guided.open || guidedScreenKey !== "live") guidedShow("real-site");
    return;
  }
  if (HOME_ROUTES.has(location.hash)) {
    if (state.guided.open) guidedClose({ route: location.hash === "#network" ? "#negotiation-card" : location.hash, pushRoute: false });
    if (location.hash === "#how") openModal($("how"));
    if (location.hash === "#network") openModal($("agent-details"));
    if (location.hash === "#assistant") openModal(assistantDialog);
  }
}
window.addEventListener("hashchange", routeFromHash);
// Esc leaves the demo screen \u2014 unless a gate dialog (proceed / consent /
// partner) is open on top of it, in which case Esc closes that dialog
// only (its own cancel handler) and the run stays put.
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || !state.guided.open) return;
  if (document.querySelector("dialog[open]")) return;
  guidedClose();
});
// Hero CTAs (delegated: markup may land before or after this module).
// "Check a real site" is an anchor to #demo; preventDefault keeps the
// real-site mode + focus handling in guidedOpen instead of the router's
// plain sample open. Demo nav is a plain #demo anchor: the router opens
// the screen, and we only remember the return-focus target.
document.addEventListener("click", (event) => {
  if (event.target.closest?.("#guided-start, [data-guided-start]")) guidedOpen("sample");
  else if (event.target.closest?.("#guided-real-site, [data-guided-real-site]")) {
    event.preventDefault();
    guidedOpen("real-site");
  } else if (event.target.closest?.("[data-demo-nav], [data-live-nav]")) {
    guidedReturnFocus = event.target.closest("[data-demo-nav], [data-live-nav]");
  }
});
// Consent gate drives step 2. Guided consent is confirmed on visible
// step 2 itself, so if the page consent dialog ever opens while guided
// (legacy path), convert it: close the covering dialog and arm step 2
// with the same pending origin. The verdict step opens only from
// guidedOnResult for a step-2-confirmed check.
new MutationObserver(() => {
  if (!state.guided.open || !consentDialog.open) return;
  const pending = pendingConsent;
  pendingConsent = null;
  closeModal(consentDialog, true); // same lifecycle, no covering dialog
  if (pending) {
    setGuided({
      pendingCheck: { kind: "url", typed: pending.typed, origin: pending.origin, redirectFrom: pending.redirectFrom },
      awaitingResult: false, consentError: null,
    });
  }
  motionStage("consent", false);
  guidedGo(2);
  // Modal close restores focus to its opener; guided heading wins after it.
  window.setTimeout(() => $(isLive() ? "live-heading" : "guided-heading")?.focus({ preventScroll: true }), 0);
}).observe(consentDialog, { attributes: true, attributeFilter: ["open"] });
$("consent-allow").addEventListener("click", () => {
  if (state.guided.open) guidedGo(2);
});
// Single settings entry: nav button opens runtime settings; its own
// summary toggle is hidden in styles.css so there is one entry point.
$("nav-ai-settings")?.addEventListener("click", () => {
  // Settings live in the assistant (utility modal on home, Ask step 5 in
  // the demo). From any other demo step, leave the demo first so the
  // panel is reachable; controls/state restore as Back to home does.
  if (state.guided.open && !assistantDialog?.closest("#demo-screen, #live-screen")) guidedClose();
  const details = document.querySelector("#agent-app .ns-settings");
  if (details) details.open = true;
  const assistant = assistantDialog;
  if (assistant?.tagName === "DIALOG" && !assistant.closest("#demo-screen, #live-screen")) openModal(assistant);
  else assistant?.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block: "start" });
  setTimeout(() => document.querySelector("#agent-app .ns-settings-body select, #agent-app .ns-settings-body input")?.focus(), 350);
});
// Contact consent approval / real peer reply are the only crossing gates,
// and only as FRESH nodes bound to the proceed result id + checked origin.
// Stale nodes from a prior turn were baselined in armCrossing().
new MutationObserver(() => {
  if (!crossingCapture) return;
  const allowed = freshCrossingNode(".ns-consent-done", "Allowed");
  const replied = freshCrossingNode('.ns-peer-reply[data-peer-reply-kind="reply"]');
  if (!allowed && !replied) return;
  if (!crossingAllowed({ capture: crossingCapture, binding: state.binding, result: state.lastResult, freshEvent: true })) return;
  const kind = replied ? "peer-reply" : "contact-consent";
  if (!crossingCapture.crossed || replied) {
    document.dispatchEvent(new CustomEvent("peercheck:packet-crossing", {
      detail: { resultId: crossingCapture.resultId, origin: crossingCapture.origin, kind },
    }));
  }
  crossingCapture.crossed = true;
  if (replied) crossingCapture.peerReply = true;
  motionStage(replied ? "done" : "ask", true);
}).observe($("agent-app"), { childList: true, subtree: true,
  attributes: true, attributeFilter: ["class", "data-peer-reply-kind"] });
// Land mid-rehearsal: auto-run the picked LABELLED SYNTHETIC sample
// (same-origin bundled files, 0 external requests, no consent needed,
// nothing sent) so the hero card shows that real checked counter-offer
// — Maya 7/5/2/0 from resultCounts, never hard-coded. Real sites still
// require explicit consent; guided run re-checks from its consent step.
updateNegotiationCard();
// Deep link: #demo loads straight onto the demo screen (Choose first).
// The landing auto-check below still runs for the home hero card; its
// result cannot advance the demo past Consent (guidedOnResult requires
// a step-2-confirmed check), and Continue re-enables when it lands.
routeFromHash();
// Home hero auto-check only on home: in Demo/Live it would pollute the
// binding + consent log with synthetic Maya state.
if (!state.guided.open) void checkSample();
