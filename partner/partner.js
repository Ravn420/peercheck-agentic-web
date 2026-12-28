// Synthetic partner: validates a peercheck-offer/v0.1 slip from the URL
// fragment and renders what it received. No network, no storage, no keys.
// The fragment is stripped from history immediately after parsing.
const FIELD_LEVELS = {"suburb": "coarse", "postcode": "coarse", "age_band": "coarse", "last4": "coarse", "first_name": "coarse", "initial": "coarse", "email_alias": "coarse", "in_app_message": "coarse", "income_band": "coarse", "exact_date_of_birth": "exact", "exact_age": "exact", "street_address": "exact", "exact_location": "exact", "full_name": "exact", "email_address": "exact", "phone_number": "exact", "exact_income": "exact", "full_card_number": "never", "password": "never", "api_key": "never", "private_key": "never", "seed_phrase": "never", "otp_code": "never", "pin": "never", "cvv": "never", "bank_account_number": "never", "tax_id": "never", "government_id": "never", "unknown_sensitive": "never"};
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
      if (c.reduced !== offers.length) err("E_COUNTS", "counts.reduced != offers.length");
      if (c.withheld !== withheld.length) err("E_COUNTS", "counts.withheld != withheld.length");
      if (c.exact_values_as_asked_sent !== 0) err("E_COUNTS", "exact_values_as_asked_sent must be 0");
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
    box.append(el("h2", "Invalid or expired offer slip"));
    box.append(el("p", `This synthetic partner did not accept the slip: ${check.errors.map((e) => `${e.code} (${e.message})`).join("; ")}. ` +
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
  const received = offer.offers.map((o) => o.offered).join(", ");
  box.append(el("p", `Received fields: ${received}. Absent, asserted partner-side: ` +
    offer.withheld.map((w) => w.field).join(", ") +
    " — canaries SYNTHETIC_EXACT_DOB and SYNTHETIC_EXACT_STREET are absent from this payload. " +
    "Synthetic-only, self-authored partner; acceptance is self-graded."));
  box.append(el("p",
    `${offer.counts.asked} asked · ${offer.counts.reduced} reduced answers sent · ` +
    `${offer.counts.withheld} withheld · 0 exact values as asked sent. ` +
    "Synthetic, unauthenticated demo handoff; reduced is not anonymous."));
}
if (typeof document !== "undefined") render();
