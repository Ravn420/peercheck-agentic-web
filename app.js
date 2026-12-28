// Consent-rehearsal front door.
//
// Task-first flow: pick a peer -> see what it asks for -> toggle
// share/withhold (receipt updates live) -> explicit proceed consent releases
// an ALLOW / ALLOW-LESS peer to the pilot via the gated link slot. BLOCK
// peers are never supplied. Peer text is rendered with textContent only;
// there is no innerHTML anywhere in this file.

import { SAMPLES, fieldLabel } from "./checker.js";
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
  const text = el("span", null, `${sample.label} — ${sample.blurb}`);
  label.append(radio, text);
  picker.append(label);
}

function setBusy(busy, message) {
  checkButton.disabled = busy;
  checkStatus.textContent = message || "";
}

function showMessage(message) {
  verdictBox.replaceChildren(el("p", null, message));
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
  verdictBox.replaceChildren();
  const icons = { ALLOW: "✓", "ALLOW-LESS": "◐", BLOCK: "✕" };
  const heading = el("h3", `verdict-${result.verdict.toLowerCase()}`,
    `${icons[result.verdict]} ${result.verdict} — ${result.label}${result.synthetic ? " (synthetic sample)" : ""}`);
  verdictBox.append(heading, el("p", null, result.explanation));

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
  receiptBox.replaceChildren(el("h4", null, "Withheld-fields receipt"));
  const rows = [
    ["Peer", result.peerUrl || result.label],
    ["Verdict", result.verdict],
    ["It asks for", result.asks.length ? result.asks.map(fieldLabel).join(", ") : "nothing personal found in its published files"],
    ["You would share", result.verdict === "BLOCK" ? "nothing — blocked" : (share.length ? share.map(fieldLabel).join(", ") : "nothing personal")],
    ["Withheld", withheld.length
      ? withheld.map((w) => w.counter
          ? `${fieldLabel(w.field)} (counter-offer: ${fieldLabel(w.counter)})`
          : `${fieldLabel(w.field)}${w.byVisitor ? " (your toggle)" : ""}`).join("; ")
      : "nothing"],
    ["Blocked outright", result.blocked.length ? result.blocked.map(fieldLabel).join(", ") : "nothing"],
    ["Origins contacted", result.originsContacted.join(", ") || "none"],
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
  const button = el("button", null, "Proceed to bounded exchange…");
  button.type = "button";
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
  proceedBox.append(button);
}

async function checkSample() {
  setBusy(true, "Fetching the bundled sample from this site and running deterministic checks…");
  try {
    const run = await runSampleCheck(state.pickedSample);
    if (!run.ok) { showMessage(`Sample check could not run: ${run.reason}`); return; }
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
    "before using it. Declining means zero contact.";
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
  showMessage(pending?.redirectFrom
    ? `Declined. The redirected content from ${pending.origin} stays discarded and the BLOCK verdict stands.`
    : "Declined. Nothing was contacted.");
  setBusy(false, "Declined — zero contact.");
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
