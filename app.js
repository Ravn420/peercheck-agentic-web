// Consent-rehearsal front door.
//
// Task-first flow: pick a peer -> see what it asks for -> toggle
// share/withhold (receipt updates live) -> explicit proceed consent releases
// an ALLOW / ALLOW-LESS peer to the pilot via the gated link slot. BLOCK
// peers are never supplied. Peer text is rendered with textContent only;
// there is no innerHTML anywhere in this file.

import { SAMPLES, fieldLabel, buildOffer, countsLine } from "./checker.js";
import { MAYA_SYNTHETIC_VALUES } from "./peercheck-negotiate.js";

const PARTNER_ORIGIN = "https://peercheck-rental-partner.pages.dev";
const consentLog = []; // requests this page made, in plain English
function logConsent(entry) { consentLog.push(entry); }
import { runSampleCheck, runUrlCheck } from "./check-runner.js";
import { classifyTargetUrl } from "./peer-fetch.js";
import {
  state, recordResult, recordCheckConsent, consentFor,
  recordProceedConsent, clearProceedConsent, clearStoredPeerLink,
} from "./state.js";

const $ = (id) => document.getElementById(id);
const picker = $("sample-picker"), urlInput = $("peer-url"), verdictBox = $("verdict");
const checkButton = $("check-button"), checkStatus = $("check-status");
const consentDialog = $("consent-dialog"), consentText = $("consent-text");
const proceedDialog = $("proceed-dialog"), proceedText = $("proceed-text");
let pendingConsent = null; // {typed, origin, baseUrl, redirectFrom?}

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

for (const [id, sample] of Object.entries(SAMPLES)) {
  const label = el("label", "sample");
  const radio = document.createElement("input");
  radio.type = "radio"; radio.name = "sample"; radio.value = id;
  radio.checked = id === state.pickedSample;
  radio.addEventListener("change", () => { state.pickedSample = id; });
  const shapes = { "good-peer": "◐", "broken-peer": "⬣", "hostile-peer": "⬣" };
  const icon = el("span", `sample-icon sample-icon-${id}`, shapes[id] || "●");
  icon.setAttribute("aria-hidden", "true");
  const text = el("span", "sample-text");
  text.append(el("strong", null, sample.label), el("span", "sample-blurb", sample.blurb));
  const chevron = el("span", "sample-chevron", "›");
  chevron.setAttribute("aria-hidden", "true");
  label.append(radio, icon, text, chevron);
  picker.append(label);
}

function setBusy(busy, message) {
  checkButton.disabled = busy;
  checkStatus.textContent = message || "";
}

function showMessage(message) {
  verdictBox.replaceChildren(el("p", "airlock-message", message));
  verdictBox.hidden = false;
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

function render(result) {
  if (result.displayState === "UNREADABLE") { renderUnreadable(result); return; }
  verdictBox.replaceChildren();
  verdictBox.dataset.verdict = result.verdict;
  const icons = { ALLOW: "●", "ALLOW-LESS": "◐", BLOCK: "⬣" };
  const hero = el("div", `verdict-hero verdict-${result.verdict.toLowerCase()}`);
  hero.append(el("p", "eyebrow", result.verdict === "BLOCK" ? "⬣ NO DATA SENT · RUNTIME NEVER LOADED" : "◐ NOT YES. NOT NO. LESS."));
  const heading = el("h3", "verdict-title");
  heading.append(
    el("span", "verdict-word", `${icons[result.verdict]} ${result.verdict}`),
    el("span", "verdict-checkpoint", result.verdict === "ALLOW-LESS" ? "COUNTER-OFFER" : result.verdict === "BLOCK" ? "SEALED" : "COARSE ONLY"),
  );
  hero.append(heading);
  hero.append(el("p", "verdict-peer", result.label));
  if (result.verdict === "ALLOW-LESS") hero.append(el("p", "counts-line", countsLine(result)));
  if (result.synthetic) hero.append(el("p", "synthetic-label", "Synthetic sample — nothing outside this site contacted yet"));
  hero.append(el("p", "verdict-explanation", result.explanation));
  const ring = el("div", "airlock-ring");
  ring.setAttribute("aria-hidden", "true");
  const ringCore = el("div", "airlock-ring-core");
  ringCore.append(
    el("span", "ring-symbol", icons[result.verdict]),
    el("span", "ring-label", result.verdict),
    el("span", "ring-sub", result.verdict === "BLOCK" ? "SEALED · NO DATA SENT" : "WITHHELD — NEVER SENT"),
  );
  ring.append(ringCore);
  hero.append(ring);
  const vented = [...result.withheld.filter((w) => !w.counter).map((w) => w.field), ...result.blocked];
  if (vented.length) {
    const chips = el("p", "vented-chips");
    for (const field of vented) chips.append(el("span", "vented-chip", `× ${fieldLabel(field)}`));
    chips.append(el("span", "vented-note", "vented"));
    hero.append(chips);
    hero.append(el("p", "sealed-heading",
      `WITHHELD — NEVER SENT (THIS REHEARSAL)`));
    for (const field of vented) {
      const token = el("div", "sealed-token");
      const tokenText = el("span", "sealed-token-text");
      tokenText.append(el("strong", null, fieldLabel(field)),
        el("span", null, result.blocked.includes(field) ? "Never-share · no counter-offer" : (result.withheld.find((w) => w.field === field)?.reason || "Withheld — never sent")));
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
    for (const field of result.share.filter((f) => !result.withheld.some((w) => w.counter === f))) {
      shareRow.append(el("span", "share-chip", `✓ ${fieldLabel(field)}`));
    }
    hero.append(shareRow);
  }
  const srSummary = el("p", "sr-only",
    `${result.verdict}. ${result.verdict === "ALLOW-LESS" ? countsLine(result) + ". " : ""}Details below.`);
  hero.prepend(srSummary);
  heading.tabIndex = -1;
  verdictBox.append(hero);

  // --- negotiation toggles: the demo beat -----------------------------------
  if (result.verdict !== "BLOCK" && result.share.length) {
    const toggleBox = el("fieldset", "toggles");
    toggleBox.append(el("legend", null, "3. Choose what to share — the receipt updates as you toggle"));
    for (const field of result.share) {
      const withheldEntry = result.withheld.find((w) => w.counter === field);
      const label = el("label", "toggle");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = state.shareChoices[field] !== false;
      box.addEventListener("change", () => {
        state.shareChoices[field] = box.checked;
        clearProceedConsent(); // share list changed: proceed must be re-consented
        clearStoredPeerLink();
        renderReceipt(result);
        renderOfferSlip(result);
        renderProceed(result);
      });
      const text = el("span", null, withheldEntry
        ? `Share ${fieldLabel(field)} instead of ${fieldLabel(withheldEntry.field)} (exact value withheld)`
        : `Share ${fieldLabel(field)}`);
      label.append(box, text);
      toggleBox.append(label);
    }
    verdictBox.append(toggleBox);
  }
  if (result.blocked.length) {
    verdictBox.append(el("p", "blocked-note",
      `Never share: ${result.blocked.map(fieldLabel).join(", ")}. These have no safe counter-offer in an agent exchange.`));
  }

  if (result.sample === "good-peer" && result.verdict === "ALLOW-LESS") {
    verdictBox.append(renderPersona(result));
  }
  const offerBox = el("div", null);
  offerBox.id = "offer-slip";
  verdictBox.append(offerBox);
  renderOfferSlip(result);

  const receiptBox = el("div", null);
  receiptBox.id = "receipt";
  verdictBox.append(receiptBox);
  renderReceipt(result);

  // --- findings ---------------------------------------------------------------
  const details = el("details", "findings");
  const fails = result.findings.filter((f) => f.status === "fail").length;
  const warns = result.findings.filter((f) => f.status === "warn").length;
  details.append(el("summary", null,
    `Deterministic findings (${result.findings.length} checks, ${fails} failed, ${warns} warnings)`));
  const list = el("ul", null);
  for (const findingItem of result.findings) {
    const item = el("li", `finding-${findingItem.status}`);
    const statusWord = { pass: "Pass", warn: "Warning", fail: "Fail" }[findingItem.status] || findingItem.status;
    item.append(el("strong", null, `${statusWord} — ${findingItem.id}: `));
    item.append(document.createTextNode(findingItem.evidence));
    if (findingItem.fix) item.append(el("span", "fix", ` Fix: ${findingItem.fix}`));
    list.append(item);
  }
  details.append(list);
  verdictBox.append(details);

  const proceedBox = el("div", null);
  proceedBox.id = "proceed-box";
  verdictBox.append(proceedBox);
  renderProceed(result);
  verdictBox.hidden = false;
}

function renderReceipt(result) {
  const receiptBox = $("receipt");
  if (!receiptBox) return;
  const { share, withheld } = currentShareLists(result);
  const receiptHead = el("div", "receipt-head");
  receiptHead.append(el("h4", null, "Withheld-fields receipt"),
    el("span", "receipt-stamp", result.verdict === "BLOCK" ? "⬣ NO DATA SENT ✓" : "◐ WITHHELD ✓"));
  receiptBox.replaceChildren(receiptHead);
  const rows = [
    ["Peer", result.peerUrl || result.label],
    ["Verdict", result.displayState || result.verdict],
    ["It asks for", result.asks.length ? result.asks.map(fieldLabel).join(", ") : "nothing personal found in its published files"],
    ["You would share", result.verdict === "BLOCK" ? "nothing — blocked" : (share.length ? share.map(fieldLabel).join(", ") : "nothing personal")],
    ["Withheld", withheld.length
      ? withheld.map((w) => w.counter
          ? `${fieldLabel(w.field)} (counter-offer: ${fieldLabel(w.counter)})`
          : `${fieldLabel(w.field)}${w.byVisitor ? " (your toggle)" : ""}`).join("; ")
      : "nothing"],
    ["Blocked outright", result.blocked.length ? result.blocked.map(fieldLabel).join(", ") : "nothing"],
    ["Origins contacted", result.originsContacted.join(", ") || "none"],
    ["Consent log (requests this page made)", consentLog.length ? consentLog.join(" · ") : "none recorded"],
    ["Checked at", result.checkedAt],
    ["Fingerprint (SHA-256 of checked files)", result.fingerprint],
  ];
  const table = el("table", "receipt");
  for (const [name, value] of rows) {
    const row = el("tr", null);
    row.append(el("th", null, name), el("td", name.startsWith("Fingerprint") ? "mono" : null, value));
    table.append(row);
  }
  receiptBox.append(table, el("p", "note", result.receipt.toctou));
}

function renderProceed(result) {
  const proceedBox = $("proceed-box");
  if (!proceedBox) return;
  proceedBox.replaceChildren();
  if (result.verdict === "BLOCK") {
    proceedBox.append(el("p", "blocked-note",
      "This peer is blocked and will never be supplied to the pilot agent. The evidence above is quoted from its own published files."));
    return;
  }
  if (state.binding?.proceedConsent && state.binding.resultId === result.id) {
    const { share } = currentShareLists(result);
    proceedBox.append(el("p", null,
      `Peer released to the pilot for one bounded, read-only exchange. Share list: ${share.length ? share.map(fieldLabel).join(", ") : "nothing personal"}. ` +
      "Now ask in the chat below, for example: “Call the peer once and ask what it offers.” The runtime will still show its own contact consent card."));
    const link = el("a", null, "Go to Ask PeerCheck");
    link.href = "#assistant";
    proceedBox.append(link);
    return;
  }
  const bar = el("div", "proceed-bar");
  const button = el("button", "proceed-button", "Proceed — with reduced answers only…");
  button.type = "button";
  const decline = el("button", "secondary decline-button", "Decline — send nothing");
  decline.type = "button";
  decline.addEventListener("click", () => {
    clearProceedConsent();
    clearStoredPeerLink();
    renderProceed(result);
    setBusy(false, "Declined. The peer has not been released to the pilot; no data was sent.");
  });
  bar.append(button, decline);
  proceedBox.append(bar);
  button.addEventListener("click", () => {
    const { share, withheld } = currentShareLists(result);
    proceedText.textContent =
      `Release ${result.label} to the pilot agent for one short, read-only question? ` +
      `Share list: ${share.length ? share.map(fieldLabel).join(", ") : "nothing personal"}. ` +
      `Withheld: ${withheld.length ? withheld.map((w) => fieldLabel(w.field)).join(", ") : "nothing"}. ` +
      `Checked files fingerprint: ${result.fingerprint}. Files could change between check and call; ` +
      "the pilot sends no exact fields, keys or payment details, and the peer's reply is treated as untrusted data.";
    proceedDialog.showModal();
  });
}

async function checkSample() {
  setBusy(true, "Fetching the bundled sample from this site and running deterministic checks…");
  try {
    const run = await runSampleCheck(state.pickedSample);
    if (!run.ok) { showMessage(`Sample check could not run: ${run.reason}`); return; }
    logConsent(`synthetic sample rehearsed same-origin (${state.pickedSample}); 0 external requests`);
    recordResult(run.result, { peerUrl: run.peerUrl, sample: state.pickedSample, origin: run.result.origin, checkConsent: "sample" });
    clearStoredPeerLink();
    render(run.result);
    setBusy(false, `Checked ${run.result.label}: ${run.result.verdict}. Nothing outside this site was contacted.`);
  } catch (error) {
    showMessage(`Sample check failed unexpectedly: ${error.message}. No verdict was produced, so nothing can be supplied to the pilot.`);
    setBusy(false, "");
  }
}

async function checkTyped(typed, origin) {
  setBusy(true, `Contacting ${origin} for its agent-manifest.json and network file only…`);
  try {
    const run = await runUrlCheck(typed, {
      pageOrigin: location.origin,
      consent: { origin, allowed: true },
    });
    if (!run.ok) { showMessage(`Check could not run: ${run.reason}. Nothing was contacted.`); setBusy(false, ""); return; }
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
    setBusy(false, "");
  }
}

checkButton.addEventListener("click", () => {
  clearProceedConsent();
  clearStoredPeerLink();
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

$("consent-allow").addEventListener("click", () => {
  const pending = pendingConsent;
  pendingConsent = null;
  consentDialog.close();
  if (!pending) return;
  recordCheckConsent(pending.origin, true);
  void checkTyped(pending.typed, pending.origin);
});
$("consent-decline").addEventListener("click", () => {
  const pending = pendingConsent;
  pendingConsent = null;
  consentDialog.close();
  if (pending) recordCheckConsent(pending.origin, false);
  clearProceedConsent();
  clearStoredPeerLink();
  logConsent("declined before fetch; 0 requests made");
  showMessage(pending?.redirectFrom
    ? `Declined. The redirected content from ${pending.origin} stays discarded and the BLOCK verdict stands.`
    : "Declined. 0 requests made.");
  setBusy(false, "Declined — 0 requests made.");
});
consentDialog.addEventListener("cancel", () => { pendingConsent = null; });

$("proceed-allow").addEventListener("click", () => {
  proceedDialog.close();
  const result = state.lastResult;
  if (result && recordProceedConsent(result.id, true)) {
    clearStoredPeerLink(); // force the runtime through supplyPeer + its consent card
    renderProceed(result);
    setBusy(false, "Proceed consent recorded for this result. Ask the guide in chat to call the peer once.");
  }
});
$("proceed-decline").addEventListener("click", () => {
  proceedDialog.close();
  clearProceedConsent();
  clearStoredPeerLink();
  if (state.lastResult) renderProceed(state.lastResult);
  setBusy(false, "Not proceeding. The peer has not been released to the pilot.");
});

// --- UNREADABLE: couldn't read is not a verdict ---------------------------
function renderUnreadable(result) {
  verdictBox.replaceChildren();
  verdictBox.dataset.verdict = "UNREADABLE";
  const hero = el("div", "verdict-hero verdict-unreadable");
  hero.append(el("p", "eyebrow", "◇ COULDN\u2019T READ \u2260 UNSAFE"));
  const heading = el("h3", "verdict-title");
  heading.append(el("span", "verdict-word", "◇ UNREADABLE"),
    el("span", "verdict-checkpoint", "NOT A VERDICT"));
  hero.append(heading);
  hero.append(el("p", "verdict-peer", result.label));
  hero.append(el("p", "verdict-explanation", result.explanation));
  hero.append(el("p", "note",
    "What the site owner would add: serve agent-manifest.json publicly with Access-Control-Allow-Origin: * " +
    "so other agent sites can read it. PeerCheck uses no proxy — a proxy would see every site you rehearse."));
  const recovery = el("button", null, "Rehearse the synthetic Maya enquiry instead");
  recovery.type = "button";
  recovery.addEventListener("click", () => {
    urlInput.value = "";
    state.pickedSample = "good-peer";
    document.querySelector('input[name="sample"][value="good-peer"]')?.click();
    void checkSample();
  });
  hero.append(recovery);
  verdictBox.append(hero);
  const receiptBox = el("div", null);
  receiptBox.id = "receipt";
  verdictBox.append(receiptBox);
  renderReceipt(result);
  verdictBox.hidden = false;
}

// --- Persona: judge is the property manager --------------------------------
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
  const accept = el("button", null, "Accept less");
  accept.type = "button";
  accept.addEventListener("click", () => {
    outcome.textContent = "Accept less — purpose met for an inspection enquiry. " +
      "Later rung, if Maya chooses to apply: formal application exact pack via the agency\u2019s official channel. " +
      "Nothing exact was sent to reach this point.";
  });
  const insist = el("button", "secondary", "Insist on exact income");
  insist.type = "button";
  insist.addEventListener("click", () => {
    outcome.textContent = "The manager insists on exact income at enquiry stage. Maya declines. " +
      "Receipt stands: 0 exact values as asked sent, and the enquiry simply does not proceed. " +
      "A refusal is itself a result worth showing.";
  });
  actions.append(accept, insist);
  box.append(actions, outcome);
  return box;
}

// --- Offer slip -------------------------------------------------------------
function currentOffer(result) {
  const { share } = currentShareLists(result);
  return buildOffer(result, {
    share,
    values: result.sample === "good-peer" ? MAYA_SYNTHETIC_VALUES : undefined,
  });
}
function renderOfferSlip(result) {
  const box = $("offer-slip");
  if (!box) return;
  box.replaceChildren();
  if (result.verdict === "BLOCK") return;
  const offer = currentOffer(result);
  box.append(el("h4", null, "Offer slip — peercheck-offer/v0.1 (draft proposal)"));
  const table = el("table", "receipt offer-table");
  const head = el("tr", null);
  head.append(el("th", null, "Asked"), el("th", null, "Offered instead"));
  table.append(head);
  for (const o of offer.offers) {
    const row = el("tr", null);
    row.append(el("td", null, o.asked),
      el("td", null, `${o.offered_label} only${o.value ? ` — ${o.value}` : ""}`));
    table.append(row);
  }
  for (const w of offer.withheld) {
    const row = el("tr", null);
    row.append(el("td", null, w.asked), el("td", null, "Withheld — never sent (this rehearsal)"));
    table.append(row);
  }
  box.append(table);
  const details = el("details", "offer-json");
  details.append(el("summary", null, "Machine-readable offer object (JSON)"));
  details.append(el("pre", "mono", JSON.stringify(offer, null, 2)));
  box.append(details);
  if (result.sample === "good-peer") {
    const partnerBtn = el("button", "secondary",
      "Send this offer slip to our labelled synthetic partner site");
    partnerBtn.type = "button";
    partnerBtn.addEventListener("click", () => openPartnerDialog(result));
    box.append(partnerBtn);
    box.append(el("p", "note",
      "Separate origin, static completion demo built by the PeerCheck entrant — not a real business, " +
      "not a submitted agentic site, and acceptance implies no tenancy decision."));
  }
}

// --- Synthetic partner handoff (fragment, synthetic values only) ------------
let pendingPartnerUrl = null;
function openPartnerDialog(result) {
  const offer = currentOffer(result);
  const encoded = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(offer))))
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
$("partner-allow").addEventListener("click", () => {
  $("partner-dialog").close();
  if (pendingPartnerUrl) {
    logConsent(`offer slip opened on synthetic partner origin ${PARTNER_ORIGIN} (fragment only)`);
    window.open(pendingPartnerUrl, "_blank", "noopener");
  }
  pendingPartnerUrl = null;
});
$("partner-decline").addEventListener("click", () => {
  $("partner-dialog").close();
  pendingPartnerUrl = null;
  setBusy(false, "Partner handoff declined. Nothing was sent.");
});

// --- Judge tour (3 stops, real controls) + land mid-rehearsal ---------------
$("tour-1").addEventListener("click", () => {
  urlInput.value = "";
  document.querySelector('input[name="sample"][value="good-peer"]')?.click();
  void checkSample().then(() => $("verdict").scrollIntoView({ behavior: "smooth", block: "start" }));
});
$("tour-2").addEventListener("click", async () => {
  if (state.lastResult?.sample !== "good-peer") {
    urlInput.value = "";
    document.querySelector('input[name="sample"][value="good-peer"]')?.click();
    await checkSample();
  }
  $("persona")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const ph = $("persona")?.querySelector("h4"); if (ph) { ph.tabIndex = -1; ph.focus(); }
});
$("tour-3").addEventListener("click", () => {
  $("peer-url").scrollIntoView({ behavior: "smooth", block: "center" });
  $("peer-url").focus();
});
// Land mid-rehearsal: Maya sample is same-origin synthetic; label stays visible.
void checkSample();
