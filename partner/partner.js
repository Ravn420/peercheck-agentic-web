// Synthetic partner: validates a peercheck-offer/v0.1 slip from the URL
// fragment and renders what it received. No network, no storage, no keys.
// The fragment is stripped from history immediately after parsing.
export function validatePartnerOffer(offer, now = new Date()) {
  const errors = [];
  if (!offer || typeof offer !== "object") return { ok: false, errors: ["not an object"] };
  if (offer.schema !== "peercheck-offer/v0.1") errors.push("unknown schema");
  if (!Array.isArray(offer.offers) || !offer.offers.length) errors.push("no offers");
  if (!Array.isArray(offer.withheld)) errors.push("withheld list missing");
  const offered = new Set((offer.offers || []).map((o) => o.offered));
  for (const w of offer.withheld || []) {
    if (offered.has(w.field)) errors.push(`withheld field transmitted: ${w.field}`);
    if ("value" in w) errors.push(`withheld field carries a value: ${w.field}`);
  }
  if (!offer.expires || Number.isNaN(Date.parse(offer.expires))) errors.push("expiry missing");
  else if (Date.parse(offer.expires) <= now.getTime()) errors.push("offer expired");
  return { ok: errors.length === 0, errors };
}
export function decodeOfferFragment(hash) {
  const match = String(hash || "").match(/#offer=([A-Za-z0-9_-]+)/);
  if (!match) return null;
  const b64 = match[1].replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}
const PURPOSE_CHECKS = [
  ["age_band", "Adult", "age band"],
  ["suburb", "Area", "suburb"],
  ["email_alias", "Contactable", "relay address"],
  ["income_band", "Affordability", "income band (self-declared, unverified)"],
  ["first_name", "Identity until a later rung", "first name"],
];
function render() {
  const box = document.getElementById("offer");
  let offer = null;
  try { offer = decodeOfferFragment(location.hash); } catch { offer = null; }
  history.replaceState(null, "", location.pathname + location.search);
  if (!offer) return;
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };
  const check = validatePartnerOffer(offer);
  box.replaceChildren();
  if (!check.ok) {
    box.append(el("h2", "Invalid or expired offer slip"));
    box.append(el("p", `This synthetic partner did not accept the slip: ${check.errors.join("; ")}. ` +
      "A partner that accepts anything would prove nothing. Re-run the Maya rehearsal on PeerCheck for a fresh slip."));
    return;
  }
  box.append(el("h2", "Offer slip received — exactly this, nothing exact"));
  const table = el("table");
  const head = el("tr"); head.append(el("th", "Asked"), el("th", "Received instead")); table.append(head);
  for (const o of offer.offers) {
    const row = el("tr");
    row.append(el("td", o.asked), el("td", `${o.offered_label} only${o.value ? ` — ${o.value}` : ""}`));
    table.append(row);
  }
  for (const w of offer.withheld) {
    const row = el("tr");
    row.append(el("td", w.asked), el("td", "Withheld — not received"));
    table.append(row);
  }
  box.append(table);
  box.append(el("h3", "Purpose checklist — inspection enquiry stage"));
  const list = el("ul");
  const offeredFields = new Set(offer.offers.map((o) => o.offered));
  for (const [field, purpose, via] of PURPOSE_CHECKS) {
    list.append(el("li", `${offeredFields.has(field) ? "✓" : "✗"} ${purpose} — ${via}`));
  }
  box.append(list);
  box.append(el("p",
    "Accept less — purpose met. Application proceeds to inspection enquiry. " +
    "Exact details only at formal application, via the agency's official channel, if Maya chooses to apply.",
    "accept"));
  box.append(el("p",
    `${offer.counts.asked} asked · ${offer.counts.reduced} reduced answers sent · ` +
    `${offer.counts.withheld} withheld · 0 exact values as asked sent. ` +
    "Synthetic, unauthenticated demo handoff; reduced is not anonymous."));
}
if (typeof document !== "undefined") render();
