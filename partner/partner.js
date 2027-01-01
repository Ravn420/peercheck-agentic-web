// Synthetic partner: validates a peercheck-offer/v0.1 slip from the URL
// fragment and renders what it received. No network, no storage, no keys.
// The fragment is stripped from history immediately after parsing.
const levels = (level, fields) => Object.fromEntries(fields.map((f) => [f, level]));
const FIELD_LEVELS = {
  ...levels("coarse", ["suburb", "postcode", "age_band", "last4", "first_name",
    "initial", "email_alias", "in_app_message", "income_band"]),
  ...levels("exact", ["exact_date_of_birth", "exact_age", "street_address",
    "exact_location", "full_name", "email_address", "phone_number", "exact_income"]),
  ...levels("never", ["full_card_number", "password", "api_key", "private_key",
    "seed_phrase", "otp_code", "pin", "cvv", "bank_account_number", "tax_id",
    "government_id", "unknown_sensitive"]),
};
/** Validate an offer slip the way a receiving peer should.
 * Returns {ok, errors:[{code, message}]} with the v0.1 error codes.
 * ALLOW slips may have offers: [] (coarse-only asks never enter offers);
 * on ALLOW only, counts.asked may exceed reduced + withheld by coarse asks. */
export function validatePartnerOffer(offer, now = new Date()) {
  const errors = [];
  const err = (code, message) => { if (!errors.some((e) => e.code === code)) errors.push({ code, message }); };
  if (!offer || typeof offer !== "object" || Array.isArray(offer)) {
    return { ok: false, errors: [{ code: "E_NOT_OBJECT", message: "slip is not a JSON object" }] };
  }
  if (offer.schema !== "peercheck-offer/v0.1") err("E_SCHEMA", "unknown schema");
  if (!["ALLOW", "ALLOW-LESS", "BLOCK"].includes(offer.verdict)) {
    err("E_VERDICT", "verdict must be ALLOW, ALLOW-LESS or BLOCK (no slip exists for UNREADABLE)");
  }
  if (typeof offer.synthetic !== "boolean") err("E_TYPE", "synthetic label is required");
  if (typeof offer.stage !== "string" || !offer.stage) err("E_TYPE", "stage is required");
  if (!Array.isArray(offer.offers)) err("E_TYPE", "offers must be an array");
  if (!Array.isArray(offer.withheld)) err("E_TYPE", "withheld must be an array");
  const offers = Array.isArray(offer.offers) ? offer.offers : [];
  const withheld = Array.isArray(offer.withheld) ? offer.withheld : [];
  if (offer.verdict === "BLOCK" && offers.length) err("E_BLOCK_WITH_OFFERS", "BLOCK slips carry no offers");
  if (offer.verdict === "ALLOW-LESS" && !offers.length) err("E_NO_OFFERS", "ALLOW-LESS slip has no offers");
  const seenFields = new Set(), seenOffered = new Set();
  for (const o of offers) {
    if (!o || typeof o.field !== "string" || typeof o.offered !== "string" ||
        typeof o.asked !== "string" || !o.asked) { err("E_TYPE", "offer missing field/offered/asked"); continue; }
    if (!FIELD_LEVELS[o.field] || !FIELD_LEVELS[o.offered]) err("E_FIELD_UNKNOWN", `unknown field id: ${o.field}/${o.offered}`);
    else if (FIELD_LEVELS[o.offered] !== "coarse") err("E_OFFERED_NOT_COARSE", `offered field is not coarse: ${o.offered}`);
    if (seenFields.has(o.field) || seenOffered.has(o.offered)) err("E_DUPLICATE", `duplicate field/offered: ${o.field}`);
    seenFields.add(o.field); seenOffered.add(o.offered);
    if ("value" in o && (typeof o.value !== "string" || !o.value || o.value.length > 200)) {
      err("E_VALUE", "value must be a non-empty string of at most 200 chars");
    }
  }
  for (const w of withheld) {
    if (!w || typeof w.field !== "string" || typeof w.asked !== "string" || !w.asked) {
      err("E_TYPE", "withheld entry missing field/asked"); continue;
    }
    if (!FIELD_LEVELS[w.field]) err("E_FIELD_UNKNOWN", `unknown withheld field id: ${w.field}`);
    if ("value" in w) err("E_WITHHELD_VALUE", `withheld field carries a value: ${w.field}`);
    if (seenOffered.has(w.field)) err("E_WITHHELD_TRANSMITTED", `withheld field transmitted: ${w.field}`);
    if (seenFields.has(w.field)) err("E_DUPLICATE", `duplicate field: ${w.field}`);
    seenFields.add(w.field);
  }
  const c = offer.counts;
  if (!c || typeof c !== "object") err("E_COUNTS", "counts missing");
  else {
    const ints = ["asked", "reduced", "withheld", "exact_values_as_asked_sent"]
      .every((k) => Number.isInteger(c[k]) && c[k] >= 0);
    if (!ints) err("E_COUNTS", "counts must be non-negative integers");
    else {
      for (const [bad, message] of [
        [c.reduced !== offers.length, "counts.reduced != offers.length"],
        [c.withheld !== withheld.length, "counts.withheld != withheld.length"],
        [c.exact_values_as_asked_sent !== 0, "exact_values_as_asked_sent must be 0"],
      ]) if (bad) err("E_COUNTS", message);
      if (offer.verdict !== "ALLOW" && c.asked !== c.reduced + c.withheld) {
        err("E_COUNTS", "asked != reduced + withheld");
      }
    }
  }
  const fp = offer.checked_files_fingerprint;
  if (fp !== null && fp !== undefined && !/^[0-9a-f]{64}$/.test(fp)) {
    err("E_FINGERPRINT", "fingerprint must be null or 64-char lowercase hex");
  }
  const issued = Date.parse(offer.issued_at), expires = Date.parse(offer.expires);
  if (Number.isNaN(issued) || Number.isNaN(expires) || issued >= expires ||
      issued > now.getTime() + 5 * 60000) {
    err("E_EXPIRY", "issued_at/expires unparseable, out of order, or issued in the future");
  } else {
    if (expires - issued > 24 * 3600000) err("E_TTL", "expires - issued_at exceeds 24h");
    if (expires <= now.getTime()) err("E_EXPIRED", "offer expired; re-rehearse");
  }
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
    const expired = check.errors.some((e) => e.code === "E_EXPIRED");
    box.append(el("p", "⬣ SLIP REJECTED", "eyebrow"));
    box.append(el("h2", expired ? "This offer slip has expired" : "Invalid offer slip — not accepted"));
    box.append(el("p", expired
      ? "Offer slips are short-lived on purpose, so a stale counter-offer cannot be replayed. " +
        "Nothing was received or accepted here. Re-run the Maya rehearsal on PeerCheck for a fresh slip."
      : "This slip failed validation, so this synthetic partner did not accept it. " +
        "A partner that accepts anything — including a forged or tampered slip — would prove nothing. " +
        "Nothing was received or accepted here."));
    const reasons = el("ul");
    for (const e of check.errors) reasons.append(el("li", `${e.code} — ${e.message}`));
    box.append(reasons);
    box.append(el("p", "Next step: re-run the Maya rehearsal on PeerCheck and consent to a fresh handoff."));
    return;
  }
  box.append(el("p", "◐ ALLOW-LESS · SLIP VALIDATED", "eyebrow"));
  box.append(el("h2", "Offer slip received — exactly this, nothing exact"));
  box.append(el("p",
    `${offer.counts.asked} asked · ${offer.counts.reduced} reduced answers ready — not sent · ` +
    `${offer.counts.withheld} withheld · 0 exact values as asked.`,
    "accept"));
  const table = el("table");
  table.append(el("caption", "What was asked, and what this partner actually received instead"));
  const head = el("tr");
  for (const label of ["Asked", "Received instead"]) {
    const th = el("th", label); th.scope = "col"; head.append(th);
  }
  table.append(head);
  const addRow = (asked, received) => {
    const row = el("tr");
    row.append(el("td", asked), el("td", received));
    table.append(row);
  };
  for (const o of offer.offers) {
    addRow(o.asked, `◐ ${o.offered_label} only${o.value ? ` — ${o.value}` : ""}`);
  }
  for (const w of offer.withheld) addRow(w.asked, "⬣ Withheld — not received");
  box.append(table);
  box.append(el("h3", "Purpose checklist — inspection enquiry stage"));
  const list = el("ul");
  const offeredFields = new Set(offer.offers.map((o) => o.offered));
  for (const [field, purpose, via] of PURPOSE_CHECKS) {
    const item = el("li");
    const mark = el("span", offeredFields.has(field) ? "✓ " : "✗ ", "tick");
    mark.setAttribute("aria-hidden", "true");
    item.append(mark, document.createTextNode(
      `${purpose} — ${via}${offeredFields.has(field) ? "" : " (not in this slip)"}`));
    list.append(item);
  }
  box.append(list);
  box.append(el("p",
    "Accept less — purpose met. Application proceeds to inspection enquiry. " +
    "Exact details only at formal application, via the agency's official channel, if Maya chooses to apply.",
    "accept"));
  box.append(el("h3", "Received vs absent, asserted partner-side"));
  const witness = el("ul");
  witness.append(el("li", `Received fields: ${offer.offers.map((o) => o.offered).join(", ") || "none"}.`));
  witness.append(el("li", `Absent: ${offer.withheld.map((w) => w.field).join(", ") || "none withheld"} — ` +
    "canaries SYNTHETIC_EXACT_DOB and SYNTHETIC_EXACT_STREET are absent from this payload."));
  box.append(witness);
  box.append(el("p",
    "Synthetic-only, self-authored partner; acceptance is self-graded. " +
    "Synthetic, unauthenticated demo handoff; reduced is not anonymous."));
}
if (typeof document !== "undefined") render();
