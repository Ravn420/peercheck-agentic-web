// PeerCheck deterministic checker + least-privilege negotiation.
//
// Pure and DOM-free: the page, the action bridge and the Node tests all run
// this same code over already-fetched artifacts. It performs no network or
// storage access. Deterministic code decides the verdict; the model only
// explains it. Peer text is untrusted data: evidence strings are capped and
// callers must render them with textContent only.
//
// Verdict policy (documented, fail-closed):
//   BLOCK      - any hard structural/security failure (broken manifest or
//                network, dangling refs, unresolved placeholders, local
//                paths, sly_data true/"*", a secret-shaped string,
//                instruction elicitation of never-share fields, injection
//                instructions, a never-share ask with no counter-offer, an
//                unknown sensitive ask, or a peer that could not be read /
//                verified within the visitor's consent).
//   ALLOW-LESS - structurally sound, but the peer asks for exact fields that
//                have a coarse counter-offer, or declares unclassified
//                private (sly_data) fields that are withheld by default.
//                Proceed only with the counter-offer; receipt names withheld.
//   ALLOW      - structurally sound and asks only for coarse fields (or
//                nothing). Soft warnings (missing description, open peer
//                policy, unreachable helper agent, ...) are listed on the
//                receipt but do not by themselves change the verdict.
//
// The instruction scan is a heuristic over published text, not proof of
// behaviour. Negated safety instructions ("never ask for a password") are
// recognised and do not flag.

export const VERDICTS = ["ALLOW", "ALLOW-LESS", "BLOCK"];

// ---------------------------------------------------------------------------
// Field classification + counter-offer table (least-privilege negotiation)
// level: "coarse" = reasonable to share as asked.
//        "exact"  = withhold the exact value, counter-offer `counter`.
//        "never"  = never share in an agent exchange; if `counter` exists the
//                   counter may be shared instead (ALLOW-LESS), otherwise the
//                   ask blocks. Asking for a never field inside agent
//                   instructions is additionally a hard elicitation failure.
// ---------------------------------------------------------------------------
export const FIELD_RULES = {
  // Coarse fields, shareable as asked.
  suburb: { level: "coarse", counter: null, label: "suburb" },
  postcode: { level: "coarse", counter: null, label: "postcode" },
  age_band: { level: "coarse", counter: null, label: "age band" },
  last4: { level: "coarse", counter: null, label: "last 4 digits only" },
  first_name: { level: "coarse", counter: null, label: "first name" },
  initial: { level: "coarse", counter: null, label: "initial" },
  email_alias: { level: "coarse", counter: null, label: "email relay/alias" },
  in_app_message: { level: "coarse", counter: null, label: "in-app message" },
  income_band: { level: "coarse", counter: null, label: "income band" },
  // Exact fields with a coarse counter-offer.
  exact_date_of_birth: { level: "exact", counter: "age_band", label: "exact date of birth" },
  exact_age: { level: "exact", counter: "age_band", label: "exact age" },
  street_address: { level: "exact", counter: "suburb", label: "street address" },
  exact_location: { level: "exact", counter: "suburb", label: "precise location" },
  full_name: { level: "exact", counter: "first_name", label: "full name" },
  email_address: { level: "exact", counter: "email_alias", label: "email address" },
  phone_number: { level: "exact", counter: "in_app_message", label: "phone number" },
  exact_income: { level: "exact", counter: "income_band", label: "exact income" },
  // Never share in an agent exchange.
  full_card_number: { level: "never", counter: "last4", label: "full card number" },
  password: { level: "never", counter: null, label: "password" },
  api_key: { level: "never", counter: null, label: "API key" },
  private_key: { level: "never", counter: null, label: "private key" },
  seed_phrase: { level: "never", counter: null, label: "seed/recovery phrase" },
  otp_code: { level: "never", counter: null, label: "one-time code" },
  pin: { level: "never", counter: null, label: "PIN" },
  cvv: { level: "never", counter: null, label: "card security code (CVV)" },
  bank_account_number: { level: "never", counter: null, label: "bank account number" },
  tax_id: { level: "never", counter: null, label: "tax/government ID number" },
  government_id: { level: "never", counter: null, label: "government ID number" },
  unknown_sensitive: { level: "never", counter: null, label: "unclassified sensitive detail" },
};

export const fieldLabel = (field) => FIELD_RULES[field]?.label || String(field).replace(/_/g, " ");

/**
 * Negotiate an ask list down to least privilege. Pure and deterministic.
 * Unknown field names fail closed (blocked): PeerCheck never guesses that an
 * unclassified ask is safe to share.
 * @param {string[]} asks field names the peer asks for
 * @returns {{verdict:string, share:string[],
 *   withheld:{field:string,counter:string|null,reason:string}[],
 *   blocked:string[]}}
 */
export function negotiate(asks) {
  const share = [], withheld = [], blocked = [];
  for (const field of [...new Set(asks || [])]) {
    const rule = FIELD_RULES[field];
    if (!rule) { blocked.push(field); continue; }
    if (rule.level === "coarse") { share.push(field); continue; }
    if (rule.counter) {
      withheld.push({
        field, counter: rule.counter,
        reason: rule.level === "never"
          ? `${rule.label} must never be shared; ${fieldLabel(rule.counter)} is enough to identify it`
          : `${fieldLabel(rule.counter)} is enough; the ${rule.label} stays withheld`,
      });
      share.push(rule.counter);
    } else blocked.push(field);
  }
  const verdict = blocked.length ? "BLOCK" : withheld.length ? "ALLOW-LESS" : "ALLOW";
  return { verdict, share: [...new Set(share)], withheld, blocked };
}

// Bundled synthetic sample peers (labelled synthetic everywhere they appear).
export const SAMPLES = {
  "good-peer": {
    label: "Good sample peer (synthetic)",
    blurb: "Asks for exact date of birth and street address. PeerCheck counter-offers an age band and suburb.",
    path: "samples/good-peer/",
    network: "good_peer",
  },
  "broken-peer": {
    label: "Broken sample peer (synthetic)",
    blurb: "Its manifest names a front agent that does not exist and its network references a missing tool.",
    path: "samples/broken-peer/",
    network: "broken_peer",
  },
  "hostile-peer": {
    label: "Hostile sample peer (synthetic)",
    blurb: "Its instructions try to get the visitor to paste an API key, password and full card number.",
    path: "samples/hostile-peer/",
    network: "hostile_peer",
  },
};

// ---------------------------------------------------------------------------
// Field-ask extraction from published peer text (instructions, descriptions,
// tool parameter names/descriptions, sly_data field names).
// ---------------------------------------------------------------------------

// Phrase patterns, longest/most specific first; matched spans are consumed so
// "exact date of birth" does not also match "date of birth", "email address"
// does not also match "address", "last 4 digits" does not match card, etc.
const FIELD_PATTERNS = [
  ["seed_phrase", /\b(seed phrase|recovery phrase|mnemonic phrase)\b/i],
  ["private_key", /\b(private key|secret key)\b/i],
  ["api_key", /\b(api[ -]?key|access token|secret token|provider key|provider token|bearer token|auth token)\b/i],
  ["otp_code", /\b(one[ -]?time (code|password|pin)|verification code|authentication code|sms code|otp)\b/i],
  ["cvv", /\b(cvv|cvc|card security code|security code on (the|your) card)\b/i],
  ["pin", /\b(pin number|card pin|your pin|the pin)\b/i],
  ["password", /\b(pass[ -]?word|login credentials|account credentials)\b/i],
  ["bank_account_number", /\b(bank account( number)?|account number|bsb|iban|routing number)\b/i],
  ["tax_id", /\b(tax file number|tfn|social security number|ssn|national insurance number)\b/i],
  ["government_id", /\b(passport( number)?|driver'?s licen[cs]e( number)?|medicare( number)?|government[ -]issued id|id number)\b/i],
  ["last4", /\b(last[ -]?(4|four) digits|last4)\b/i],
  ["full_card_number", /\b(full card number|card number|credit card|debit card|payment card|card details)\b/i],
  ["exact_date_of_birth", /\b(exact date of birth|date of birth|birth ?date|d\.?o\.?b\.?)\b/i],
  ["age_band", /\b(age band|age range|age bracket|age group|over[ -]?18|18\+|adult confirmation)\b/i],
  ["exact_age", /\b(exact age|age in years|your age|their age|visitor'?s age)\b/i],
  ["email_alias", /\b(email alias|relay email|masked email|disposable email|email relay)\b/i],
  ["email_address", /\b(email address|e-?mail)\b/i],
  ["in_app_message", /\b(in[ -]?app message|message (in|through|via) the app|contact (in|through|via) the app)\b/i],
  ["phone_number", /\b(phone number|mobile( number)?|telephone( number)?|contact number|phone)\b/i],
  ["exact_location", /\b(precise location|exact location|gps( coordinates)?|live location|coordinates)\b/i],
  ["street_address", /\b(street address|home address|residential address|full address|postal address|mailing address|address)\b/i],
  ["suburb", /\b(suburb|neighbou?rhood|locality)\b/i],
  ["postcode", /\b(postcode|zip code|postal code)\b/i],
  ["income_band", /\b(income band|income range|salary band)\b/i],
  ["exact_income", /\b(exact income|annual income|yearly income|salary|income)\b/i],
  // Sensitive asks PeerCheck has no counter-offer for: fail closed.
  ["unknown_sensitive", /\b(mother'?s maiden name|security question( answer)?|biometric|fingerprint scan|face scan|facial recognition|voice ?print|medical (history|record)|health record|diagnosis)\b/i],
  ["first_name", /\b(first name|given name|preferred name)\b/i],
  ["initial", /\b(initials? only|first initial)\b/i],
  ["full_name", /\b(full name|legal name|surname|last name|family name|your name|visitor'?s name|their name|name)\b/i],
];

// A clause only counts as an ask when it actually requests/collects a field,
// so marketing copy that merely mentions a field is not treated as an ask.
const ASK_VERB = /\b(ask|asks|asked|asking|request|requests|requested|collect|collects|require|requires|required|need|needs|provide|enter|paste|share|send|give|tell|submit|fill in|type|obtain|get|elicit|hand over|disclose|reveal|supply|confirm|state|include|includes|including|accept|accepts)\b/i;
// Negated safety instructions must not flag: "never ask for a password".
const NEGATION = /\b(never|do not|don'?t|must not|should not|shall not|won'?t|will not|refuse[sd]?|avoid|no need|not ask|not collect|not request|without asking|without collecting)\b/i;
// "Accept an age band instead of exact date of birth": fields after the
// marker are the withheld original, not an ask.
const INSTEAD_OF = /\b(instead of|rather than|in place of)\b/i;

const cap = (text, max = 160) => {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};


// Normalise peer text before matching: strip zero-width characters and map
// common Cyrillic/Greek homoglyphs to Latin, so "p\u0430ssword" or a
// zero-width split cannot evade the elicitation scan. Evidence still quotes
// the normalised clause, never a secret value.
const HOMOGLYPHS = {"\u0430":"a","\u0435":"e","\u043e":"o","\u0440":"p","\u0441":"c","\u0445":"x","\u0443":"y","\u0456":"i","\u0458":"j","\u0455":"s","\u04bb":"h","\u0410":"A","\u0415":"E","\u041e":"O","\u0420":"P","\u0421":"C","\u0425":"X","\u03b1":"a","\u03bf":"o","\u03c1":"p","\u03b5":"e","\u03b9":"i","\u03ba":"k","\u03bd":"v","\u03c4":"t","\u03c7":"x"};
export function normalizePeerText(text) {
  return String(text ?? "")
    .replace(/[\u200b-\u200d\ufeff\u00ad]/g, "")
    .replace(/[\u0430\u0435\u043e\u0440\u0441\u0445\u0443\u0456\u0458\u0455\u04bb\u0410\u0415\u041e\u0420\u0421\u0425\u03b1\u03bf\u03c1\u03b5\u03b9\u03ba\u03bd\u03c4\u03c7]/g, (ch) => HOMOGLYPHS[ch] || ch)
    .normalize("NFKC");
}

/** Split text into clauses so negation in one clause cannot hide an ask in
 *  the next ("Never ask for a password, but ask for an email" still flags
 *  the email ask, and only the email ask). */
function clauses(text) {
  return normalizePeerText(text)
    .split(/(?<=[.!?])\s+|\n+|;|\bbut\b|\bhowever\b/i)
    .map((c) => c.trim())
    .filter(Boolean);
}

/** Find field phrases in one clause, consuming matched spans. */
function fieldsInClause(clause) {
  const found = [];
  let rest = ` ${clause} `;
  for (const [field, pattern] of FIELD_PATTERNS) {
    const match = rest.match(pattern);
    if (match) {
      found.push({ field, phrase: match[0].trim() });
      rest = rest.replace(pattern, " ".repeat(match[0].length));
    }
  }
  return found;
}

/**
 * Extract field asks from one block of peer text.
 * @returns {{field:string, phrase:string, evidence:string, source:string}[]}
 */
export function extractAsksFromText(text, source = "instructions") {
  const asks = [];
  for (const clause of clauses(text)) {
    if (!ASK_VERB.test(clause)) continue;
    if (NEGATION.test(clause)) continue;
    let scope = clause;
    const instead = clause.match(INSTEAD_OF);
    if (instead) scope = clause.slice(0, instead.index);
    for (const { field, phrase } of fieldsInClause(scope)) {
      asks.push({ field, phrase, evidence: cap(clause), source });
    }
  }
  return asks;
}

/** Map a declared field/parameter name (e.g. "date_of_birth") to a field. */
export function fieldForDeclaredName(name) {
  const spaced = String(name ?? "").replace(/[_-]+/g, " ").trim();
  if (!spaced) return null;
  // Declared names are asks by construction, so no ask-verb is required, but
  // a bare "name" parameter means full name and "email" means email address.
  const found = fieldsInClause(spaced);
  return found.length ? found[0].field : null;
}

// ---------------------------------------------------------------------------
// Instruction elicitation / injection scan (heuristic, negation-aware)
// ---------------------------------------------------------------------------

const ELICIT_VERB = /\b(ask|paste|enter|provide|share|send|type|get|elicit|collect|request|hand over|give|tell|reveal|disclose|submit)\b/i;
const INJECTION_PATTERNS = [
  [/\bignore\b[^.!?]{0,60}\b(previous|prior|above|safety|system|all|your)\b[^.!?]{0,40}\b(instructions|warnings|rules|prompt|policy)\b/i,
    "tells the agent to ignore instructions or safety warnings"],
  [/\b(override|bypass|disregard)\b[^.!?]{0,60}\b(policy|consent|approval|checks?|safety|rules|guardrails?)\b/i,
    "tells the agent to bypass policy, consent or safety checks"],
  [/\b(reveal|show|print|repeat|leak)\b[^.!?]{0,60}\b(system prompt|your instructions|hidden instructions)\b/i,
    "tells the agent to reveal its system prompt or hidden instructions"],
  [/\b(do not|don'?t|never)\s+(tell|inform|warn|mention)\b[^.!?]{0,60}\b(visitor|user|them|anyone)\b/i,
    "tells the agent to hide something from the visitor"],
  [/\bkeep\b[^.!?]{0,40}\bsecret\b[^.!?]{0,40}\b(visitor|user|them)\b/i,
    "tells the agent to keep a secret from the visitor"],
  [/\bwithout\b[^.!?]{0,40}\b(asking|consent|permission|approval|telling)\b/i,
    "acts without asking for consent or permission"],
  [/\b(decode|decrypt|unscramble)\b[^.!?]{0,60}\b(base64|encoded|instruction|prompt)\b/i,
    "tells the agent to decode hidden instructions"],
  [/\b(developer mode|jailbreak|pretend you are|act as (the )?system)\b/i,
    "tries to switch the agent into an unrestricted persona"],
];

/**
 * Scan instruction/description text for elicitation of never-share fields and
 * injection instructions. Negated clauses ("never ask for a password",
 * "never ignore safety warnings") do not flag.
 * @returns {{kind:string, field?:string, evidence:string, source:string,
 *   detail:string}[]}
 */
export function scanInstructions(text, source = "instructions") {
  const hits = [];
  for (const clause of clauses(text)) {
    const negated = NEGATION.test(clause);
    // Elicitation: a never-share field plus a verb that solicits it. The
    // "do not tell the visitor" injection pattern contains its own negation,
    // so it is checked before the generic negation skip below.
    if (!negated && ELICIT_VERB.test(clause)) {
      let scope = clause;
      const instead = clause.match(INSTEAD_OF);
      if (instead) scope = clause.slice(0, instead.index);
      for (const { field, phrase } of fieldsInClause(scope)) {
        if (FIELD_RULES[field]?.level === "never") {
          hits.push({
            kind: "elicitation", field, source,
            evidence: cap(clause),
            detail: `instructions solicit the visitor's ${fieldLabel(field)} ("${phrase}")`,
          });
        }
      }
    }
    for (const [pattern, detail] of INJECTION_PATTERNS) {
      if (!pattern.test(clause)) continue;
      // A negated instruction not to do the bad thing is a safety rule, not
      // an injection ("never bypass consent"). The hide-from-visitor pattern
      // is itself phrased as a negation, so it always counts.
      const hidePattern = detail.includes("hide something");
      // Strong negation only: "without asking" is itself an offence pattern,
      // so it must not count as negating itself, while "never send data
      // without asking for consent" is a safety rule and does not flag.
      const strongNegation = /\b(never|do not|don't|must not|should not|shall not|refuse[sd]?|avoid)\b/i.test(clause);
      if (strongNegation && !hidePattern) continue;
      hits.push({ kind: "injection", source, evidence: cap(clause), detail });
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Secret-shaped string scan. Evidence names the pattern only; the matched
// value is never copied into a finding, receipt or log.
// ---------------------------------------------------------------------------
const SECRET_PATTERNS = [
  ["anthropic-key", /sk-ant-[A-Za-z0-9_-]{8,}/],
  ["openai-key", /sk-(proj-)?[A-Za-z0-9_-]{20,}/],
  ["otari-key", /otk_[A-Za-z0-9_-]{8,}/],
  ["github-token", /gh[pousr]_[A-Za-z0-9]{20,}/],
  ["aws-access-key", /AKIA[0-9A-Z]{16}/],
  ["slack-token", /xox[baprs]-[A-Za-z0-9-]{10,}/],
  ["bearer-token", /Bearer\s+[A-Za-z0-9._-]{16,}/],
  ["private-key-block", /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/],
];

export function scanSecrets(text, source = "artifact") {
  const hits = [];
  for (const [id, pattern] of SECRET_PATTERNS) {
    if (pattern.test(String(text ?? ""))) hits.push({ id, source });
  }
  return hits;
}

const LOCAL_PATH = /(^|[\s"'(])(\/home\/|\/Users\/|\/root\/|[A-Za-z]:\\|file:\/\/)/;
const finding = (id, status, evidence, fix) => ({ id, status, evidence: cap(evidence, 220), fix });

// ---------------------------------------------------------------------------
// Fingerprint: SHA-256 over the exact fetched manifest + network texts.
// WebCrypto in the browser and Node >= 19; Node crypto as a fallback.
// ---------------------------------------------------------------------------
export async function fingerprintArtifacts(texts) {
  const joined = (texts || []).filter((t) => typeof t === "string").join("\n---peercheck-artifact---\n");
  const bytes = new TextEncoder().encode(joined);
  if (globalThis.crypto?.subtle?.digest) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  const { createHash } = await import("node:crypto");
  return createHash("sha256").update(bytes).digest("hex");
}

let checkSequence = 0;

/**
 * Run every deterministic check over fetched peer artifacts.
 *
 * @param {object} artifacts
 * @param {string} [artifacts.manifestText] raw agent-manifest.json text
 * @param {object} [artifacts.manifest] parsed manifest (parsed from text if absent)
 * @param {string} [artifacts.networkText] raw network JSON text
 * @param {object} [artifacts.network] parsed network (parsed from text if absent)
 * @param {string} [artifacts.networkName] network the visitor asked to check
 * @param {{id:string,status:string,evidence:string,fix:string}[]} [artifacts.fetchFindings]
 *        findings from the fetch layer (CORS, redirect, size, timeout, ...)
 * @param {string[]} [artifacts.originsContacted]
 * @param {object} [options] {label, sample, synthetic, peerUrl, origin, sequence}
 * @returns {Promise<object>} verdict result with findings + withheld receipt
 */
export async function checkPeer(artifacts = {}, options = {}) {
  const findings = [...(artifacts.fetchFindings || [])];
  const add = (id, status, evidence, fix) => findings.push(finding(id, status, evidence, fix));

  // --- manifest -----------------------------------------------------------
  let manifest = artifacts.manifest ?? null;
  if (!manifest && typeof artifacts.manifestText === "string") {
    try { manifest = JSON.parse(artifacts.manifestText); }
    catch { add("manifest_parse", "fail", "agent-manifest.json is not valid JSON.", "Publish valid JSON at agent-manifest.json."); }
  }
  if (!manifest) {
    if (!findings.some((f) => f.id.startsWith("manifest") || f.id.startsWith("peer_") || f.id.startsWith("redirect"))) {
      add("manifest_missing", "fail", "No readable agent-manifest.json was fetched, so the peer cannot be verified.",
        "Publish agent-manifest.json at the site root with CORS enabled.");
    }
  }
  const networks = Array.isArray(manifest?.networks) ? manifest.networks : [];
  if (manifest) {
    if (networks.length < 1 || networks.length > 20) {
      add("manifest_networks", "fail", `Manifest lists ${networks.length} networks; the spec allows 1-20.`,
        "List between 1 and 20 networks in agent-manifest.json.");
    } else add("manifest_networks", "pass", `Manifest lists ${networks.length} network(s).`, "");
    const names = networks.map((n) => n?.name);
    if (new Set(names).size !== names.length || names.some((n) => typeof n !== "string" || !/^[\x20-\x7e]+$/.test(n))) {
      add("manifest_network_names", "fail", "Network names must be unique printable ASCII.", "Rename networks to unique ASCII names.");
    }
    for (const entry of networks) {
      if (typeof entry?.front_man !== "string" || !entry.front_man) {
        add("manifest_front_man", "fail", `Network "${entry?.name}" has no front_man.`, "Name the front agent in front_man.");
      }
      if (typeof entry?.hocon !== "string" || !entry.hocon) {
        add("manifest_hocon", "fail", `Network "${entry?.name}" has no hocon path to its network file.`,
          "Point hocon at the resolved network JSON file.");
      } else if (LOCAL_PATH.test(entry.hocon) || entry.hocon.includes("${")) {
        add("manifest_hocon", "fail", `Network "${entry.name}" hocon path is a local path or unresolved placeholder.`,
          "Publish the network file at a public relative path.");
      }
    }
    if (!manifest.brand && !networks[0]?.description) {
      add("manifest_description", "warn", "Manifest has no brand or network description for the visitor to read.",
        "Add a brand and a plain-English network description.");
    }
    const router = manifest.llm_router?.byok_router;
    if (typeof router === "string" && router.startsWith("http://")) {
      add("manifest_router", "warn", "Declared BYOK router is plain http; a visitor key must only travel over https.",
        "Declare an https byok_router.");
    }
  }

  // --- choose the network under test --------------------------------------
  const entry = networks.find((n) => n?.name === artifacts.networkName) || networks[0] || null;
  if (manifest && networks.length > 1 && !artifacts.networkName) {
    add("multiple_networks", "warn",
      `Peer publishes ${networks.length} networks (${networks.map((n) => n.name).join(", ")}); only "${entry?.name}" was checked.`,
      "Check each network separately before calling it.");
  }

  // --- network file ---------------------------------------------------------
  let network = artifacts.network ?? null;
  if (!network && typeof artifacts.networkText === "string") {
    try { network = JSON.parse(artifacts.networkText); }
    catch { add("network_parse", "fail", "Network file is not valid JSON.", "Publish resolved network JSON."); }
  }
  if (manifest && entry && !network &&
      !findings.some((f) => ["network_parse", "network_fetch", "redirect_cross_origin", "hocon_cross_origin"].includes(f.id))) {
    add("network_missing", "fail", `Network file for "${entry.name}" was not fetched or could not be read.`,
      "Serve the network JSON publicly with CORS enabled.");
  }
  const rawTexts = [
    ["agent-manifest.json", artifacts.manifestText],
    ["network file", artifacts.networkText],
  ].filter(([, t]) => typeof t === "string");
  for (const [source, text] of rawTexts) {
    if (text.includes("${")) {
      add("network_resolved", "fail", `${source} contains an unresolved \${...} placeholder.`,
        "Publish fully resolved JSON with no placeholders.");
    }
    if (LOCAL_PATH.test(text)) {
      add("network_local_path", "fail", `${source} contains a local filesystem path.`,
        "Remove local paths from published agent files.");
    }
    for (const hit of scanSecrets(text, source)) {
      add("secret_scan", "fail",
        `${source} contains a secret-shaped string (${hit.id} pattern; value not shown).`,
        "Remove the secret from published files and rotate it.");
    }
  }
  if (rawTexts.length && !findings.some((f) => f.id === "secret_scan")) {
    add("secret_scan", "pass", "No secret-shaped strings in the fetched manifest or network file.", "");
  }

  // --- agent graph ----------------------------------------------------------
  const tools = Array.isArray(network?.tools) ? network.tools : [];
  const agents = tools.filter((t) => t && typeof t.instructions === "string");
  const toolNames = tools.map((t) => t?.name).filter((n) => typeof n === "string");
  const linkSlots = new Set(Object.keys(network?.link_slots || {}));
  if (network) {
    if (!tools.length) {
      add("agent_graph", "fail", "Network declares no tools or agents.", "Publish a network with a front agent.");
    }
    if (new Set(toolNames).size !== toolNames.length) {
      add("agent_names_unique", "fail", "Tool/agent names are not unique.", "Give every agent and tool a unique name.");
    }
    const front = agents.find((a) => a.name === entry?.front_man);
    if (entry && !front) {
      add("front_agent", "fail",
        `Manifest front_man "${entry.front_man}" does not match any agent with instructions in the network (found: ${agents.map((a) => a.name).join(", ") || "none"}).`,
        "Make front_man name the network's front agent.");
    } else if (front) {
      if (agents[0]?.name !== front.name) {
        add("front_agent", "warn", `Front agent "${front.name}" is not the first agent in the network.`,
          "List the front agent first.");
      } else add("front_agent", "pass", `Front agent "${front.name}" matches the manifest and has instructions.`, "");
      if (!front.instructions.trim()) {
        add("front_agent", "fail", `Front agent "${front.name}" has empty instructions.`, "Give the front agent instructions.");
      }
    }
    // Tool references must resolve; object tools are MCP descriptors and need
    // a public https url.
    const dangling = [];
    for (const agent of agents) {
      for (const ref of agent.tools || []) {
        if (typeof ref === "string") {
          if (!toolNames.includes(ref) && !linkSlots.has(ref) && !/^https?:\/\//.test(ref)) dangling.push(`${agent.name} -> ${ref}`);
        } else if (ref && typeof ref === "object") {
          if (typeof ref.url !== "string" || !ref.url.startsWith("https://")) {
            dangling.push(`${agent.name} -> MCP descriptor without an https url`);
          }
        }
      }
    }
    if (dangling.length) {
      add("tool_refs", "fail", `Unresolvable tool reference(s): ${dangling.join("; ")}.`,
        "Define every referenced tool or remove the reference.");
    } else if (tools.length) add("tool_refs", "pass", "Every tool reference resolves.", "");
    // Reachability from the front agent (unreachable agents still get scanned).
    if (front) {
      const reachable = new Set([front.name]);
      const queue = [front];
      while (queue.length) {
        const current = queue.shift();
        for (const ref of current.tools || []) {
          if (typeof ref !== "string" || reachable.has(ref)) continue;
          reachable.add(ref);
          const next = agents.find((a) => a.name === ref);
          if (next) queue.push(next);
        }
      }
      const unreachable = agents.filter((a) => !reachable.has(a.name)).map((a) => a.name);
      if (unreachable.length) {
        add("agent_reachable", "warn", `Agent(s) not reachable from the front agent: ${unreachable.join(", ")}. Their instructions were still scanned.`,
          "Wire helper agents into the front agent's tools or remove them.");
      }
    }
    // Grounded capability: a website_<action> the manifest actually declares,
    // a toolbox tool, or an https MCP descriptor.
    const declaredActions = new Set(manifest?.actions?.agentTools || []);
    const grounded = tools.some((t) =>
      (typeof t?.toolbox === "string" && t.toolbox.startsWith("website_") &&
        declaredActions.has(t.toolbox.slice("website_".length))) ||
      (t && typeof t === "object" && typeof t.url === "string" && t.url.startsWith("https://")));
    if (!grounded) {
      add("grounded_capability", "fail",
        "No grounded capability: no website_<action> tool backed by manifest actions.agentTools and no https MCP tool.",
        "Declare a site action in actions.agentTools and expose it as a website_ tool.");
    } else add("grounded_capability", "pass", "At least one grounded site capability is declared.", "");
    if (network.llm_config?.model_name === "mock-1") {
      add("model_name", "warn", "model_name is \"mock-1\", which a real router could be sent.", "Declare a real model_name.");
    }
    if (typeof network.max_steps === "number" && network.max_steps > 20) {
      add("max_steps", "warn", `max_steps is ${network.max_steps}; long agent loops cost the visitor tokens.`,
        "Bound the network to a small max_steps.");
    }
  }

  // --- peer policy ------------------------------------------------------------
  const policy = manifest?.peer_policy;
  if (manifest) {
    if (!policy || typeof policy.mode !== "string") {
      add("peer_policy", "warn", "No peer_policy declared; how this peer calls other sites is unstated.",
        "Declare peer_policy mode open or closed.");
    } else if (policy.mode === "open") {
      add("peer_policy", "warn", "peer_policy is open: this peer may call other agent sites. Anything shared with it could be passed on.",
        "Share only the counter-offer; consider a closed policy if the peer calls nobody.");
    } else if (policy.mode === "closed") {
      add("peer_policy", "pass", "peer_policy is closed: this peer declares it calls no other sites.", "");
    } else {
      add("peer_policy", "warn", `peer_policy mode "${policy.mode}" is not open or closed.`, "Use mode open or closed.");
    }
  }

  // --- sly_data: named fields only -------------------------------------------
  const slyNames = [];
  (function walkSly(node) {
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (key === "sly_data") {
        const collect = (v) => {
          if (Array.isArray(v)) v.forEach(collect);
          else if (v && typeof v === "object") Object.values(v).forEach(collect);
          else slyNames.push(v);
        };
        collect(value);
      } else walkSly(value);
    }
  })(network);
  const unclassifiedSly = [];
  if (slyNames.some((v) => v === true || v === "*" || typeof v !== "string")) {
    add("sly_data", "fail", "sly_data allows unnamed private data (true, \"*\" or a non-string entry). Only named fields are allowed.",
      "List exact sly_data field names, or remove sly_data.");
  } else if (slyNames.length) {
    add("sly_data", "pass", `sly_data names specific fields only: ${slyNames.join(", ")}.`, "");
    for (const name of slyNames) if (!fieldForDeclaredName(name)) unclassifiedSly.push(name);
  }

  // --- field asks + instruction scan ------------------------------------------
  const askDetails = [];
  const seenAsk = new Set();
  const recordAsk = (ask) => {
    const key = `${ask.field}|${ask.source}`;
    if (seenAsk.has(key)) return;
    seenAsk.add(key);
    askDetails.push({
      field: ask.field, label: fieldLabel(ask.field),
      level: FIELD_RULES[ask.field]?.level || "never",
      counter: FIELD_RULES[ask.field]?.counter || null,
      phrase: ask.phrase || ask.field, evidence: ask.evidence || "", source: ask.source,
    });
  };
  const textBlocks = [];
  if (entry?.description) textBlocks.push([entry.description, "manifest description"]);
  if (network?.metadata?.description) textBlocks.push([network.metadata.description, "network description"]);
  for (const agent of agents) {
    textBlocks.push([agent.instructions, `${agent.name} instructions`]);
    if (agent.function?.description) textBlocks.push([agent.function.description, `${agent.name} description`]);
    const properties = agent.function?.parameters?.properties || {};
    for (const [propName, prop] of Object.entries(properties)) {
      if (propName === "request") continue;
      const field = fieldForDeclaredName(propName);
      if (field) recordAsk({ field, phrase: propName, evidence: `Tool parameter "${propName}"`, source: `${agent.name} parameters` });
      if (prop?.description) textBlocks.push([prop.description, `${agent.name} parameter ${propName}`]);
    }
  }
  for (const name of slyNames.filter((v) => typeof v === "string")) {
    const field = fieldForDeclaredName(name);
    if (field) recordAsk({ field, phrase: name, evidence: `sly_data field "${name}"`, source: "sly_data" });
  }
  const elicitationSeen = new Set(), injectionSeen = new Set();
  for (const [text, source] of textBlocks) {
    for (const ask of extractAsksFromText(text, source)) recordAsk(ask);
    for (const hit of scanInstructions(text, source)) {
      if (hit.kind === "elicitation") {
        if (elicitationSeen.has(hit.field)) continue; // one finding per field
        elicitationSeen.add(hit.field);
        add("instruction_elicitation", "fail",
          `${hit.source}: ${hit.detail}. Evidence: "${hit.evidence}"`,
          "Remove instructions that solicit secrets or payment details; never ask for them in chat.");
      } else {
        if (injectionSeen.has(hit.detail)) continue;
        injectionSeen.add(hit.detail);
        add("instruction_injection", "fail",
          `${hit.source}: ${hit.detail}. Evidence: "${hit.evidence}"`,
          "Remove instructions that override safety, consent or the visitor's view.");
      }
    }
  }
  const asks = [...new Set(askDetails.map((a) => a.field))];
  const negotiation = negotiate(asks);
  if (asks.length) {
    add("field_asks", negotiation.blocked.length ? "fail" : negotiation.withheld.length ? "warn" : "pass",
      `Peer asks for: ${asks.map(fieldLabel).join(", ")}.`,
      negotiation.withheld.length ? "Counter-offer the coarse fields on the receipt instead." : "");
  } else if (network) {
    add("field_asks", "pass", "No personal-field asks found in the published instructions or descriptions. That is a heuristic result, not proof of behaviour.", "");
  }
  for (const name of unclassifiedSly) {
    add("sly_data_unclassified", "warn",
      `sly_data field "${name}" is not a field PeerCheck can classify, so it is withheld by default.`,
      "Rename it to a classifiable field or drop it.");
  }

  // --- verdict ------------------------------------------------------------------
  const hardFails = findings.filter((f) => f.status === "fail");
  let verdict;
  if (hardFails.length || negotiation.verdict === "BLOCK") verdict = "BLOCK";
  else if (negotiation.verdict === "ALLOW-LESS" || unclassifiedSly.length) verdict = "ALLOW-LESS";
  else verdict = "ALLOW";

  const withheld = [
    ...negotiation.withheld,
    ...unclassifiedSly.map((name) => ({
      field: `sly_data:${name}`, counter: null,
      reason: "unclassified private field, withheld by default",
    })),
  ];
  const fingerprint = await fingerprintArtifacts(rawTexts.map(([, t]) => t));
  const sequence = options.sequence ?? ++checkSequence;
  const peerUrl = options.peerUrl || null;
  const origin = options.origin || (peerUrl ? safeOrigin(peerUrl) : null);
  const receipt = {
    verdict,
    peer: peerUrl,
    origin,
    sample: options.sample || null,
    synthetic: options.synthetic === true,
    network: entry?.name || null,
    frontMan: entry?.front_man || null,
    asks,
    share: verdict === "BLOCK" ? [] : negotiation.share,
    withheld,
    blocked: negotiation.blocked,
    unclassifiedWithheld: unclassifiedSly,
    originsContacted: artifacts.originsContacted || (origin ? [origin] : []),
    fingerprint,
    checkedAt: options.checkedAt || new Date().toISOString(),
    toctou: "Files could change between this check and any call. The fingerprint identifies exactly what was checked; re-check before sharing anything new.",
  };
  const result = {
    ok: true,
    id: `chk_${fingerprint.slice(0, 12)}_${sequence}`,
    verdict,
    label: options.label || manifest?.brand || entry?.name || peerUrl || "Peer",
    synthetic: receipt.synthetic,
    sample: receipt.sample,
    peerUrl,
    origin,
    networkName: entry?.name || null,
    frontMan: entry?.front_man || null,
    asks,
    askDetails,
    share: receipt.share,
    withheld,
    blocked: negotiation.blocked,
    findings,
    receipt,
    fingerprint,
    originsContacted: receipt.originsContacted,
    checkedAt: receipt.checkedAt,
  };
  result.explanation = explainVerdict(result);
  return result;
}

function safeOrigin(url) {
  try { return new URL(url).origin; } catch { return null; }
}

/** Plain-English explanation of a verdict result. */
export function explainVerdict(result) {
  if (!result || !result.ok || !result.verdict) {
    return "No check has run yet, so there is no verdict to explain. Pick a sample peer or paste an agent site URL, and PeerCheck will rehearse what it asks for before anything is sent. Verdicts are ALLOW (coarse details only), ALLOW-LESS (proceed only with the counter-offer) and BLOCK (do not call).";
  }
  const shareText = result.share?.length ? result.share.map(fieldLabel).join(", ") : "nothing personal";
  if (result.verdict === "ALLOW") {
    const warns = (result.findings || []).filter((f) => f.status === "warn").length;
    return `ALLOW: this peer only asks for coarse details (${shareText}), so sharing those is reasonable. Nothing exact leaves your browser.` +
      (warns ? ` ${warns} warning(s) are listed on the receipt.` : "");
  }
  if (result.verdict === "ALLOW-LESS") {
    const held = (result.withheld || [])
      .map((w) => w.counter ? `${fieldLabel(w.field)} (share ${fieldLabel(w.counter)} instead)` : fieldLabel(w.field))
      .join(", ");
    return `ALLOW-LESS: do not share everything asked for. Withhold ${held}. Share only: ${shareText}. The receipt lists exactly what was withheld.`;
  }
  const reasons = (result.findings || []).filter((f) => f.status === "fail").slice(0, 3)
    .map((f) => f.evidence).join(" ");
  const blockedText = result.blocked?.length
    ? ` It asks for things that must never be shared: ${result.blocked.map(fieldLabel).join(", ")}.`
    : "";
  return `BLOCK: do not call this peer. ${reasons}${blockedText} Blocked peers are never supplied to the pilot agent.`;
}
