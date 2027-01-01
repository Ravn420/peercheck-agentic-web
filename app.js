// Consent-rehearsal front door.
//
// Task-first flow: pick a peer -> see what it asks for -> toggle
// share/withhold (receipt updates live) -> explicit proceed consent releases
// an ALLOW / ALLOW-LESS peer to the pilot via the gated link slot. BLOCK
// peers are never supplied. Peer text is rendered with textContent only;
// there is no innerHTML anywhere in this file.

import { SAMPLES, fieldLabel, buildOffer, countsLine } from "./checker.js";
import { MAYA_SYNTHETIC_VALUES } from "./peercheck-negotiate.js";
import { runSampleCheck, runUrlCheck } from "./check-runner.js";
import { classifyTargetUrl } from "./peer-fetch.js";
import {
  state, recordResult, recordCheckConsent, consentFor,
  recordProceedConsent, clearProceedConsent, clearStoredPeerLink,
} from "./state.js";

const PARTNER_ORIGIN = "https://peercheck-rental-partner.pages.dev";

// Per-verdict presentation: shape + word + checkpoint, never colour alone.
const VERDICT_META = {
  ALLOW: { icon: "●", checkpoint: "COARSE ONLY", eyebrow: "◐ NOT YES. NOT NO. LESS.", ringSub: "WITHHELD — NEVER SENT" },
  "ALLOW-LESS": { icon: "◐", checkpoint: "COUNTER-OFFER", eyebrow: "◐ NOT YES. NOT NO. LESS.", ringSub: "WITHHELD — NEVER SENT" },
  BLOCK: { icon: "⬣", checkpoint: "SEALED", eyebrow: "⬣ NO DATA SENT · RUNTIME NEVER LOADED", ringSub: "SEALED · NO DATA SENT" },
};
const SAMPLE_ICONS = { "good-peer": "◐", "broken-peer": "⬣", "hostile-peer": "⬣" };

const consentLog = []; // requests this page made, in plain English
const logConsent = (entry) => consentLog.push(entry);

const $ = (id) => document.getElementById(id);
const picker = $("sample-picker"), urlInput = $("peer-url"), verdictBox = $("verdict");
const verdictSummary = $("verdict-summary");
const checkButton = $("check-button"), checkStatus = $("check-status");
const traceList = $("trace-list"), traceStatus = $("trace-status");
const consentDialog = $("consent-dialog"), consentText = $("consent-text");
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
/** Empty mount point appended to the verdict box; sub-renders fill it by id. */
const mount = (id) => {
  const box = el("div", null);
  box.id = id;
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
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const scrollTo = (node, block = "start") => {
  node?.scrollIntoView({ behavior: reducedMotion.matches ? "auto" : "smooth", block });
};
const labelList = (fields) => fields.map(fieldLabel).join(", ");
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
const resetProceed = () => { clearProceedConsent(); clearStoredPeerLink(); };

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
    if (!suppressAutoCheck) { explicitCheck = true; void checkSample(); } // same-origin synthetic: no consent needed
  });
  const text = el("span", "sample-text");
  text.append(el("strong", null, sample.label), el("span", "sample-blurb", sample.blurb));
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

/** Current share/withhold lists after the visitor's toggles. */
function currentShareLists(result) {
  const share = [], withheld = [];
  for (const field of result.share) {
    if (state.shareChoices[field] === false) withheld.push({ field, counter: null, byVisitor: true });
    else share.push(field);
  }
  for (const entry of result.withheld) withheld.push(entry);
  return { share, withheld };
}

// --- Verdict rendering ----------------------------------------------------------
/**
 * Hero shared by verdict and UNREADABLE states. The one-sentence summary goes
 * to the dedicated aria-live region (not the whole subtree, which screen
 * readers would dump or skip); returns the focusable heading.
 */
function renderHero({ verdict, eyebrow, checkpoint, label, summary, extra }) {
  verdictBox.replaceChildren();
  verdictBox.dataset.verdict = verdict;
  verdictSummary.textContent = summary;
  const hero = el("div", `verdict-hero verdict-${verdict.toLowerCase()}`);
  hero.append(el("p", "eyebrow", eyebrow));
  const heading = el("h3", "verdict-title");
  heading.tabIndex = -1;
  heading.append(
    el("span", "verdict-word", `${VERDICT_META[verdict]?.icon ?? "◇"} ${verdict}`),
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
  const counts = result.verdict === "ALLOW-LESS" ? countsLine(result) : null;
  const heading = renderHero({
    verdict: result.verdict,
    eyebrow: meta.eyebrow,
    checkpoint: meta.checkpoint,
    label: result.label,
    summary: `${result.verdict}. ${counts ? counts + ". " : ""}Details below.`,
    extra: (hero) => {
      if (counts) hero.append(el("p", "counts-line", counts));
      if (result.synthetic) hero.append(el("p", "synthetic-label", "Synthetic sample — nothing outside this site contacted yet"));
      hero.append(el("p", "verdict-explanation", result.explanation));
      const ring = decorative("div", "airlock-ring");
      const ringCore = el("div", "airlock-ring-core");
      ringCore.append(
        el("span", "ring-symbol", meta.icon),
        el("span", "ring-label", result.verdict),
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
        chips.append(el("span", "vented-note", "vented"));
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
        shareRow.append(el("span", null, "◐ Reduced answers offered:"));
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
      state.shareChoices[field] = box.checked;
      resetProceed(); // share list changed: proceed must be re-consented
      const lists = currentShareLists(result); // computed once, shared by all three re-renders
      renderReceipt(result, lists);
      renderOfferSlip(result, lists);
      renderProceed(result, lists);
      pulse($("receipt")); pulse($("offer-slip"));
      announce(`Sharing ${lists.share.length} reduced answer${lists.share.length === 1 ? "" : "s"}; ` +
        `${lists.withheld.length} withheld \u2014 never sent. Receipt and offer slip updated. ` +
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

function renderReceipt(result, lists = currentShareLists(result)) {
  const receiptBox = $("receipt");
  if (!receiptBox) return;
  const { share, withheld } = lists;
  const reducedCount = withheld.filter((entry) => entry.counter && share.includes(entry.counter)).length;
  const exactSentCount = result.verdict === "BLOCK" ? 0 : result.asks.filter((field) => share.includes(field)).length;
  const receiptHead = el("div", "receipt-head");
  receiptHead.append(el("h4", null, "Final sharing receipt"),
    el("span", "receipt-stamp", result.verdict === "BLOCK" ? "⬣ NO DATA SENT ✓" : "◐ WITHHELD ✓"));
  const rows = [
    ["Peer", result.peerUrl || result.label],
    ["Verdict", result.displayState || result.verdict],
    ["Requested fields", result.asks.length ? labelList(result.asks) : "nothing personal found in its published files"],
    ["You would share", result.verdict === "BLOCK" ? "nothing — blocked" : shareListText(share)],
    ["Withheld", withheld.length
      ? withheld.map((w) => w.counter
          ? `${fieldLabel(w.field)} (counter-offer: ${fieldLabel(w.counter)})`
          : `${fieldLabel(w.field)}${w.byVisitor ? " (your toggle)" : ""}`).join("; ")
      : "nothing"],
    ["Blocked outright", result.blocked.length ? labelList(result.blocked) : "nothing"],
    ["Reduced vs exact", `${reducedCount} reduced answer${reducedCount === 1 ? "" : "s"}; ${exactSentCount} exact value${exactSentCount === 1 ? "" : "s"} as asked sent`],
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
      button("Rehearse Maya’s synthetic enquiry instead", "secondary maya-alt", () => { pickSample("good-peer"); explicitCheck = true; void checkSample(); }));
    return;
  }
  if (state.binding?.proceedConsent && state.binding.resultId === result.id) {
    const { share } = lists || currentShareLists(result);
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
    button("Proceed — with reduced answers only…", "proceed-button", () => {
      const { share, withheld } = lists || currentShareLists(result);
      proceedText.textContent =
        `Release ${result.label} to the pilot agent for one short, read-only question? ` +
        `Share list: ${shareListText(share)}. ` +
        `Withheld: ${withheld.length ? labelList(withheld.map((w) => w.field)) : "nothing"}. ` +
        `Checked files fingerprint: ${result.fingerprint}. Files could change between check and call; ` +
        "the pilot sends no exact fields, keys or payment details, and the peer's reply is treated as untrusted data.";
      proceedDialog.showModal();
    }),
    button("Decline — send nothing", "secondary decline-button", () => {
      resetProceed();
      renderProceed(result);
      setBusy(false, "Declined. The peer has not been released to the pilot; no data was sent.");
    }),
  );
  proceedBox.append(bar, el("p", "approval-note",
    "Proceed releases this peer to the pilot for one bounded, read-only exchange (you will be asked to confirm). Decline sends nothing."));
}

// --- Running checks ---------------------------------------------------------------
const withWatchdog = (promise, ms = 25000) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error(`timed out after ${Math.round(ms / 1000)} seconds`)), ms)),
]);

async function checkSample({ focusHeading = false } = {}) {
  updateTrace(0, "Discovering synthetic peer");
  setBusy(true, "Fetching the bundled sample from this site and running deterministic checks…");
  try {
    updateTrace(1, "Inspecting published capabilities");
    const run = await withWatchdog(runSampleCheck(state.pickedSample));
    if (!run.ok) { showMessage(`Sample check could not run: ${run.reason}`); updateTrace(-1, "Could not complete — nothing sent"); setBusy(false, ""); return; }
    updateTrace(2, "Analyzing the request");
    logConsent(`synthetic sample rehearsed same-origin (${state.pickedSample}); 0 external requests`);
    recordResult(run.result, { peerUrl: run.peerUrl, sample: state.pickedSample, origin: run.result.origin, checkConsent: "sample" });
    clearStoredPeerLink();
    render(run.result, { focusHeading });
    setBusy(false, `Checked ${run.result.label}: ${run.result.verdict}. Nothing outside this site was contacted.`);
  } catch (error) {
    showMessage(`Sample check failed unexpectedly: ${error.message}. No verdict was produced, so nothing can be supplied to the pilot.`);
    updateTrace(-1, "Could not complete — nothing sent");
    setBusy(false, "");
  }
}

async function checkTyped(typed, origin) {
  updateTrace(0, "Discovering peer origin");
  setBusy(true, `Contacting ${origin} for its agent-manifest.json and network file only…`);
  try {
    updateTrace(1, "Inspecting published capabilities");
    const run = await withWatchdog(runUrlCheck(typed, {
      pageOrigin: location.origin,
      consent: { origin, allowed: true },
    }));
    if (!run.ok) { showMessage(`Check could not run: ${run.reason}. Nothing was contacted.`); updateTrace(-1, "Could not complete — nothing sent"); setBusy(false, ""); return; }
    updateTrace(2, "Analyzing the request");
    logConsent(`consented GET of agent files from ${run.origin}`);
    recordResult(run.result, { peerUrl: run.peerUrl, origin: run.origin, checkConsent: "allowed" });
    clearStoredPeerLink();
    render(run.result);
    if (run.needsReconsent) {
      // Redirect / cross-origin network file: content was discarded. Offer
      // fresh consent for the new origin; declining leaves the BLOCK verdict.
      pendingConsent = { typed: run.needsReconsent.url, origin: run.needsReconsent.origin, redirectFrom: origin };
      consentText.textContent =
        `${origin} redirected the check to a different origin, ${run.needsReconsent.origin}. ` +
        "The redirected content was discarded unread. Allow PeerCheck to check that new origin instead " +
        "(same limits: agent-manifest.json and network file only, no personal data)?";
      setBusy(false, `Redirected to ${run.needsReconsent.origin}; content discarded pending your consent.`);
      consentDialog.showModal();
      return;
    }
    setBusy(false, `Checked ${origin}: ${run.result.verdict}. Origins contacted: ${run.result.originsContacted.join(", ")}.`);
  } catch (error) {
    showMessage(`Check failed unexpectedly: ${error.message}. No verdict was produced, so nothing can be supplied to the pilot.`);
    updateTrace(-1, "Could not complete — nothing sent");
    setBusy(false, "");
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
  const typed = urlInput.value.trim();
  state.typedUrl = typed;
  if (!typed) { void checkSample(); return; }
  const classified = classifyTargetUrl(typed, { pageOrigin: location.origin });
  if (!classified.ok) { showMessage(classified.reason); setBusy(false, "Nothing was contacted."); return; }
  if (consentFor(classified.origin) === "allowed") { void checkTyped(typed, classified.origin); return; }
  pendingConsent = { typed, origin: classified.origin };
  consentText.textContent =
    `PeerCheck would contact ${classified.origin} and fetch only its agent-manifest.json and network file ` +
    "(a plain GET, no personal data, no cookies). Note: if that site redirects, the one request could reach " +
    "another origin before PeerCheck can stop it; PeerCheck discards redirected content and asks you again " +
    "before using it. Declining means 0 requests made.";
  consentDialog.showModal();
});

// --- Dialogs: consent, proceed, partner -------------------------------------------
/** Close a dialog and hand back (and clear) its pending state. */
const takePending = (dialog, get, clear) => {
  const pending = get();
  clear();
  dialog.close();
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
    ? `Declined. The redirected content from ${pending.origin} stays discarded and the BLOCK verdict stands.`
    : "Declined. 0 requests made.");
  setBusy(false, "Declined — 0 requests made.");
});
consentDialog.addEventListener("cancel", () => { pendingConsent = null; });
for (const [dialog, onDismiss] of [
  [proceedDialog, () => setBusy(false, "Not proceeding. The peer has not been released to the pilot.")],
  [$("partner-dialog"), () => { pendingPartnerUrl = null; setBusy(false, "Partner handoff declined. Nothing was sent."); }],
]) {
  dialog.addEventListener("cancel", onDismiss);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) { dialog.close(); onDismiss(); } // backdrop click = decline
  });
}
consentDialog.addEventListener("click", (event) => {
  if (event.target === consentDialog) $("consent-decline").click();
});

$("proceed-allow").addEventListener("click", () => {
  proceedDialog.close();
  const result = state.lastResult;
  if (result && recordProceedConsent(result.id, true)) {
    clearStoredPeerLink(); // force the runtime through supplyPeer + its consent card
    renderProceed(result);
    updateTrace(5, "Reduced share released after approval");
    setBusy(false, "Proceed consent recorded for this result. Ask the guide in chat to call the peer once.");
  }
});
$("proceed-decline").addEventListener("click", () => {
  proceedDialog.close();
  resetProceed();
  if (state.lastResult) renderProceed(state.lastResult);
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
      hero.append(button("Rehearse the synthetic Maya enquiry instead", null, () => {
        pickSample("good-peer");
        explicitCheck = true;
        void checkSample();
      }));
    },
  });
  renderJumpLinks([["Receipt", "#receipt"]]);
  mount("proceed-box");
  const terminalBox = $("proceed-box");
  if (terminalBox) terminalBox.append(
    el("p", "approval-heading", "No approval needed — nothing sent"),
    el("p", "approval-note", "This peer could not be read, so there is nothing to approve and no Proceed is offered. Nothing was sent."),
    button("Rehearse Maya’s synthetic enquiry instead", "maya-alt", () => { pickSample("good-peer"); explicitCheck = true; void checkSample(); }));
  mount("receipt");
  renderReceipt(result);
  verdictBox.hidden = false;
  animateIn(verdictBox.querySelector(".verdict-hero"));
  scrollApprovalIntoView();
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
        "Receipt stands: 0 exact values as asked sent, and the enquiry simply does not proceed. " +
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
  const { share } = lists || currentShareLists(result);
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
    `This opens ${PARTNER_ORIGIN} in a new tab. Exactly these 5 synthetic reduced values travel in the ` +
    `URL fragment (never sent to a server, stripped from history on arrival): ` +
    offer.offers.map((o) => `${o.offered_label}: ${o.value || "(label only)"}`).join("; ") +
    `. Withheld fields are named in the slip but carry no values. The handoff is unauthenticated and ` +
    `synthetic; opening the tab discloses your IP/browser to that origin, as any link does.`;
  $("partner-dialog").showModal();
}

// --- Judge tour (3 stops, real controls) + land mid-rehearsal -------------------------
$("demo-button").addEventListener("click", () => {
  markTourStep(1);
  pickSample("good-peer");
  updateTrace(0, "Starting 60-second Maya demo");
  void checkSample({ focusHeading: true }).then(() => scrollTo(verdictBox));
});
$("tour-1").addEventListener("click", () => {
  markTourStep(1);
  pickSample("good-peer");
  void checkSample({ focusHeading: true }).then(() => scrollTo(verdictBox));
});
$("tour-2").addEventListener("click", async () => {
  markTourStep(2);
  if (state.lastResult?.sample !== "good-peer") {
    pickSample("good-peer");
    await checkSample();
  }
  scrollTo($("persona"));
  const heading = $("persona")?.querySelector("h4");
  if (heading) { heading.tabIndex = -1; heading.focus(); }
});
$("tour-3").addEventListener("click", () => {
  markTourStep(3);
  scrollTo(urlInput, "center");
  urlInput.focus();
  urlInput.select();
  setBusy(false, "Paste an agent site URL, then press \u201cRehearse before sharing\u201d. Consent is asked before any contact.");
});
// Approval box is in-flow (see renderProceed): no fixed bar to hide.

// Land mid-rehearsal: Maya sample is same-origin synthetic; label stays visible.
// No focus steal on load — focus moves only on explicit tour/check actions.
void checkSample();
