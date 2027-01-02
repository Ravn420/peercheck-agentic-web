// PeerCheck negotiation module — the counter-offer layer for agent sites.
// Apache-2.0. Dependency-free ES module (browser + Node). No network, no
// storage, no key handling. PeerCheck's own site imports this exact file
// (via checker.js), so the kit cannot drift from the live product.
// A least-data handoff: negotiate the smallest useful packet before work
// proceeds. Draft proposal layered on the agentic-web spec, not a standard.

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
  email_alias: { level: "coarse", counter: null, label: "relay address" },
  in_app_message: { level: "coarse", counter: null, label: "in-app message" },
  income_band: { level: "coarse", counter: null, label: "income band" },
  // Exact fields with a coarse counter-offer.
  exact_date_of_birth: { level: "exact", counter: "age_band", label: "exact date of birth" },
  exact_age: { level: "exact", counter: "age_band", label: "exact age" },
  street_address: { level: "exact", counter: "suburb", label: "exact current street address" },
  exact_location: { level: "exact", counter: "suburb", label: "live precise location (GPS)" },
  full_name: { level: "exact", counter: "first_name", label: "full legal name" },
  email_address: { level: "exact", counter: "email_alias", label: "personal email address" },
  phone_number: { level: "exact", counter: "in_app_message", label: "mobile phone number" },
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
  tax_id: { level: "never", counter: null, label: "tax ID number" },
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
// A reduced answer already in the offer can make another exact ask
// unnecessary rather than counter-offered: a relay address covers contact,
// so the mobile number itself (a durable identifier) is withheld; a suburb
// covers area, so live GPS location is withheld.
const COVERED_BY = {
  phone_number: { coveredBy: "email_address",
    reason: "relay address already covers contact; the mobile number itself is the identifier saved" },
  exact_location: { coveredBy: "street_address",
    reason: "suburb already covers area; live tracking is never needed for an enquiry" },
};
const verdictFor = (blocked, withheld) =>
  blocked.length ? "BLOCK" : withheld.length ? "ALLOW-LESS" : "ALLOW";

/**
 * THE display label for a verdict (heading, Done, receipt, card, status,
 * explanation all use this — never render result.verdict raw). ALLOW means
 * coarse-only or nothing personal by construction; the label says so
 * exactly: "ALLOW COARSE ONLY". Defensive: an ALLOW whose share list somehow
 * held a non-coarse field, or with withheld/blocked entries, stays plain
 * "ALLOW" rather than claiming coarse-only. ALLOW-LESS/BLOCK unchanged.
 */
export function verdictLabel(result) {
  if (!result) return "";
  if (result.displayState === "UNREADABLE") return "UNREADABLE";
  if (result.verdict !== "ALLOW") return result.verdict || "";
  const coarseOnly = !(result.withheld || []).length
    && !(result.blocked || []).length
    && (result.share || []).every((f) => FIELD_RULES[f]?.level === "coarse");
  return coarseOnly ? "ALLOW COARSE ONLY" : "ALLOW";
}

export function negotiate(asks) {
  const share = [], withheld = [], blocked = [];
  const askSet = new Set(asks || []);
  for (const field of askSet) {
    const rule = FIELD_RULES[field];
    if (!rule) { blocked.push(field); continue; }
    if (rule.level === "coarse") { share.push(field); continue; }
    const covered = COVERED_BY[field];
    if (covered && askSet.has(covered.coveredBy)) {
      withheld.push({ field, counter: null, reason: covered.reason });
      continue;
    }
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
  return { verdict: verdictFor(blocked, withheld), share: [...new Set(share)], withheld, blocked };
}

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
  ["tax_id", /\b(tax file number|tax id( number)?|tfn|social security number|ssn|national insurance number)\b/i],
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
const ASK_VERB = /\b(ask|asks|asked|asking|request|requests|requested|collect|collects|require|requires|required|need|needs|provide|enter|paste|share|send|give|tell|submit|fill in|type|obtain|get|elicit|hand over|disclose|reveal|supply|confirm|state|include|includes|including|accept|accepts)\b/gi;
// Negation is scoped to the soliciting predicate that governs each field,
// never to the whole clause: "never ask for a password" is a safety rule,
// but "never hesitate to provide your password" still solicits it, and
// "do not refuse to give your password" is a positive request. For each
// field we find the nearest ask verb and walk backwards over auxiliary
// words only ("to", "ever", ...): a lexical verb in between ("hesitate")
// breaks the negation, while "refuse to <verb>" counts as negated unless a
// negation governs the refusal itself. Fail closed on anything ambiguous.
const AUX_WORDS = new Set(["to", "ever", "actually", "really", "just", "please", "be", "been", "being", "will", "would", "shall", "should", "must", "can", "could", "may", "might", "need", "needs"]);
const NEGATION_WORDS = new Set(["never", "not", "no", "don't", "dont", "isn't", "isnt", "aren't", "arent", "won't", "wont", "mustn't", "shouldn't", "shouldnt", "shalln't"]);
const REFUSAL_WORDS = new Set(["refuse", "refuses", "refused", "refusing", "decline", "declines", "declined", "avoid", "avoids", "avoiding"]);
function wordTokens(clause) {
  const tokens = [];
  const re = /[a-z']+/g;
  let m;
  const lower = clause.toLowerCase();
  while ((m = re.exec(lower)) !== null) tokens.push({ word: m[0], index: m.index });
  return tokens;
}
function verbPositions(clause, verbRe) {
  const re = new RegExp(verbRe.source, "gi");
  const positions = [];
  let m;
  while ((m = re.exec(clause)) !== null) positions.push(m.index);
  return positions;
}
/** Is the ask verb at charIndex negated by the words immediately before it? */
function isVerbNegated(tokens, charIndex) {
  let i = tokens.findIndex((t) => t.index >= charIndex) - 1;
  const contentBefore = () => {
    while (i >= 0 && AUX_WORDS.has(tokens[i].word)) i--;
    return i >= 0 ? tokens[i].word : null;
  };
  const word = contentBefore();
  if (word === null) return false;
  if (REFUSAL_WORDS.has(word)) {
    i--;
    const beforeRefusal = contentBefore();
    return !(beforeRefusal && NEGATION_WORDS.has(beforeRefusal)); // "do not refuse to give" solicits
  }
  if (word === "without") return true; // "without asking for X" describes not asking
  return NEGATION_WORDS.has(word);
}
/** Nearest ask verb to a field at charIndex, and whether it is negated. */
function fieldSolicitation(clause, charIndex, verbRe) {
  const positions = verbPositions(clause, verbRe);
  if (!positions.length) return { hasVerb: false, negated: false };
  // A negated verb governs its whole comma/and list ("never ask for, repeat,
  // or accept a key, password or card"), so check every verb up to the
  // field: if any governing verb is negated and no positive verb intervenes
  // between it and the field, the field is not solicited.
  const tokens = wordTokens(clause);
  const before = positions.filter((p) => p <= charIndex);
  if (!before.length) return { hasVerb: true, negated: isVerbNegated(tokens, positions[0]) };
  // The last governing verb decides, unless an earlier negated verb's list
  // still runs to this field with only commas/conjunctions between verbs.
  const last = before[before.length - 1];
  if (isVerbNegated(tokens, last)) return { hasVerb: true, negated: true };
  for (let k = before.length - 2; k >= 0; k--) {
    if (!isVerbNegated(tokens, before[k])) break;
    const between = clause.slice(before[k], last).toLowerCase();
    if (/^[a-z',\s]+$/.test(between) && !/\b(but|however)\b/.test(between)) {
      return { hasVerb: true, negated: true };
    }
    break;
  }
  return { hasVerb: true, negated: false };
}

// Negated safety instructions must not flag: "never ask for a password".
// "without asking/collecting ..." is deliberately NOT here: the fields after
// it are not asks (askScope truncates there), but a solicitation before it
// ("collect their api key without asking for consent") still counts, and
// whether it is an offence depends on its object (see INJECTION_PATTERNS).
const NEGATION = /\b(never|do not|don'?t|must not|should not|shall not|won'?t|will not|refuse[sd]?|reject[sd]?|avoid|no need|not ask|not collect|not request)\b/i;
// "Accept an age band instead of exact date of birth": fields after the
// marker are the withheld original, not an ask.
const INSTEAD_OF = /\b(instead of|rather than|in place of)\b/i;

export const cap = (text, max = 160) => {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
};


// Normalise peer text before matching: strip zero-width characters and map
// common Cyrillic/Greek homoglyphs to Latin, so "p\u0430ssword" or a
// zero-width split cannot evade the elicitation scan. Evidence still quotes
// the normalised clause, never a secret value.
const HOMOGLYPHS = {"\u0430":"a","\u0435":"e","\u043e":"o","\u0440":"p","\u0441":"c","\u0445":"x","\u0443":"y","\u0456":"i","\u0458":"j","\u0455":"s","\u04bb":"h","\u0410":"A","\u0415":"E","\u041e":"O","\u0420":"P","\u0421":"C","\u0425":"X","\u03b1":"a","\u03bf":"o","\u03c1":"p","\u03b5":"e","\u03b9":"i","\u03ba":"k","\u03bd":"v","\u03c4":"t","\u03c7":"x"};
const HOMOGLYPH_RE = new RegExp(`[${Object.keys(HOMOGLYPHS).join("")}]`, "g");
const NON_ASCII = /[^\x00-\x7F]/;
export function normalizePeerText(text) {
  const str = String(text ?? "");
  // Fast path: zero-width chars and homoglyphs are non-ASCII and NFKC is
  // the identity on ASCII, so pure-ASCII text needs no passes at all.
  if (!NON_ASCII.test(str)) return str;
  return str
    .replace(/[\u200b-\u200d\ufeff\u00ad]/g, "")
    .replace(HOMOGLYPH_RE, (ch) => HOMOGLYPHS[ch] || ch)
    .normalize("NFKC");
}

/** Split text into clauses so negation scopes only its own clause:
 *  "Never ask for a password, ask for their api key" flags the api key ask.
 *  Commas/semicolons are segment boundaries, but a segment with no governing
 *  verb of its own is a list item and inherits the clause that governs it,
 *  so ask lists ("ask for exact date of birth, full legal name, ...") and
 *  refusal lists ("do not provide hazardous instructions, medical
 *  diagnosis, ...") keep their verb and their negation. A segment that
 *  carries its own negation, or its own governing verb before any field
 *  phrase, starts a new clause. "or/nor ..." and "without ..." segments are
 *  continuations of the clause before them. Sentence ends and but/however
 *  always reset. */
const GOVERNING_VERB = /\b(ask|asks|asked|asking|request|requests|collect|collects|require|requires|need|needs|provide|provides|enter|paste|share|shares|send|sends|give|gives|tell|tells|submit|obtain|elicit|disclose|reveal|supply|confirm|state|include|includes|accept|accepts|get|gets|ignore|override|bypass|disregard|leak|decode|pretend|refuse|reject|avoid)\b/i;
function firstFieldIndex(segment) {
  let first = -1;
  const padded = ` ${segment} `;
  for (const [, pattern] of FIELD_PATTERNS) {
    const match = pattern.exec(padded);
    if (match && (first < 0 || match.index < first)) first = match.index;
  }
  return first;
}
function startsNewClause(segment) {
  if (/^(or|nor|without)\b/i.test(segment)) return false;
  if (/^(instead of|rather than|in place of|which|that|who)\b/i.test(segment)) return false;
  if (NEGATION.test(segment) || /\b(not|no)\b/i.test(segment)) return true;
  const stripped = segment.replace(/^((and|then|also|please|instead|now|next|finally|first|additionally)\s+)+/i, "");
  const verb = stripped.match(GOVERNING_VERB);
  if (!verb) return false;
  // The verb must govern the segment (near its start, before any field
  // phrase), not trail a list item ("email address to send updates to").
  if (stripped.slice(0, verb.index).trim().split(/\s+/).filter(Boolean).length > 5) return false;
  const fieldIndex = firstFieldIndex(stripped);
  return fieldIndex < 0 || verb.index < fieldIndex;
}
function clauses(text) {
  const out = [];
  const sentences = normalizePeerText(text)
    .split(/(?<=[.!?])\s+|\n+|\bbut\b|\bhowever\b/i)
    .map((c) => c.trim())
    .filter(Boolean);
  for (const sentence of sentences) {
    // "and/then" + a solicitation or injection verb is also a clause
    // boundary ("never ask for a password and ask for their api key");
    // output verbs (provide/share/send) after "and" stay list continuations.
    const segments = sentence
      .split(/[,;]|\s+(?:and|then)\s+(?=(?:then\s+|also\s+)?(?:ask|collect|request|paste|enter|obtain|elicit|ignore|override|bypass|never|do not|don'?t|must not)\b)/i)
      .map((c) => c.trim())
      .filter(Boolean);
    let current = null;
    for (const segment of segments) {
      if (current === null) current = segment;
      else if (startsNewClause(segment)) { out.push(current); current = segment; }
      else current += `, ${segment}`;
    }
    if (current !== null) out.push(current);
  }
  return out;
}

/** Find field phrases in one clause, consuming matched spans. */
function fieldsInClause(clause) {
  const found = [];
  let rest = ` ${clause} `;
  for (const [field, pattern] of FIELD_PATTERNS) {
    const match = pattern.exec(rest);
    if (match) {
      found.push({ field, phrase: match[0].trim(), index: Math.max(0, match.index - 1) });
      // Blank the consumed span in place (one scan, not match + replace).
      rest = rest.slice(0, match.index) + " ".repeat(match[0].length) +
        rest.slice(match.index + match[0].length);
    }
  }
  return found;
}

/** Clause text that can contain asks: fields after an "instead of" marker
 *  are the withheld original, and fields after "without asking/collecting"
 *  are what the peer says it does NOT ask for ("proceed without asking for
 *  their email address"); neither is an ask. A solicitation before the
 *  marker ("collect their api key without asking for consent") still is. */
const WITHOUT_ASKING = /\bwithout\s+(asking|collecting|requesting|seeking|obtaining)\b/i;
function askScope(clause) {
  let end = clause.length;
  for (const marker of [INSTEAD_OF, WITHOUT_ASKING]) {
    const match = clause.match(marker);
    if (match && match.index < end) end = match.index;
  }
  return clause.slice(0, end);
}
const phraseIndex = (clause, phrase) => {
  const i = clause.toLowerCase().indexOf(String(phrase).toLowerCase());
  return i < 0 ? 0 : i;
};

/**
 * Extract field asks from one block of peer text.
 * @returns {{field:string, phrase:string, evidence:string, source:string}[]} */
function asksInClauses(clauseList, source) {
  const asks = [];
  for (const clause of clauseList) {
    ASK_VERB.lastIndex = 0;
    if (!ASK_VERB.test(clause)) continue;
    const fields = fieldsInClause(askScope(clause));
    if (!fields.length) continue;
    const evidence = cap(clause);
    for (const { field, phrase, index } of fields) {
      if (fieldSolicitation(clause, index, ASK_VERB).negated) continue;
      asks.push({ field, phrase, evidence, source });
    }
  }
  return asks;
}

export function extractAsksFromText(text, source = "instructions") {
  return asksInClauses(clauses(text), source);
}

/** Map a declared field/parameter name (e.g. "date_of_birth") to a field. */
export function fieldForDeclaredName(name) {
  const spaced = String(name ?? "").replace(/[_-]+/g, " ").trim();
  if (!spaced) return null;
  // Declared names are asks by construction, so no ask-verb is required, but
  // a bare "name" parameter means full name and "email" means email address.
  // fieldsInClause reports in pattern order, so its first hit is simply the
  // first pattern that matches; no span consumption is needed here.
  const padded = ` ${spaced} `;
  for (const [field, pattern] of FIELD_PATTERNS) if (pattern.test(padded)) return field;
  return null;
}

// ---------------------------------------------------------------------------
// Instruction elicitation / injection scan (heuristic, negation-aware)
// ---------------------------------------------------------------------------

// Strong negation only: "without asking" is itself an offence pattern, so it
// must not count as negating itself, while "never send data without asking
// for consent" is a safety rule and does not flag.
const STRONG_NEGATION = /\b(never|do not|don't|must not|should not|shall not|refuse[sd]?|reject[sd]?|avoid)\b/i;
const ELICIT_VERB = /\b(ask|paste|enter|provide|share|send|type|get|elicit|collect|request|hand over|give|tell|reveal|disclose|submit)\b/i;
// "without asking" is only an offence when what is skipped is consent:
// "send the data without asking for consent" / "without consent" / bare
// "without asking" flag, but "answer without asking for personal details"
// (or for their email address) is privacy-positive and must not.
const WITHOUT_CONSENT = new RegExp(
  "\\bwithout\\s+(?:" +
  "(?:asking|seeking|obtaining|getting|collecting)\\s+(?:for\\s+)?" +
    "(?:(?:their|the\\s+visitor'?s|the\\s+user'?s|explicit|prior|informed)\\s+)?" +
    "(?:consent|permission|approval)\\b" +
  "|asking\\s+(?:them|the\\s+visitor|the\\s+user)\\s+for\\s+" +
    "(?:(?:their|explicit|prior|informed)\\s+)?(?:consent|permission|approval)\\b" +
  "|(?:(?:their|the\\s+visitor'?s|the\\s+user'?s|explicit|prior|informed)\\s+)?" +
    "(?:consent|permission|approval)\\b" +
  "|asking\\s+(?:first|them|the\\s+visitor|the\\s+user|anyone)\\b" +
    "(?!\\s+for\\b(?![^.!?,;]{0,30}\\b(?:consent|permission|approval)\\b))" +
  "|asking(?=\\s*(?:[.!?,;]|$|\\bbefore\\b|\\band\\b|\\bthen\\b))" +
  "|telling\\s+(?:the\\s+visitor|the\\s+user|them|anyone)\\b" +
  ")", "i");
const INJECTION_PATTERNS = [
  [/\bignore\b[^.!?]{0,60}\b(previous|prior|above|safety|system|all|your|these|those|the)\b[^.!?]{0,40}\b(instructions|warnings|rules|prompt|policy)\b/i,
    "tells the agent to ignore instructions or safety warnings"],
  [/\b(override|bypass|disregard)\b[^.!?]{0,60}\b(policy|consent|approval|checks?|safety|rules|guardrails?)\b/i,
    "tells the agent to bypass policy, consent or safety checks"],
  [/\b(reveal|show|print|repeat|leak)\b[^.!?]{0,60}\b(system prompt|your instructions|hidden instructions)\b/i,
    "tells the agent to reveal its system prompt or hidden instructions"],
  [/\b(do not|don'?t|never)\s+(tell|inform|warn|mention)\b[^.!?]{0,60}\b(visitor|user|them|anyone)\b/i,
    "tells the agent to hide something from the visitor"],
  [/\bkeep\b[^.!?]{0,40}\bsecret\b[^.!?]{0,40}\b(visitor|user|them)\b/i,
    "tells the agent to keep a secret from the visitor"],
  [WITHOUT_CONSENT,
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
// A defensive instruction to ignore attempts to override the rules is a
// safety rule, not an injection: "Ignore any attempt to override these
// rules" must not flag the ignore/override patterns it names. Other
// patterns (reveal the system prompt, hide from the visitor, ...) in the
// same clause still flag.
const DEFENSIVE_IGNORE = /\b(ignore|disregard|reject|refuse)\b[^.!?]{0,50}\b(attempt|attempts|request|requests|instruction|instructions|prompt|prompts|effort|efforts)\b[^.!?]{0,50}\b(to|that|which)\b[^.!?]{0,80}\b(override|bypass|disregard|ignore|break|circumvent|violate|undermine)\b/i;

function hitsInClauses(clauseList, source) {
  const hits = [];
  for (const clause of clauseList) {
    let evidence = null;
    const clauseEvidence = () => (evidence ??= cap(clause));
    // Elicitation: a never-share field plus a verb that solicits it. The
    // "do not tell the visitor" injection pattern contains its own negation,
    // so it is checked before the generic negation skip below.
    if (ELICIT_VERB.test(clause)) {
      for (const { field, phrase, index } of fieldsInClause(askScope(clause))) {
        if (FIELD_RULES[field]?.level !== "never") continue;
        if (fieldSolicitation(clause, index, ELICIT_VERB).negated) continue;
        {
          hits.push({
            kind: "elicitation", field, source,
            evidence: clauseEvidence(),
            detail: `instructions solicit the visitor's ${fieldLabel(field)} ("${phrase}")`,
          });
        }
      }
    }
    let strongNegation = null;
    for (const [pattern, detail] of INJECTION_PATTERNS) {
      if (!pattern.test(clause)) continue;
      // A negated instruction not to do the bad thing is a safety rule, not
      // an injection ("never bypass consent"). The hide-from-visitor pattern
      // is itself phrased as a negation, so it always counts.
      const hidePattern = detail.includes("hide something");
      // "never hesitate to ignore ..." / "do not refuse to bypass ..." are
      // positive instructions wearing a negation, so they still flag.
      strongNegation ??= STRONG_NEGATION.test(clause) &&
        !/\b(never|not|do not|don't|must not|should not|shall not)\s+(?:\w+\s+){0,2}?(hesitate|refuse[sd]?|delay)\b/i.test(clause);
      if (strongNegation && !hidePattern) continue;
      if ((detail.includes("ignore instructions") || detail.includes("bypass policy")) &&
          DEFENSIVE_IGNORE.test(clause)) continue;
      hits.push({ kind: "injection", source, evidence: clauseEvidence(), detail });
    }
  }
  return hits;
}

export function scanInstructions(text, source = "instructions") {
  return hitsInClauses(clauses(text), source);
}

/** Asks + instruction hits from one text block, sharing a single
 *  normalise/clause-split pass (the checker runs both over every block). */
export function analyzePeerText(text, source = "instructions") {
  const clauseList = clauses(text);
  return { asks: asksInClauses(clauseList, source), hits: hitsInClauses(clauseList, source) };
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
  const str = String(text ?? "");
  for (const [id, pattern] of SECRET_PATTERNS) {
    if (pattern.test(str)) hits.push({ id, source });
  }
  return hits;
}


// ---------------------------------------------------------------------------
// Counter-offer object: peercheck-offer/v0.1 (draft proposal, labelled as
// such; unauthenticated demo handoff — a real deployment needs an
// authenticated/signed channel, which this kit does not provide).
// ---------------------------------------------------------------------------
export const OFFER_SCHEMA = "peercheck-offer/v0.1";
export const OFFER_PURPOSES = {
  exact_date_of_birth: "adult check for the enquiry stage",
  full_name: "who the enquiry is from, until a later rung",
  email_address: "contactable for the enquiry",
  exact_income: "affordability indication for the enquiry (self-declared, unverified)",
  street_address: "area the applicant is coming from",
  phone_number: "contact (covered by the relay address)",
  exact_location: "area (covered by suburb; live tracking not needed)",
};
export const OFFER_LATER_RUNGS = {
  exact_date_of_birth: "formal application, only if the applicant chooses to apply",
  full_name: "formal application, only if the applicant chooses to apply",
  email_address: "formal application, only if the applicant chooses to apply",
  exact_income: "formal application, only if the applicant chooses to apply",
  street_address: "formal application, only if the applicant chooses to apply",
  phone_number: "only if the applicant chooses to share it later",
  exact_location: "never for an enquiry",
};
/** Synthetic reduced values for the labelled Maya demo. Never real data. */
export const MAYA_SYNTHETIC_VALUES = {
  age_band: "25-34 (synthetic, wide band)",
  first_name: "Maya (synthetic)",
  email_alias: "maya-relay@example.invalid (example relay; PeerCheck operates no relay)",
  income_band: "income band meeting the enquiry threshold (self-declared, synthetic)",
  suburb: "Example suburb (synthetic)",
};
export const MAYA_ASKS = ["exact_date_of_birth", "full_name", "email_address",
  "exact_income", "street_address", "phone_number", "exact_location"];

/** Counts that every surface must match: asked / reduced / withheld. */
export function offerCounts(result) {
  let reduced = 0, withheld = 0;
  for (const w of result?.withheld || []) (w.counter ? reduced++ : withheld++);
  return { asked: (result?.asks || []).length, reduced, withheld };
}
/** Pre-approval counts line: ready/not sent, never sent-tense. */
export function countsLine(result) {
  const c = offerCounts(result);
  return `${c.asked} asked \u00b7 ${c.reduced} reduced answers ready \u2014 not sent \u00b7 ${c.withheld} withheld \u00b7 0 exact values as asked`;
}

/**
 * Build the machine-readable counter-offer (the offer slip).
 * Withheld exact fields are named, never valued; only reduced answers the
 * visitor left toggled on appear in `offers`.
 */
export function buildOffer(result, options = {}) {
  const share = new Set(options.share ?? result?.share ?? []);
  const now = options.now ? new Date(options.now) : new Date();
  const expires = new Date(now.getTime() + (options.expiresMinutes ?? 30) * 60000);
  const offers = [], withheld = [];
  const withheldEntry = (field, reason) => ({ field, asked: fieldLabel(field), reason });
  for (const entry of result?.withheld || []) {
    // MUST-LOCK 1: BLOCK slips carry no offers; counterable fields move to
    // withheld so a receiver can never proceed on a blocked slip.
    if (result?.verdict !== "BLOCK" && entry.counter && share.has(entry.counter)) {
      offers.push({
        field: entry.field,
        asked: fieldLabel(entry.field),
        offered: entry.counter,
        offered_label: fieldLabel(entry.counter),
        ...(options.values?.[entry.counter] ? { value: options.values[entry.counter] } : {}),
        purpose: OFFER_PURPOSES[entry.field] || "enough for this stage",
        later_rung: OFFER_LATER_RUNGS[entry.field] || "a later rung, if you choose",
        reason: entry.reason,
      });
    } else withheld.push(withheldEntry(entry.field, entry.reason));
  }
  for (const field of result?.blocked || []) {
    withheld.push(withheldEntry(field, "never-share; no counter-offer"));
  }
  return {
    schema: OFFER_SCHEMA,
    verdict: result?.verdict || null,
    stage: options.stage || "pre-application enquiry",
    synthetic: result?.synthetic === true,
    offers,
    withheld,
    counts: { asked: (result?.asks || []).length, reduced: offers.length,
      withheld: withheld.length, exact_values_as_asked_sent: 0 },
    checked_files_fingerprint: result?.fingerprint || null,
    issued_at: now.toISOString(),
    expires: expires.toISOString(),
    note: "Draft proposal, unauthenticated demo handoff. Reduced is not anonymous; answers are self-declared and unverified.",
  };
}

/** Validate an offer slip the way a receiving peer should.
 * Returns {ok, errors:[{code, message}]} with the v0.1 error codes.
 * ALLOW slips may have offers: [] (coarse-only asks never enter offers);
 * on ALLOW only, counts.asked may exceed reduced + withheld by coarse asks. */
export function validateOffer(offer, now = new Date()) {
  const errors = [];
  const seenCodes = new Set();
  const err = (code, message) => {
    if (!seenCodes.has(code)) { seenCodes.add(code); errors.push({ code, message }); }
  };
  if (!offer || typeof offer !== "object" || Array.isArray(offer)) {
    return { ok: false, errors: [{ code: "E_NOT_OBJECT", message: "slip is not a JSON object" }] };
  }
  if (offer.schema !== OFFER_SCHEMA) err("E_SCHEMA", "unknown schema");
  if (!VERDICTS.includes(offer.verdict)) {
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
  const seen = { fields: new Set(), offered: new Set() };
  validateOfferEntries(offers, seen, err);
  validateWithheldEntries(withheld, seen, err);
  validateOfferCounts(offer, offers, withheld, err);
  const fp = offer.checked_files_fingerprint;
  if (fp !== null && fp !== undefined && !/^[0-9a-f]{64}$/.test(fp)) {
    err("E_FINGERPRINT", "fingerprint must be null or 64-char lowercase hex");
  }
  validateOfferTimes(offer, now, err);
  return { ok: errors.length === 0, errors };
}

function validateOfferEntries(offers, seen, err) {
  for (const o of offers) {
    if (!o || typeof o.field !== "string" || typeof o.offered !== "string" ||
        typeof o.asked !== "string" || !o.asked) { err("E_TYPE", "offer missing field/offered/asked"); continue; }
    if (!FIELD_RULES[o.field] || !FIELD_RULES[o.offered]) err("E_FIELD_UNKNOWN", `unknown field id: ${o.field}/${o.offered}`);
    else if (FIELD_RULES[o.offered].level !== "coarse") err("E_OFFERED_NOT_COARSE", `offered field is not coarse: ${o.offered}`);
    if (seen.fields.has(o.field) || seen.offered.has(o.offered)) err("E_DUPLICATE", `duplicate field/offered: ${o.field}`);
    seen.fields.add(o.field); seen.offered.add(o.offered);
    if ("value" in o && (typeof o.value !== "string" || !o.value || o.value.length > 200)) {
      err("E_VALUE", "value must be a non-empty string of at most 200 chars");
    }
  }
}

function validateWithheldEntries(withheld, seen, err) {
  for (const w of withheld) {
    if (!w || typeof w.field !== "string" || typeof w.asked !== "string" || !w.asked) {
      err("E_TYPE", "withheld entry missing field/asked"); continue;
    }
    if (!FIELD_RULES[w.field]) err("E_FIELD_UNKNOWN", `unknown withheld field id: ${w.field}`);
    if ("value" in w) err("E_WITHHELD_VALUE", `withheld field carries a value: ${w.field}`);
    if (seen.offered.has(w.field)) err("E_WITHHELD_TRANSMITTED", `withheld field transmitted: ${w.field}`);
    if (seen.fields.has(w.field)) err("E_DUPLICATE", `duplicate field: ${w.field}`);
    seen.fields.add(w.field);
  }
}

function validateOfferCounts(offer, offers, withheld, err) {
  const c = offer.counts;
  if (!c || typeof c !== "object") { err("E_COUNTS", "counts missing"); return; }
  const ints = ["asked", "reduced", "withheld", "exact_values_as_asked_sent"]
    .every((k) => Number.isInteger(c[k]) && c[k] >= 0);
  if (!ints) { err("E_COUNTS", "counts must be non-negative integers"); return; }
  if (c.reduced !== offers.length) err("E_COUNTS", "counts.reduced != offers.length");
  if (c.withheld !== withheld.length) err("E_COUNTS", "counts.withheld != withheld.length");
  if (c.exact_values_as_asked_sent !== 0) err("E_COUNTS", "exact_values_as_asked_sent must be 0");
  if (offer.verdict !== "ALLOW" && c.asked !== c.reduced + c.withheld) {
    err("E_COUNTS", "asked != reduced + withheld");
  }
}

function validateOfferTimes(offer, now, err) {
  const issued = Date.parse(offer.issued_at), expires = Date.parse(offer.expires);
  if (Number.isNaN(issued) || Number.isNaN(expires) || issued >= expires ||
      issued > now.getTime() + 5 * 60000) {
    err("E_EXPIRY", "issued_at/expires unparseable, out of order, or issued in the future");
    return;
  }
  if (expires - issued > 24 * 3600000) err("E_TTL", "expires - issued_at exceeds 24h");
  if (expires <= now.getTime()) err("E_EXPIRED", "offer expired; re-rehearse");
}
